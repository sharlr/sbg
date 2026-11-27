// Phase 0 acceptance: two-tenant isolation (spec §18.1). Run against the running stack:
//   node --test tests/isolation.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const BASE = env.PUBLIC_APP_URL;
const LATEST_TENANT_MIGRATION = readdirSync(new URL('../apps/api/prisma/tenant/migrations/', import.meta.url), { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => d.name).sort().at(-1);
const RUN = Date.now().toString(36);
const A = { slug: `alpha-${RUN}`, email: `admin-alpha-${RUN}@example.test`, password: 'alpha-password-123' };
const B = { slug: `beta-${RUN}`, email: `admin-beta-${RUN}@example.test`, password: 'beta-password-1234' };

function session() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: { origin: BASE, ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    });
    const set = res.headers.getSetCookie().find((c) => c.startsWith('sbg_session='));
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  return { call, login: (email, password) => call('POST', '/auth/login', { email, password }) };
}

const psql = (sql, db = 'postgres') =>
  execFileSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', db, '-tAc', sql], { encoding: 'utf8' }).trim();

const platform = session();
const alpha = session();
const beta = session();
const outsider = session();
const ids = {};

test('platform admin creates two tenants with separate databases and roles', async () => {
  assert.equal((await platform.login(env.BOOTSTRAP_ADMIN_EMAIL, env.BOOTSTRAP_ADMIN_PASSWORD)).status, 200);
  for (const [key, t] of [['a', A], ['b', B]]) {
    const r = await platform.call('POST', '/platform/tenants', { name: `${t.slug} Ltd`, slug: t.slug, adminEmail: t.email });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.status, 'ACTIVE', r.text);
    assert.match(r.body.invitationUrl, /\/invite#[\w-]{20,}$/, 'token travels in the URL fragment, never in the path');
    ids[key] = r.body.tenantId;
    t.token = r.body.invitationUrl.split('#')[1];
    assert.doesNotMatch(r.text, /postgresql:|secret|sbg_app_/i);
  }
  const dbs = psql(`SELECT datname FROM pg_database WHERE datname LIKE 'sbg_tenant_%'`).split('\n');
  const da = `sbg_tenant_${ids.a.replace(/-/g, '').slice(0, 12)}`;
  const db = `sbg_tenant_${ids.b.replace(/-/g, '').slice(0, 12)}`;
  assert.ok(dbs.includes(da) && dbs.includes(db));
  Object.assign(ids, { da, db, ra: da.replace('tenant', 'app'), rb: db.replace('tenant', 'app') });
});

test('both schemas at expected version; detail response leaks no credentials', async () => {
  for (const id of [ids.a, ids.b]) {
    const r = await platform.call('GET', `/platform/tenants/${id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.database.schemaVersion, LATEST_TENANT_MIGRATION);
    assert.equal(r.body.health, 'UP');
    assert.doesNotMatch(r.text, /postgresql:|secret|password|sbg_app_|"host"/i);
  }
});

test('DB roles are restricted: no superuser, cannot connect to the other tenant DB or platform DB', () => {
  for (const [role, own, other] of [[ids.ra, ids.da, ids.db], [ids.rb, ids.db, ids.da]]) {
    assert.equal(psql(`SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname='${role}'`), 'f');
    assert.equal(psql(`SELECT has_database_privilege('${role}','${own}','CONNECT')`), 't');
    assert.equal(psql(`SELECT has_database_privilege('${role}','${other}','CONNECT')`), 'f');
    assert.equal(psql(`SELECT has_database_privilege('${role}','sbg_platform','CONNECT')`), 'f');
  }
});

test('invitations accepted; admins log in', async () => {
  for (const [s, t] of [[alpha, A], [beta, B]]) {
    const acc = await s.call('POST', '/auth/invitations/accept', { token: t.token, password: t.password });
    assert.equal(acc.status, 200, acc.text);
    assert.equal((await s.call('POST', '/auth/invitations/accept', { token: t.token, password: t.password })).status, 400, 'token is one-time');
    assert.equal((await s.login(t.email, t.password)).status, 200);
  }
});

test('each tenant sees only its own clients', async () => {
  const ca = await alpha.call('POST', `/t/${A.slug}/r/clients`, { legalName: 'ALPHA-ONLY client' });
  const cb = await beta.call('POST', `/t/${B.slug}/r/clients`, { legalName: 'BETA-ONLY client' });
  assert.equal(ca.status, 201, ca.text);
  assert.equal(cb.status, 201, cb.text);
  ids.clientA = ca.body.id;
  ids.clientB = cb.body.id;
  const la = await alpha.call('GET', `/t/${A.slug}/r/clients`);
  const lb = await beta.call('GET', `/t/${B.slug}/r/clients`);
  assert.deepEqual(la.body.items.map((c) => c.legalName), ['ALPHA-ONLY client']);
  assert.deepEqual(lb.body.items.map((c) => c.legalName), ['BETA-ONLY client']);
});

test('cross-tenant requests fail safely', async () => {
  assert.equal((await beta.call('GET', `/t/${B.slug}/r/clients/${ids.clientA}`)).status, 404, 'Alpha client via Beta URL');
  assert.equal((await alpha.call('GET', `/t/${A.slug}/r/clients/${ids.clientB}`)).status, 404, 'Beta client via Alpha URL');
  assert.equal((await alpha.call('GET', `/t/${B.slug}/r/clients`)).status, 404, 'Alpha session on Beta URL');
  assert.equal((await beta.call('POST', `/t/${A.slug}/r/clients`, { legalName: 'x' })).status, 404, 'Beta writing to Alpha');
  assert.equal((await alpha.call('GET', `/platform/tenants`)).status, 403, 'tenant admin on platform routes');
  assert.equal((await outsider.call('GET', `/t/${A.slug}/r/clients`)).status, 401, 'unauthenticated');
  assert.equal((await alpha.call('GET', `/t/does-not-exist/r/clients`)).status, 404, 'unknown tenant');
});

test('input validation, CSRF and error shape', async () => {
  const bad = await alpha.call('POST', `/t/${A.slug}/r/clients`, { legalName: '', evil: 1 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_FAILED');
  assert.ok(bad.body.error.correlationId);
  const csrf = await alpha.call('POST', `/t/${A.slug}/r/clients`, { legalName: 'x' }, { origin: 'https://evil.example' });
  assert.equal(csrf.status, 403);
  assert.equal(csrf.body.error.code, 'CSRF_REJECTED');
});

test('suspending one tenant blocks it while the other keeps working', async () => {
  assert.equal((await platform.call('POST', `/platform/tenants/${ids.b}/suspend`)).status, 200);
  assert.equal((await beta.call('GET', `/t/${B.slug}/r/clients`)).status, 403);
  assert.equal((await alpha.call('GET', `/t/${A.slug}/r/clients`)).status, 200);
  assert.equal((await platform.call('POST', `/platform/tenants/${ids.b}/activate`)).status, 200);
  assert.equal((await beta.call('GET', `/t/${B.slug}/r/clients`)).status, 200);
});

test('an unreachable tenant database does not affect the other tenant', async () => {
  psql(`ALTER ROLE ${ids.rb} NOLOGIN`);
  psql(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename='${ids.rb}'`);
  try {
    const r = await beta.call('GET', `/t/${B.slug}/r/clients`);
    assert.ok(r.status >= 500, `beta should fail, got ${r.status}`);
    assert.doesNotMatch(r.text, /postgresql:|sbg_app_|password/i);
    assert.equal((await alpha.call('GET', `/t/${A.slug}/r/clients`)).status, 200);
  } finally {
    psql(`ALTER ROLE ${ids.rb} LOGIN`);
  }
});

test('account locks after repeated failed logins', async () => {
  const s = session();
  for (let i = 0; i < 5; i++) assert.equal((await s.login(A.email, 'wrong-password-xx')).status, 401);
  assert.equal((await s.login(A.email, A.password)).status, 401, 'locked even with correct password');
  psql(`UPDATE users SET locked_until = NULL WHERE email_normalized = '${A.email}'`, 'sbg_platform');
});

test('logout revokes the session immediately', async () => {
  assert.equal((await alpha.call('POST', '/auth/logout')).status, 200);
  assert.equal((await alpha.call('GET', `/t/${A.slug}/r/clients`)).status, 401);
});

test('no database credentials or secret values in the web container', () => {
  // Search for the real secret values from .env (not just names, which framework code may contain).
  const secrets = ['POSTGRES_PASSWORD', 'SBG_MIGRATOR_PASSWORD', 'SBG_PLATFORM_APP_PASSWORD', 'SBG_PROVISIONER_PASSWORD', 'ENCRYPTION_KEY']
    .map((k) => env[k]);
  const pattern = ['postgresql://', 'sbg_app_', ...secrets].join('\n');
  const hits = execFileSync('docker', ['compose', 'exec', '-T', 'web', 'sh', '-c',
    'grep -rlF -f /dev/stdin /app /proc/1/environ 2>/dev/null || true'], { encoding: 'utf8', input: pattern }).trim();
  assert.equal(hits, '');
});
