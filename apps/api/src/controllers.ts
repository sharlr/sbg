import {
  Body, ConflictException, Controller, Get, HttpCode, Injectable, Logger, NotFoundException, Param, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, hashPassword, normalizeEmail, PLATFORM_SUPER_ADMIN, PlatformAdminGuard } from './auth';
import { config } from './config';
import { randomToken, sha256 } from './crypto';
import { PlatformDb } from './platform-db';
import { ProvisioningService } from './provisioning';
import { TenantDbManager } from './tenant-db';
import type { AppRequest } from './types';
import { isValidSlug, parse, uuidParam } from './validation';

const Password = z.string().min(12, 'Password must be at least 12 characters').max(200);
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });

@Controller('health')
export class HealthController {
  constructor(private db: PlatformDb) {}

  @Get()
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready() {
    await this.db.$queryRaw`SELECT 1`;
    return { status: 'ready' };
  }
}

const CreateTenant = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z.string().trim().toLowerCase().refine(isValidSlug, 'Invalid or reserved slug'),
  adminEmail: z.string().trim().email().max(320),
  defaultLocale: z.enum(['fr', 'en']).default('fr'),
  timezone: z.string().max(64).default('Africa/Djibouti').refine((tz) => {
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
  }, 'Unknown timezone'),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/).default('DJF'),
  adminPassword: z.string().min(12, 'Password must be at least 12 characters').max(200).optional(),
}).strict();

// Never select secret_ref, credentials or hostnames into a response.
const tenantSafe = {
  id: true, name: true, slug: true, status: true, defaultLocale: true, timezone: true, createdAt: true, activatedAt: true,
  database: { select: { status: true, schemaVersion: true } },
} as const;

@Controller('platform')
@UseGuards(AuthGuard, PlatformAdminGuard)
export class PlatformController {
  constructor(private db: PlatformDb, private prov: ProvisioningService, private mgr: TenantDbManager) {}

  @Get('tenants')
  tenants() {
    return this.db.tenant.findMany({ select: tenantSafe, orderBy: { createdAt: 'desc' } });
  }

  @Post('tenants')
  async create(@Body() body: unknown, @Req() req: AppRequest) {
    const { adminPassword, ...input } = parse(CreateTenant, body); // the password never enters the stored provisioning job
    const result = await this.prov.create(input, req.user!.id);
    await this.db.audit(req, 'TENANT_CREATE', 'tenant', result.tenantId, { slug: input.slug, status: result.status });
    if (result.status !== 'ACTIVE' || !adminPassword) return result;
    // With a password the administrator can sign in at once: no invitation link.
    const user = await this.db.user.findUniqueOrThrow({ where: { emailNormalized: normalizeEmail(input.adminEmail) } });
    if (user.status !== 'INVITED') return { ...result, invitationUrl: undefined, existingAccount: true };
    const now = new Date();
    await this.db.$transaction([
      this.db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(adminPassword), status: 'ACTIVE', emailVerifiedAt: now } }),
      this.db.userMembership.updateMany({ where: { userId: user.id, status: 'PENDING' }, data: { status: 'ACTIVE', joinedAt: now } }),
      this.db.tenantInvitation.deleteMany({ where: { tenantId: result.tenantId, email: user.email ?? input.adminEmail, acceptedAt: null } }),
    ]);
    return { ...result, invitationUrl: undefined, existingAccount: false };
  }

  @Get('tenants/:id')
  async tenant(@Param('id') id: string) {
    const tenantId = parse(uuidParam, id);
    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId }, select: tenantSafe });
    if (!tenant) throw notFound();
    const [jobs, members, db] = await Promise.all([
      this.db.tenantProvisioningJob.findMany({
        where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 10,
        select: { id: true, status: true, step: true, attempts: true, errorCode: true, createdAt: true, updatedAt: true },
      }),
      this.db.userMembership.findMany({ where: { tenantId }, select: { status: true, joinedAt: true, user: { select: { email: true, status: true } } } }),
      this.db.tenantDatabase.findUnique({ where: { tenantId } }),
    ]);
    const health = tenant.status === 'ACTIVE' && db ? await this.mgr.healthCheck(tenantId, db) : 'N/A';
    return { ...tenant, health, jobs, members };
  }

  @Post('tenants/:id/retry')
  @HttpCode(200)
  async retry(@Param('id') id: string, @Req() req: AppRequest) {
    const result = await this.prov.retry(parse(uuidParam, id));
    await this.db.audit(req, 'TENANT_PROVISION_RETRY', 'tenant', result.tenantId, { status: result.status });
    return result;
  }

  @Post('tenants/:id/suspend')
  @HttpCode(200)
  suspend(@Param('id') id: string, @Req() req: AppRequest) {
    return this.transition(parse(uuidParam, id), 'ACTIVE', 'SUSPENDED', req);
  }

  @Post('tenants/:id/activate')
  @HttpCode(200)
  activate(@Param('id') id: string, @Req() req: AppRequest) {
    return this.transition(parse(uuidParam, id), 'SUSPENDED', 'ACTIVE', req);
  }

  /**
   * Creates (or grants) a tenant super-admin (TENANT_OWNER). With a password, a new or still-invited account is activated
   * immediately; without one, a one-time invitation link is returned. An already-active account keeps its own password.
   */
  @Post('tenants/:id/owners')
  async createOwner(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const tenantId = parse(uuidParam, id);
    const { email, password } = parse(z.object({
      email: z.string().trim().email().max(320),
      password: z.string().min(12, 'Password must be at least 12 characters').max(200).optional(),
    }).strict(), body);
    const tenant = await this.db.tenant.findUnique({ where: { id: tenantId }, include: { database: true } });
    if (!tenant) throw notFound();
    if (tenant.status !== 'ACTIVE' || !tenant.database) throw new ConflictException({ code: 'TENANT_NOT_ACTIVE', message: 'The tenant must be active' });
    const emailNormalized = normalizeEmail(email);
    let user = await this.db.user.findUnique({ where: { emailNormalized } });
    if (user && ['LOCKED', 'DISABLED'].includes(user.status)) throw new ConflictException({ code: 'ACCOUNT_DISABLED', message: 'This account is locked or disabled' });
    if (user?.status === 'ACTIVE' && password) {
      throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'This account already has its own password. Leave the password empty to just grant owner access.' });
    }
    if (!user) {
      user = await this.db.user.create({
        data: {
          email, emailNormalized, passwordHash: await hashPassword(password ?? randomToken()),
          status: password ? 'ACTIVE' : 'INVITED', emailVerifiedAt: password ? new Date() : null,
        },
      });
    } else if (password) {
      user = await this.db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password), status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null } });
    }
    const active = user.status === 'ACTIVE';
    await this.db.userMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      update: { status: active ? 'ACTIVE' : 'PENDING', ...(active && { joinedAt: new Date() }) },
      create: { userId: user.id, tenantId, status: active ? 'ACTIVE' : 'PENDING', invitedBy: req.user!.id, joinedAt: active ? new Date() : null },
    });
    const tdb = this.mgr.getClient(tenant.id, tenant.database);
    await tdb.tenantUser.upsert({ where: { globalUserId: user.id }, update: {}, create: { globalUserId: user.id, email: user.email } });
    const owner = await tdb.role.findUniqueOrThrow({ where: { code: 'TENANT_OWNER' } });
    await tdb.userRole.createMany({ data: [{ userId: user.id, roleId: owner.id }], skipDuplicates: true });
    let invitationUrl: string | undefined;
    if (!active) {
      const token = randomToken();
      await this.db.tenantInvitation.create({
        data: { tenantId, email: user.email ?? email, tokenHash: sha256(token), invitedBy: req.user!.id, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
      });
      invitationUrl = `${config.publicUrl}/invite#${token}`;
    }
    await this.db.audit(req, 'TENANT_OWNER_CREATE', 'tenant', tenantId, { email: user.email, method: password ? 'PASSWORD_SET' : active ? 'GRANTED' : 'INVITATION' });
    return { userId: user.id, email: user.email, status: user.status, invitationUrl };
  }

  @Get('audit')
  audit() {
    return this.db.platformAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  // ───────── User administration (all accounts across the platform) ─────────

  @Get('users')
  async users(@Query('q') q?: string) {
    const term = q?.trim().slice(0, 100);
    const now = new Date();
    const rows = await this.db.user.findMany({
      where: term ? { OR: ['email', 'username', 'displayName'].map((k) => ({ [k]: { contains: term, mode: 'insensitive' as const } })) } : {},
      select: {
        id: true, email: true, username: true, displayName: true, status: true, mfaEnabled: true, failedLoginCount: true, lockedUntil: true,
        createdAt: true, lastLoginAt: true,
        platformRoles: { select: { role: { select: { code: true } } } },
        memberships: { select: { status: true, tenant: { select: { id: true, name: true, slug: true, status: true } } } },
        _count: { select: { sessions: { where: { revokedAt: null, expiresAt: { gt: now } } } } },
      },
      orderBy: { createdAt: 'desc' }, take: 500,
    });
    return rows.map(({ platformRoles, _count, lockedUntil, ...u }) => ({
      ...u, locked: !!lockedUntil && lockedUntil > now, lockedUntil,
      isPlatformAdmin: platformRoles.some((r) => r.role.code === PLATFORM_SUPER_ADMIN), activeSessions: _count.sessions,
    }));
  }

  /** Adds a platform administrator (an account that manages tenants and users, not a company member). */
  @Post('users')
  async createAdmin(@Body() body: unknown, @Req() req: AppRequest) {
    const input = parse(z.object({
      email: z.string().trim().email().max(320), password: Password, displayName: z.string().trim().max(120).optional(),
    }).strict(), body);
    const emailNormalized = normalizeEmail(input.email);
    if (await this.db.user.findUnique({ where: { emailNormalized } })) {
      throw new ConflictException({ code: 'ACCOUNT_EXISTS', message: 'An account with this email already exists; grant it platform admin from the list instead' });
    }
    const role = await this.db.platformRole.findUniqueOrThrow({ where: { code: PLATFORM_SUPER_ADMIN } });
    const user = await this.db.user.create({
      data: {
        email: input.email, emailNormalized, displayName: input.displayName || null, passwordHash: await hashPassword(input.password),
        status: 'ACTIVE', emailVerifiedAt: new Date(), platformRoles: { create: { roleId: role.id } },
      },
    });
    await this.db.audit(req, 'PLATFORM_ADMIN_CREATE', 'user', user.id, { email: user.email });
    return { id: user.id, email: user.email };
  }

  /** Sets a new password: unlocks the account, activates an invited one and signs it out everywhere. */
  @Post('users/:id/password')
  @HttpCode(200)
  async setPassword(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const user = await this.account(id);
    const { password } = parse(z.object({ password: Password }).strict(), body);
    if (user.status === 'DISABLED') throw new ConflictException({ code: 'ACCOUNT_DISABLED', message: 'Enable the account first' });
    const now = new Date();
    await this.db.$transaction([
      this.db.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(password), failedLoginCount: 0, lockedUntil: null, ...(user.status === 'INVITED' && { status: 'ACTIVE', emailVerifiedAt: now }) },
      }),
      ...(user.status === 'INVITED' ? [this.db.userMembership.updateMany({ where: { userId: user.id, status: 'PENDING' }, data: { status: 'ACTIVE', joinedAt: now } })] : []),
      this.revokeSessions(user.id, req),
    ]);
    await this.db.audit(req, 'USER_PASSWORD_SET', 'user', user.id, { email: user.email });
    return { id: user.id, status: user.status === 'INVITED' ? 'ACTIVE' : user.status };
  }

  @Post('users/:id/disable')
  @HttpCode(200)
  async disable(@Param('id') id: string, @Req() req: AppRequest) {
    const user = await this.account(id);
    if (user.id === req.user!.id) throw new ConflictException({ code: 'SELF', message: 'You cannot disable your own account' });
    if (user.status === 'DISABLED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Account is already disabled' });
    await this.assertNotLastAdmin(user.id);
    await this.db.$transaction([this.db.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } }), this.revokeSessions(user.id, req)]);
    await this.db.audit(req, 'USER_DISABLE', 'user', user.id, { email: user.email });
    return { id: user.id, status: 'DISABLED' };
  }

  @Post('users/:id/enable')
  @HttpCode(200)
  async enable(@Param('id') id: string, @Req() req: AppRequest) {
    const user = await this.account(id);
    if (!['DISABLED', 'LOCKED'].includes(user.status)) throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Account is not disabled' });
    await this.db.user.update({ where: { id: user.id }, data: { status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null } });
    await this.db.audit(req, 'USER_ENABLE', 'user', user.id, { email: user.email });
    return { id: user.id, status: 'ACTIVE' };
  }

  /** Clears a temporary lock caused by repeated wrong passwords. */
  @Post('users/:id/unlock')
  @HttpCode(200)
  async unlock(@Param('id') id: string, @Req() req: AppRequest) {
    const user = await this.account(id);
    await this.db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    await this.db.audit(req, 'USER_UNLOCK', 'user', user.id, { email: user.email });
    return { id: user.id };
  }

  /** Signs the account out of every device (your own current session is kept). */
  @Post('users/:id/sessions/revoke')
  @HttpCode(200)
  async revoke(@Param('id') id: string, @Req() req: AppRequest) {
    const user = await this.account(id);
    const { count } = await this.revokeSessions(user.id, req);
    await this.db.audit(req, 'USER_SESSIONS_REVOKE', 'user', user.id, { email: user.email, count });
    return { revoked: count };
  }

  @Post('users/:id/platform-admin')
  @HttpCode(200)
  async platformAdmin(@Param('id') id: string, @Body() body: unknown, @Req() req: AppRequest) {
    const user = await this.account(id);
    const { grant } = parse(z.object({ grant: z.boolean() }).strict(), body);
    const role = await this.db.platformRole.findUniqueOrThrow({ where: { code: PLATFORM_SUPER_ADMIN } });
    if (grant) {
      if (user.status !== 'ACTIVE') throw new ConflictException({ code: 'ACCOUNT_NOT_ACTIVE', message: 'Only an active account can be a platform admin' });
      await this.db.platformUserRole.createMany({ data: [{ userId: user.id, roleId: role.id }], skipDuplicates: true });
    } else {
      if (user.id === req.user!.id) throw new ConflictException({ code: 'SELF', message: 'You cannot remove your own platform admin rights' });
      await this.assertNotLastAdmin(user.id);
      await this.db.platformUserRole.deleteMany({ where: { userId: user.id, roleId: role.id } });
    }
    await this.db.audit(req, grant ? 'PLATFORM_ADMIN_GRANT' : 'PLATFORM_ADMIN_REVOKE', 'user', user.id, { email: user.email });
    return { id: user.id, isPlatformAdmin: grant };
  }

  private async account(id: string) {
    const user = await this.db.user.findUnique({ where: { id: parse(uuidParam, id) } });
    if (!user) throw notFound();
    return user;
  }

  private revokeSessions(userId: string, req: AppRequest) {
    return this.db.userSession.updateMany({ where: { userId, revokedAt: null, id: { not: req.sessionId! } }, data: { revokedAt: new Date() } });
  }

  /** The platform must always keep at least one active administrator. */
  private async assertNotLastAdmin(userId: string) {
    const admins = await this.db.platformUserRole.findMany({ where: { role: { code: PLATFORM_SUPER_ADMIN }, user: { status: 'ACTIVE' } }, select: { userId: true } });
    if (admins.some((a) => a.userId === userId) && admins.length <= 1) {
      throw new ConflictException({ code: 'LAST_ADMIN', message: 'This is the last active platform administrator' });
    }
  }

  private async transition(tenantId: string, from: string, to: string, req: AppRequest) {
    const { count } = await this.db.tenant.updateMany({ where: { id: tenantId, status: from }, data: { status: to } });
    if (!count) throw new ConflictException({ code: 'INVALID_TRANSITION', message: `Tenant is not ${from}` });
    this.mgr.invalidate(tenantId);
    await this.db.audit(req, `TENANT_${to}`, 'tenant', tenantId);
    return { id: tenantId, status: to };
  }
}

/** Ensures the platform role exists and creates the first platform admin from env, once. */
@Injectable()
export class BootstrapService {
  constructor(private db: PlatformDb) {}

  async run() {
    const role = await this.db.platformRole.upsert({
      where: { code: PLATFORM_SUPER_ADMIN }, update: {}, create: { code: PLATFORM_SUPER_ADMIN, name: 'Platform Super Admin' },
    });
    const email = config.bootstrapAdminEmail;
    const password = config.bootstrapAdminPassword;
    if (!email || !password) return;
    const emailNormalized = normalizeEmail(email);
    if (await this.db.user.findUnique({ where: { emailNormalized } })) return;
    const user = await this.db.user.create({
      data: { email, emailNormalized, passwordHash: await hashPassword(password), status: 'ACTIVE', emailVerifiedAt: new Date() },
    });
    await this.db.platformUserRole.create({ data: { userId: user.id, roleId: role.id } });
    new Logger('Bootstrap').log(`platform admin created: ${email}`);
  }
}
