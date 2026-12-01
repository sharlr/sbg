const required = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`Missing required env var ${k}`);
  return v;
};

const publicUrl = required('PUBLIC_APP_URL');
const encryptionKey = Buffer.from(required('ENCRYPTION_KEY'), 'base64');
if (encryptionKey.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes, base64-encoded');
if (process.env.BOOTSTRAP_ADMIN_PASSWORD && process.env.BOOTSTRAP_ADMIN_PASSWORD.length < 12) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters');
// Plain http is only acceptable for local development (secure cookies require https).
if (process.env.NODE_ENV === 'production' && !['https:'].includes(new URL(publicUrl).protocol) && !['localhost', '127.0.0.1'].includes(new URL(publicUrl).hostname)) {
  throw new Error('PUBLIC_APP_URL must use https in production');
}

const origin = new URL(publicUrl);
// A local install is reachable as both localhost and 127.0.0.1 (same machine, same port); a real domain gets no aliases.
const loopback = ['localhost', '127.0.0.1'].includes(origin.hostname)
  ? ['localhost', '127.0.0.1'].map((h) => `${origin.protocol}//${h}${origin.port ? `:${origin.port}` : ''}`)
  : [];

export const config = {
  publicUrl,
  publicOrigin: origin.origin,
  allowedOrigins: new Set([origin.origin, ...loopback]),
  secureCookies: publicUrl.startsWith('https://'),
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? 1),
  encryptionKey,
  provisionerUrl: required('TENANT_PROVISIONER_DATABASE_URL'),
  migratorPassword: required('TENANT_MIGRATOR_PASSWORD'),
  tenantDbHost: process.env.TENANT_DB_HOST ?? 'postgres',
  tenantDbPort: Number(process.env.TENANT_DB_PORT ?? 5432),
  tenantPoolSize: Number(process.env.TENANT_POOL_SIZE ?? 5),
  tenantClientCacheMax: Number(process.env.TENANT_CLIENT_CACHE_MAX ?? 50),
  sessionIdleMinutes: Number(process.env.SESSION_IDLE_MINUTES ?? 30),
  sessionAbsoluteHours: Number(process.env.SESSION_ABSOLUTE_HOURS ?? 12),
  bootstrapAdminEmail: process.env.BOOTSTRAP_ADMIN_EMAIL,
  bootstrapAdminPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD,
  // Outgoing mail (SMTP). When SMTP_HOST is unset, the "email document" feature is disabled and reports it clearly.
  smtp: process.env.SMTP_HOST
    ? {
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === 'true', // true = implicit TLS (port 465)
        user: process.env.SMTP_USER || undefined,
        pass: process.env.SMTP_PASS || undefined,
      }
    : null,
  mailFrom: process.env.MAIL_FROM || process.env.SMTP_USER || 'no-reply@localhost',
  // Internal origin Chromium loads print pages from: must be the nginx front (so /api/v1 is proxied, same-origin as the browser).
  renderOrigin: process.env.RENDER_ORIGIN ?? 'http://sbg-nginx',
  chromiumPath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
};
