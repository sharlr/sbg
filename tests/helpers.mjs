// Shared helpers for the acceptance suites (run against the live local stack on PUBLIC_APP_URL).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
export const BASE = env.PUBLIC_APP_URL;
export const RUN = Date.now().toString(36);

/** A cookie-jar session against the API. call() returns { status, body, text }. */
export function session() {
  let cookie = '';
  const call = async (method, path, body, headers = {}, attempt = 0) => {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: { origin: BASE, ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    });
    // The suite outpaces nginx's per-IP rate limits; back off and retry like a polite client (the security suite tests the limit itself).
    if (res.status === 429 && !headers['x-no-retry'] && attempt < 8) {
      await new Promise((r) => setTimeout(r, path.startsWith('/auth/') ? 8000 : 1000));
      return call(method, path, body, headers, attempt + 1);
    }
    const set = res.headers.getSetCookie().find((c) => c.startsWith('sbg_session='));
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, text };
  };
  return { call, login: (email, password) => call('POST', '/auth/login', { email, password }), cookie: () => cookie };
}

/** Calls and asserts an expected status, returning the body. */
export async function ok(s, method, path, body, expected = [200, 201]) {
  const r = await s.call(method, path, body);
  const want = Array.isArray(expected) ? expected : [expected];
  if (!want.includes(r.status)) throw new Error(`${method} ${path} -> ${r.status}: ${r.text.slice(0, 400)}`);
  return r.body;
}

export const psql = (sql, db = 'postgres') =>
  execFileSync('docker', ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'postgres', '-d', db, '-tAc', sql], { encoding: 'utf8' }).trim();

/** Creates a tenant as platform admin, accepts the owner invitation, returns a logged-in owner session. */
export async function newTenant(platform, slug, email, password) {
  const r = await ok(platform, 'POST', '/platform/tenants', { name: `${slug} SARL`, slug, adminEmail: email });
  if (r.status !== 'ACTIVE') throw new Error(`provisioning failed: ${JSON.stringify(r)}`);
  const owner = session();
  await ok(owner, 'POST', '/auth/invitations/accept', { token: r.invitationUrl.split('#')[1], password });
  await ok(owner, 'POST', '/auth/login', { email, password }, 200);
  return { owner, tenantId: r.tenantId };
}

export const n = (v) => Number(v);
