import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { decrypt, encrypt } from './crypto';
import { isValidSlug } from './validation';

test('secret envelope round-trips and rejects tampering / wrong key', () => {
  const key = randomBytes(32);
  const env = encrypt('s3cret', key);
  assert.equal(decrypt(env, key), 's3cret');
  assert.throws(() => decrypt(env, randomBytes(32)));
  const parts = env.split(':');
  parts[3] = Buffer.from('x').toString('base64');
  assert.throws(() => decrypt(parts.join(':'), key));
});

test('slug validation rejects reserved and malformed slugs', () => {
  for (const ok of ['alpha', 'beta-2', 'nexus-rajan']) assert.ok(isValidSlug(ok), ok);
  for (const bad of ['api', 'platform', 'login', 'A', 'a', '-x', 'x-', 'has space', 'a_b', '../x']) assert.ok(!isValidSlug(bad), bad);
});
