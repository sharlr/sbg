import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Envelope format: v1:<iv>:<tag>:<ciphertext> (AES-256-GCM). Replaceable by a real secret manager later.
export function encrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), ct.toString('base64')].join(':');
}

export function decrypt(envelope: string, key: Buffer): string {
  const [v, iv, tag, ct] = envelope.split(':');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported secret envelope');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
