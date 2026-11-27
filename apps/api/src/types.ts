import type { Request } from 'express';
import type { PrismaClient as TenantClient } from '../generated/tenant';

export interface SessionUser { id: string; email: string | null; username: string | null }

export interface TenantContext {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly db: TenantClient;
}

export type AppRequest = Request & {
  correlationId: string;
  user?: SessionUser;
  sessionId?: string;
  tenant?: TenantContext;
  permissions?: Set<string>;
};
