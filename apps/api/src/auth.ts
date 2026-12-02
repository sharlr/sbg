import {
  BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpCode, Injectable,
  Param, Patch, Post, Req, Res, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import type { Response } from 'express';
import { z } from 'zod';
import { config } from './config';
import { randomToken, sha256 } from './crypto';
import { clientIp, PlatformDb } from './platform-db';
import type { AppRequest, SessionUser } from './types';
import { TenantDbManager } from './tenant-db';
import { isValidSlug, parse } from './validation';

export const SESSION_COOKIE = 'sbg_session';
export const PLATFORM_SUPER_ADMIN = 'PLATFORM_SUPER_ADMIN';
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (p: string) => argon2.hash(p, ARGON);
export const normalizeEmail = (e: string) => e.trim().toLowerCase();

function readCookie(req: AppRequest, name: string) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

const invalidCredentials = () => new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });

@Injectable()
export class AuthService {
  private dummyHash = hashPassword(randomToken());

  constructor(private db: PlatformDb) {}

  /** Signs in with an email address or a username. */
  async login(identifier: string, password: string, req: AppRequest): Promise<string> {
    const emailNormalized = normalizeEmail(identifier);
    const user = emailNormalized.includes('@')
      ? await this.db.user.findUnique({ where: { emailNormalized } })
      : await this.db.user.findUnique({ where: { username: emailNormalized } });
    const history = (success: boolean, reason?: string) =>
      this.db.loginHistory.create({
        data: { userId: user?.id, emailAttempted: emailNormalized, success, reason, ip: clientIp(req), userAgent: req.headers['user-agent'] },
      });

    if (!user) {
      await argon2.verify(await this.dummyHash, password); // equalise timing for unknown accounts
      await history(false, 'UNKNOWN_USER');
      throw invalidCredentials();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await history(false, 'LOCKED');
      throw invalidCredentials();
    }
    if (!(await argon2.verify(user.passwordHash, password))) {
      const count = user.failedLoginCount + 1;
      const lock = count >= MAX_FAILED_LOGINS;
      await this.db.user.update({
        where: { id: user.id },
        data: { failedLoginCount: lock ? 0 : count, ...(lock && { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }) },
      });
      await history(false, lock ? 'LOCKED_NOW' : 'BAD_PASSWORD');
      throw invalidCredentials();
    }
    if (user.status !== 'ACTIVE') {
      await history(false, `STATUS_${user.status}`);
      throw invalidCredentials();
    }

    const token = randomToken();
    await this.db.$transaction([
      this.db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } }),
      this.db.userSession.create({
        data: {
          userId: user.id, sessionHash: sha256(token), ip: clientIp(req), userAgent: req.headers['user-agent'],
          expiresAt: new Date(Date.now() + config.sessionAbsoluteHours * 3_600_000),
        },
      }),
    ]);
    await history(true);
    return token;
  }

  /** Validates the session; records the tenant/module being used (for "Connected users") at most once a minute or on change. */
  async validateSession(token: string, activity?: { tenant: string | null; module: string | null }): Promise<{ user: SessionUser; sessionId: string } | null> {
    const s = await this.db.userSession.findUnique({ where: { sessionHash: sha256(token) }, include: { user: true } });
    const now = Date.now();
    if (
      !s || s.revokedAt || s.expiresAt.getTime() <= now || s.user.status !== 'ACTIVE' ||
      now - s.lastSeenAt.getTime() > config.sessionIdleMinutes * 60_000
    ) return null;
    const moved = activity?.tenant && (activity.tenant !== s.lastTenant || activity.module !== s.lastModule);
    if (now - s.lastSeenAt.getTime() > 60_000 || moved) {
      await this.db.userSession.update({
        where: { id: s.id },
        data: { lastSeenAt: new Date(), ...(activity?.tenant && { lastTenant: activity.tenant, lastModule: activity.module }) },
      });
    }
    return { user: { id: s.user.id, email: s.user.email, username: s.user.username }, sessionId: s.id };
  }

  async acceptInvitation(token: string, password: string) {
    const invalid = new BadRequestException({ code: 'INVITATION_INVALID', message: 'Invitation is invalid or expired' });
    const inv = await this.db.tenantInvitation.findUnique({ where: { tokenHash: sha256(token) } });
    if (!inv || inv.acceptedAt || inv.expiresAt <= new Date()) throw invalid;
    const user = await this.db.user.findFirst({ where: { emailNormalized: normalizeEmail(inv.email) } });
    if (!user) throw invalid;
    // An existing active account keeps its password; the token only grants the membership.
    const setPassword = user.status === 'INVITED';
    const passwordHash = setPassword ? await hashPassword(password) : undefined;
    await this.db.$transaction([
      ...(setPassword
        ? [this.db.user.update({ where: { id: user.id }, data: { passwordHash, status: 'ACTIVE', emailVerifiedAt: new Date() } })]
        : []),
      this.db.userMembership.update({
        where: { userId_tenantId: { userId: user.id, tenantId: inv.tenantId } },
        data: { status: 'ACTIVE', joinedAt: new Date() },
      }),
      this.db.tenantInvitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
    ]);
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    // Cookie (web) or Authorization: Bearer <token> (mobile apps that can't keep a cookie jar).
    const auth = req.headers.authorization;
    const token = readCookie(req, SESSION_COOKIE) ?? (auth?.startsWith('Bearer ') ? auth.slice(7).trim() : null);
    // /api/v1/t/<slug>/<module>[/<sub>] → slug + module, e.g. docs/invoices or r/clients
    const seg = req.path.split('/').filter(Boolean);
    const activity = seg[2] === 't' && seg[3]
      ? { tenant: seg[3].slice(0, 63), module: (['r', 'docs', 'reports', 'settings'].includes(seg[4]) && seg[5] && !/^[0-9a-f-]{36}$/.test(seg[5]) ? `${seg[4]}/${seg[5]}` : seg[4] ?? 'dashboard').slice(0, 60) }
      : null;
    const session = token ? await this.auth.validateSession(token, activity ?? undefined) : null;
    if (!session) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Authentication required' });
    req.user = session.user;
    req.sessionId = session.sessionId;
    return true;
  }
}

@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private db: PlatformDb) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const ok = await this.db.platformUserRole.findFirst({ where: { userId: req.user!.id, role: { code: PLATFORM_SUPER_ADMIN } } });
    if (!ok) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Permission denied' });
    return true;
  }
}

// "email" accepts an email address or a username.
const LoginBody = z.object({ email: z.string().trim().min(1).max(320), password: z.string().min(1).max(200) }).strict();
const AcceptBody = z.object({ token: z.string().min(10).max(200), password: z.string().min(12).max(200) }).strict();

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private db: PlatformDb, private mgr: TenantDbManager) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(LoginBody, body);
    const token = await this.auth.login(email, password, req);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, secure: config.secureCookies, sameSite: 'lax', path: '/',
      maxAge: config.sessionAbsoluteHours * 3_600_000,
    });
    return { ok: true, token }; // token for mobile apps using Authorization: Bearer; browsers ignore it and use the cookie
  }

  /** Public: logo + name for the login screen. Unknown or unavailable tenants get the same empty answer. */
  @Get('branding/:slug')
  async branding(@Param('slug') raw: string, @Res({ passthrough: true }) res: Response) {
    const empty = { name: null, logoData: null };
    res.setHeader('Cache-Control', 'public, max-age=300');
    const slug = String(raw).toLowerCase();
    if (!isValidSlug(slug)) return empty;
    const t = await this.db.tenant.findUnique({ where: { slug }, include: { database: true } });
    if (t?.status !== 'ACTIVE' || t.database?.status !== 'READY') return empty;
    const c = await this.mgr.getClient(t.id, t.database).companyProfile.findFirst({ select: { displayName: true, logoData: true } }).catch(() => null);
    return { name: c?.displayName ?? t.name, logoData: c?.logoData ?? null };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    await this.db.userSession.update({ where: { id: req.sessionId! }, data: { revokedAt: new Date() } });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@Req() req: AppRequest) {
    const userId = req.user!.id;
    const [memberships, admin, profile] = await Promise.all([
      this.db.userMembership.findMany({
        where: { userId, status: 'ACTIVE', tenant: { status: { in: ['ACTIVE', 'SUSPENDED'] } } },
        select: { tenant: { select: { slug: true, name: true, status: true } } },
        orderBy: { tenant: { name: 'asc' } },
      }),
      this.db.platformUserRole.findFirst({ where: { userId, role: { code: PLATFORM_SUPER_ADMIN } } }),
      this.db.user.findUnique({ where: { id: userId }, select: { displayName: true, avatarData: true, lastLoginAt: true, createdAt: true, theme: true, preferredLocale: true } }),
    ]);
    return {
      user: { ...req.user, displayName: profile?.displayName ?? null, avatarData: profile?.avatarData ?? null, lastLoginAt: profile?.lastLoginAt, createdAt: profile?.createdAt, theme: profile?.theme ?? null, locale: profile?.preferredLocale ?? null },
      isPlatformAdmin: !!admin, tenants: memberships.map((m) => m.tenant),
    };
  }

  /** Own profile: display name and avatar (small image, resized in the browser). */
  @Patch('me')
  @UseGuards(AuthGuard)
  async updateMe(@Req() req: AppRequest, @Body() body: unknown) {
    const data = parse(z.object({
      displayName: z.string().trim().max(120).nullable().optional(),
      avatarData: z.string().max(200_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Avatar must be a PNG, JPEG or WebP image').nullable().optional(),
    }).strict(), body);
    await this.db.user.update({ where: { id: req.user!.id }, data: { ...data, displayName: data.displayName === '' ? null : data.displayName } });
    await this.db.audit(req, 'PROFILE_UPDATE', 'user', req.user!.id, { displayName: data.displayName, avatar: data.avatarData === undefined ? 'unchanged' : data.avatarData ? 'set' : 'removed' });
    return { ok: true };
  }

  /** Change own password: requires the current one; signs out every other session. */
  @Post('me/password')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async changePassword(@Req() req: AppRequest, @Body() body: unknown) {
    const { currentPassword, newPassword } = parse(z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(12, 'The new password must be at least 12 characters').max(200),
    }).strict(), body);
    const user = await this.db.user.findUniqueOrThrow({ where: { id: req.user!.id } });
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'The current password is incorrect' });
    }
    if (currentPassword === newPassword) throw new BadRequestException({ code: 'SAME_PASSWORD', message: 'Choose a password different from the current one' });
    await this.db.$transaction([
      this.db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(newPassword) } }),
      this.db.userSession.updateMany({ where: { userId: user.id, id: { not: req.sessionId! }, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.db.audit(req, 'PASSWORD_CHANGE', 'user', user.id);
    return { ok: true };
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async accept(@Body() body: unknown) {
    const { token, password } = parse(AcceptBody, body);
    await this.auth.acceptInvitation(token, password);
    return { ok: true };
  }
}
