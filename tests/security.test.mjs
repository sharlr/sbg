// Security checklist tests. Run LAST (the rate-limit test exhausts the login budget for ~1 minute).
//   node --test tests/security.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, env, newTenant, ok, RUN, session } from './helpers.mjs';

test('security headers on pages and API; no framework fingerprints', async () => {
  for (const path of ['/login', '/api/v1/health']) {
    const r = await fetch(`${BASE}${path}`);
    const h = r.headers;
    assert.match(h.get('content-security-policy') ?? '', /default-src 'self'.*frame-ancestors 'none'/, path);
    assert.equal(h.get('x-frame-options'), 'DENY', path);
    assert.equal(h.get('x-content-type-options'), 'nosniff', path);
    assert.ok(h.get('referrer-policy'), path);
    assert.match(h.get('permissions-policy') ?? '', /camera=\(\)/, path);
    assert.equal(h.get('x-powered-by'), null, path);
    assert.doesNotMatch(h.get('server') ?? '', /\d/, `${path}: server version hidden`);
  }
});

test('API is same-origin only (no CORS grants)', async () => {
  const pre = await fetch(`${BASE}/api/v1/auth/me`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  const get = await fetch(`${BASE}/api/v1/health`, { headers: { origin: 'https://evil.example' } });
  assert.equal(get.headers.get('access-control-allow-origin'), null);
});

test('no exposed files', async () => {
  for (const path of ['/.env', '/.git/config', '/.env.example', '/api/v1/../.env', '/_next/static/chunks/main.js.map', '/server.js', '/package.json']) {
    const r = await fetch(`${BASE}${path}`);
    assert.ok([404, 400].includes(r.status), `${path} -> ${r.status}`);
  }
});

test('session cookie is HttpOnly + SameSite; errors leak nothing', async () => {
  const r = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' },
    body: JSON.stringify({ email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD }),
  });
  const cookie = r.headers.getSetCookie().find((c) => c.startsWith('sbg_session=')) ?? '';
  assert.match(cookie, /HttpOnly/i);
  assert.match(cookie, /SameSite=Lax/i);
  const s = session();
  const bad = await s.call('POST', '/auth/login', { email: "x' OR 1=1 --@x.test", password: 'x' });
  assert.equal(bad.status, 401);
  assert.doesNotMatch(bad.text, /prisma|sql|stack|at \w+ \(/i);
});

test('no privilege escalation through role assignment', async () => {
  const platform = session();
  await ok(platform, 'POST', '/auth/login', { email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD }, 200);
  const slug = `sec-${RUN}`;
  const T = `/t/${slug}`;
  const { owner } = await newTenant(platform, slug, `owner-sec-${RUN}@example.test`, 'owner-password-123');
  await ok(owner, 'POST', `${T}/roles`, { code: 'POWER', name: 'Power', permissions: ['roles.manage', 'users.manage'] });
  const inv = await ok(owner, 'POST', `${T}/users/invite`, { email: `gm-${RUN}@example.test`, roles: ['GENERAL_MANAGER'] });
  const gm = session();
  await ok(gm, 'POST', '/auth/invitations/accept', { token: inv.invitationUrl.split('#')[1], password: 'manager-password-1' });
  await ok(gm, 'POST', '/auth/login', { email: `gm-${RUN}@example.test`, password: 'manager-password-1' }, 200);
  assert.equal((await gm.call('POST', `${T}/users/invite`, { email: `x-${RUN}@example.test`, roles: ['POWER'] })).status, 403, 'cannot grant permissions you lack');
  assert.equal((await gm.call('POST', `${T}/users/invite`, { email: `y-${RUN}@example.test`, roles: ['TENANT_OWNER'] })).status, 403, 'cannot grant owner');
  assert.equal((await gm.call('PUT', `${T}/users/${inv.userId}/roles`, { roles: ['GENERAL_MANAGER', 'POWER'] })).status, 403, 'cannot self-escalate');
  assert.equal((await gm.call('POST', `${T}/users/invite`, { email: `z-${RUN}@example.test`, roles: ['TECHNICIAN'] })).status, 201, 'can grant a subset');
  assert.equal((await gm.call('POST', `${T}/roles`, { code: 'X', name: 'x', permissions: [] })).status, 403, 'roles.manage required');
});

test('login is rate-limited per IP (429)', async () => {
  const s = session();
  const statuses = [];
  for (let i = 0; i < 45; i++) statuses.push((await s.call('POST', '/auth/login', { email: `nobody-${i}@example.test`, password: 'wrong-password' }, { 'x-no-retry': '1' })).status);
  assert.ok(statuses.includes(429), `expected 429 among ${[...new Set(statuses)]}`);
});
