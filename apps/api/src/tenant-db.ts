import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy,
  ServiceUnavailableException, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { TenantDatabase } from '../generated/platform';
import { PrismaClient as TenantClient } from '../generated/tenant';
import { config } from './config';
import { decrypt } from './crypto';
import { PlatformDb } from './platform-db';
import type { AppRequest } from './types';
import { isValidSlug } from './validation';

type DbRef = Pick<TenantDatabase, 'username' | 'host' | 'port' | 'databaseName' | 'sslMode'>;

/** Built only server-side from the platform registry; never from request input. */
export function tenantDbUrl(d: DbRef, password: string) {
  const params = new URLSearchParams({ connection_limit: String(config.tenantPoolSize), pool_timeout: '10', connect_timeout: '5' });
  if (d.sslMode !== 'disable') params.set('sslmode', d.sslMode);
  return `postgresql://${encodeURIComponent(d.username)}:${encodeURIComponent(password)}@${d.host}:${d.port}/${d.databaseName}?${params}`;
}

/** Bounded LRU cache of pooled tenant Prisma clients, keyed by verified tenant id + config version (spec §8). */
@Injectable()
export class TenantDbManager implements OnModuleDestroy {
  private cache = new Map<string, { client: TenantClient; version: number; lastUsed: number }>();
  private timer = setInterval(() => this.evictIdle(), 60_000);

  constructor() {
    this.timer.unref();
  }

  getClient(tenantId: string, d: TenantDatabase): TenantClient {
    if (d.status !== 'READY') throw new ServiceUnavailableException({ code: 'SERVICE_UNAVAILABLE', message: 'Service temporarily unavailable' });
    const hit = this.cache.get(tenantId);
    this.cache.delete(tenantId); // re-inserted below => most recently used
    if (hit && hit.version === d.configVersion) {
      hit.lastUsed = Date.now();
      this.cache.set(tenantId, hit);
      return hit.client;
    }
    if (hit) void hit.client.$disconnect().catch(() => undefined);
    if (this.cache.size >= config.tenantClientCacheMax) this.invalidate(this.cache.keys().next().value!);
    const client = new TenantClient({ datasourceUrl: tenantDbUrl(d, decrypt(d.secretRef, config.encryptionKey)) });
    this.cache.set(tenantId, { client, version: d.configVersion, lastUsed: Date.now() });
    return client;
  }

  invalidate(tenantId: string) {
    const e = this.cache.get(tenantId);
    this.cache.delete(tenantId);
    void e?.client.$disconnect().catch(() => undefined);
  }

  async healthCheck(tenantId: string, d: TenantDatabase): Promise<'UP' | 'DOWN'> {
    try {
      await this.getClient(tenantId, d).$queryRaw`SELECT 1`;
      return 'UP';
    } catch {
      return 'DOWN';
    }
  }

  private evictIdle() {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [id, e] of this.cache) if (e.lastUsed < cutoff) this.invalidate(id);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await Promise.all([...this.cache.values()].map((e) => e.client.$disconnect().catch(() => undefined)));
    this.cache.clear();
  }
}

/** Resolves /t/:tenantSlug, requires ACTIVE membership, attaches an immutable TenantContext (spec §7.2). */
@Injectable()
export class TenantGuard implements CanActivate {
  private log = new Logger('TenantGuard');

  constructor(private db: PlatformDb, private mgr: TenantDbManager) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const notFound = new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const slug = String(req.params.tenantSlug ?? '').toLowerCase();
    if (!isValidSlug(slug)) throw notFound;

    const tenant = await this.db.tenant.findUnique({ where: { slug }, include: { database: true } });
    if (!tenant || tenant.status === 'DELETED') throw notFound;
    const membership = await this.db.userMembership.findUnique({
      where: { userId_tenantId: { userId: req.user!.id, tenantId: tenant.id } },
    });
    if (membership?.status !== 'ACTIVE') {
      this.log.warn(`denied tenant access user=${req.user!.id} tenant=${tenant.id} cid=${req.correlationId}`);
      throw notFound; // do not reveal that the tenant exists
    }
    if (tenant.status !== 'ACTIVE' || !tenant.database) {
      throw new ForbiddenException({ code: 'TENANT_UNAVAILABLE', message: 'This workspace is not available' });
    }
    req.tenant = Object.freeze({ id: tenant.id, slug, name: tenant.name, db: this.mgr.getClient(tenant.id, tenant.database) });
    return true;
  }
}

const PERMISSION_KEY = 'sbg:permission';
export const RequirePermission = (code: string) => SetMetadata(PERMISSION_KEY, code);

/** Loads the user's tenant-local permissions; enforces @RequirePermission. Must run after TenantGuard. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const rows = await req.tenant!.db.$queryRaw<{ code: string }[]>`
      SELECT DISTINCT p.code FROM user_roles ur
      JOIN role_permissions rp ON rp.role_id = ur.role_id
      JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = ${req.user!.id}::uuid`;
    req.permissions = new Set(rows.map((r) => r.code));
    const needed = this.reflector.get<string | undefined>(PERMISSION_KEY, ctx.getHandler());
    if (needed && !req.permissions.has(needed)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Permission denied' });
    return true;
  }
}
