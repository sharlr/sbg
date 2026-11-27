// Writes .env with fresh random secrets (refuses to overwrite an existing .env).
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = new URL('../../.env', import.meta.url);
if (existsSync(file)) { console.error('.env already exists — not overwriting'); process.exit(1); }
const hex = () => randomBytes(24).toString('hex');
writeFileSync(file, [
  'PUBLIC_APP_URL=http://localhost:18080',
  'TRUST_PROXY_HOPS=1',
  `POSTGRES_PASSWORD=${hex()}`,
  `SBG_MIGRATOR_PASSWORD=${hex()}`,
  `SBG_PLATFORM_APP_PASSWORD=${hex()}`,
  `SBG_PROVISIONER_PASSWORD=${hex()}`,
  `ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
  'BOOTSTRAP_ADMIN_EMAIL=platform-admin@example.test',
  `BOOTSTRAP_ADMIN_PASSWORD=${randomBytes(12).toString('base64url')}`,
  '',
].join('\n'));
console.log('.env written');
