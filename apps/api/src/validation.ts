import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid input',
      details: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
const RESERVED_SLUGS = new Set([
  'platform', 'admin', 'api', 'login', 'logout', 'auth', 'assets', 'static', '_next', 'health', 'healthz',
  'metrics', 'm', 'files', 'public', 'www', 'app', 'docs', 'support', 'status', 'invite', 'select-tenant', 'profile',
]);
export const isValidSlug = (s: string) => SLUG_RE.test(s) && !RESERVED_SLUGS.has(s);

export const uuidParam = z.string().uuid();
