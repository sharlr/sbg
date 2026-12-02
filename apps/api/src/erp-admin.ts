import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, hashPassword, normalizeEmail } from './auth';
import { config } from './config';
import { randomToken, sha256 } from './crypto';
import { formatNumber, periodKey, validatePattern } from './accounting';
import { audit, bad, conflict, db, has, id, need, nextNumber, notFound, plain, rules, uid } from './erp-core';
import { PERMISSIONS } from './permissions';
import { PlatformDb } from './platform-db';
import { DATE_FORMATS, Field, Resource, ResourceError, resourceByName, RESOURCES, validTimezone, writeSchema } from './resources';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(100).optional(),
}).passthrough();

const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,59}$/, 'Username: 3-60 characters, letters, digits, dot, dash or underscore');
const OptEmail = z.preprocess((v) => (v === '' ? null : v), z.string().trim().email().max(320).nullable());
const OptPassword = z.preprocess((v) => (v === '' ? undefined : v), z.string().min(12, 'The password must be at least 12 characters').max(200).optional());
const UserCreate = z.object({
  username: Username,
  fullName: z.string().trim().min(1).max(120),
  email: OptEmail.optional(),
  designation: z.string().trim().max(120).nullable().optional(),
  language: z.enum(['en', 'fr']).default('en'),
  theme: z.enum(['light', 'dark']).default('light'),
  active: z.boolean().default(true),
  allBranches: z.boolean().default(true),
  branchIds: z.array(z.string().uuid()).max(100).default([]),
  roles: z.array(z.string().max(60)).min(1, 'Select at least one role').max(20),
  password: OptPassword,
}).strict();
const UserUpdate = z.object({
  username: Username.optional(),
  fullName: z.string().trim().min(1).max(120).optional(),
  email: OptEmail.optional(),
  designation: z.string().trim().max(120).nullable().optional(),
  language: z.enum(['en', 'fr']).optional(),
  theme: z.enum(['light', 'dark']).optional(),
  active: z.boolean().optional(),
  allBranches: z.boolean().optional(),
  branchIds: z.array(z.string().uuid()).max(100).optional(),
  roles: z.array(z.string().max(60)).min(1).max(20).optional(),
  password: OptPassword,
}).strict();

const AuditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(100).optional(),
  module: z.string().trim().regex(/^[A-Z0-9_-]{1,60}$/).optional(),
  action: z.string().trim().regex(/^[A-Z0-9-]{1,40}$/).optional(),
  userId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();

/** "PAYMENT-ACCOUNTS_CREATE" → module PAYMENT-ACCOUNTS, verb CREATE. */
export const splitAction = (action: string) => {
  const i = action.lastIndexOf('_');
  return i > 0 ? { module: action.slice(0, i), verb: action.slice(i + 1) } : { module: action, verb: action };
};

/** One readable line from the stored record: its number/name plus the amount, if any. */
export const describe = (action: string, data: unknown): string => {
  if (!data || typeof data !== 'object') return '';
  if (Array.isArray(data)) return data.map(String).join(', ').slice(0, 200);
  const d = data as Record<string, unknown>;
  const label = ['number', 'legalName', 'name', 'title', 'code', 'username', 'email', 'reference'].map((k) => d[k]).find((v) => typeof v === 'string' && v);
  const amount = ['total', 'amount'].map((k) => d[k]).find((v) => v !== undefined && v !== null);
  const parts = [label, amount !== undefined ? `${amount}${typeof d.currency === 'string' ? ` ${d.currency}` : ''}` : undefined]
    .filter(Boolean).map(String);
  if (!parts.length && Array.isArray(d.roles)) parts.push(`roles: ${d.roles.join(', ')}`);
  return parts.join(' · ').slice(0, 200);
};

const canRead = (req: AppRequest, r: Resource) => r.read === null || has(req, ...r.read, ...r.write);
const forbidden = () => new ForbiddenException({ code: 'FORBIDDEN', message: 'Permission denied' });

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class AdminController {
  constructor(private pdb: PlatformDb) {}

  // ───────── Context & UI metadata ─────────

  @Get('context')
  async context(@Req() req: AppRequest) {
    const tdb = db(req);
    const [company, employee, roles] = await Promise.all([
      tdb.companyProfile.findFirst({ omit: { logoData: true, altLogoData: true } }),
      tdb.employee.findFirst({ where: { userId: uid(req), deletedAt: null }, select: { id: true, code: true, firstName: true, lastName: true, gpsIntervalSeconds: true, branch: { select: { name: true, dateFormat: true, timeFormat: true, timezone: true } } } }),
      tdb.userRole.findMany({ where: { userId: uid(req) }, include: { role: { select: { name: true } } } }),
    ]);
    const profile = await this.pdb.user.findUnique({ where: { id: uid(req) }, select: { displayName: true } });
    // Name shown in the top bar: own profile name, else linked employee, else the email's local part.
    const name = profile?.displayName || (employee ? `${employee.firstName} ${employee.lastName}` : (req.user!.username ?? req.user!.email?.split('@')[0] ?? ''));
    return plain({
      tenant: { slug: req.tenant!.slug, name: req.tenant!.name }, company, employee, permissions: [...req.permissions!].sort(),
      user: { name, roles: roles.map((r) => r.role.name) },
      // Date / time display: the user's branch (via their employee record) overrides the company.
      dates: {
        dateFormat: employee?.branch?.dateFormat || company?.dateFormat || 'DD/MM/YYYY',
        timeFormat: employee?.branch?.timeFormat || company?.timeFormat || '24h',
        timezone: employee?.branch?.timezone || company?.timezone || 'UTC',
      },
    });
  }

  /** Without roles.manage you may only grant roles whose permissions you already hold (no privilege escalation). */
  private assertCanGrant(req: AppRequest, roles: { code: string; permissions: { permission: { code: string } }[] }[]) {
    if (has(req, 'roles.manage')) return;
    for (const r of roles) {
      if (r.code === 'TENANT_OWNER' || r.permissions.some((p) => !req.permissions!.has(p.permission.code))) throw forbidden();
    }
  }

  @Get('meta')
  meta(@Req() req: AppRequest) {
    return RESOURCES.filter((r) => canRead(req, r)).map((r) => ({
      name: r.name, title: r.title, display: r.display, canWrite: has(req, ...r.write), numberField: r.number?.field ?? null,
      fields: r.fields.filter((fd) => !fd.restricted || has(req, fd.restricted)),
    }));
  }

  // ───────── Generic master-data CRUD ─────────

  private resource(req: AppRequest, name: string, mode: 'read' | 'write') {
    const r = resourceByName.get(name);
    if (!r) throw notFound();
    if (mode === 'read' ? !canRead(req, r) : !has(req, ...r.write)) throw forbidden();
    return r;
  }

  private strip(req: AppRequest, r: Resource, row: any) {
    for (const fd of r.fields) if (fd.restricted && !has(req, fd.restricted)) delete row[fd.name];
    delete row.deletedAt;
    return row;
  }

  /** Runs the resource's own validation hook; its errors become HTTP 400 with the hook's code. */
  private async runValidate(r: Resource, tx: any, data: Record<string, unknown>, rowId?: string) {
    if (!r.validate) return;
    try {
      await r.validate(tx, data, rowId);
    } catch (e) {
      if (e instanceof ResourceError) throw bad(e.code, e.message);
      throw e;
    }
  }

  private async validateWrite(req: AppRequest, r: Resource, data: Record<string, unknown>) {
    for (const fd of r.fields) {
      if (fd.restricted && data[fd.name] !== undefined && !has(req, fd.restricted)) throw forbidden();
      if (fd.type === 'user' && data[fd.name]) {
        const ok = await db(req).tenantUser.findUnique({ where: { globalUserId: data[fd.name] as string } });
        if (!ok) throw bad('INVALID_USER', 'Selected login account is not a member of this workspace');
      }
    }
  }

  @Get('r/:resource')
  async list(@Req() req: AppRequest, @Param('resource') name: string, @Query() query: Record<string, string>) {
    const r = this.resource(req, name, 'read');
    const { page, limit, q } = parse(ListQuery, query);
    const where: any = { deletedAt: null, ...r.baseWhere };
    for (const fd of r.fields) {
      const v = query[fd.name];
      if (typeof v !== 'string' || !['ref', 'select', 'bool', 'currency', 'user'].includes(fd.type)) continue;
      where[fd.name] = fd.type === 'bool' ? v === 'true' : v;
    }
    if (q) where.AND = [{ OR: r.search.map((s) => ({ [s]: { contains: q, mode: 'insensitive' } })) }];
    const delegate = (db(req) as any)[r.model];
    const [items, total] = await Promise.all([
      delegate.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      delegate.count({ where }),
    ]);
    return plain({ items: items.map((i: any) => this.strip(req, r, i)), page, limit, total });
  }

  @Get('r/:resource/options')
  async options(@Req() req: AppRequest, @Param('resource') name: string) {
    const r = this.resource(req, name, 'read');
    const rows = await (db(req) as any)[r.model].findMany({ where: { deletedAt: null, ...r.baseWhere }, orderBy: { [r.display]: 'asc' }, take: 1000 });
    return rows.map((row: any) => ({ id: row.id, label: r.label ? r.label(row) : String(row[r.display]) }));
  }

  @Get('r/:resource/:id')
  async one(@Req() req: AppRequest, @Param('resource') name: string, @Param('id') rid: string) {
    const r = this.resource(req, name, 'read');
    const row = await (db(req) as any)[r.model].findFirst({ where: { id: id(rid), deletedAt: null, ...r.baseWhere } });
    if (!row) throw notFound();
    return plain(this.strip(req, r, row));
  }

  @Post('r/:resource')
  async create(@Req() req: AppRequest, @Param('resource') name: string, @Body() body: unknown) {
    const r = this.resource(req, name, 'write');
    const data: Record<string, unknown> = parse(writeSchema(r, 'create'), body);
    await this.validateWrite(req, r, data);
    return db(req).$transaction(async (tx) => {
      if (r.number) data[r.number.field] = await nextNumber(tx, r.number.series);
      await this.runValidate(r, tx, data);
      const row = await (tx as any)[r.model].create({ data: { ...data, ...r.createDefaults, createdBy: uid(req), updatedBy: uid(req) } });
      await audit(tx, req, `${r.name.toUpperCase()}_CREATE`, r.name, row.id, undefined, row);
      return plain(this.strip(req, r, row));
    });
  }

  /**
   * Bulk-create rows from a CSV the browser already parsed into objects. Headers match a field's
   * name or its English/French label (what Export produces), and ref/user columns accept the label/email.
   * Each row is created independently so one bad row doesn't stop the rest; the result lists the failures.
   */
  @Post('r/:resource/import')
  @HttpCode(200)
  async importRows(@Req() req: AppRequest, @Param('resource') name: string, @Body() body: unknown) {
    const r = this.resource(req, name, 'write');
    const { rows } = parse(z.object({ rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))).max(5000) }).strict(), body);
    const norm = (s: string) => s.toLowerCase().replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const importable = r.fields.filter((fd) => fd.name !== r.number?.field); // the number is server-assigned
    const headerField = new Map<string, Field>();
    for (const fd of importable) for (const h of [fd.name, fd.label[0], fd.label[1]]) if (h) headerField.set(norm(h), fd);

    // Resolve ref columns (client name, category, …) and user columns (email) to ids once up front.
    const refMap = new Map<string, Map<string, string>>();
    for (const fd of importable.filter((f) => f.type === 'ref' && f.ref)) {
      const rr = resourceByName.get(fd.ref!);
      if (!rr) continue;
      const rrows: any[] = await (db(req) as any)[rr.model].findMany({ where: { deletedAt: null, ...rr.baseWhere }, take: 5000 });
      refMap.set(fd.name, new Map(rrows.map((x) => [norm(String(rr.label ? rr.label(x) : x[rr.display])), x.id])));
    }
    const userMap = importable.some((f) => f.type === 'user')
      ? new Map((await db(req).tenantUser.findMany()).map((u) => [norm(u.email ?? ''), u.globalUserId]))
      : null;

    let created = 0;
    const errors: { row: number; message: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      try {
        const data: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rows[i])) {
          const fd = headerField.get(norm(k));
          if (!fd) continue; // unknown column: ignore
          const val = v == null ? '' : String(v).trim();
          if (val === '') continue;
          if (fd.type === 'ref') { const id = refMap.get(fd.name)?.get(norm(val)); if (!id) throw new Error(`Unknown ${fd.label[0]} "${val}"`); data[fd.name] = id; }
          else if (fd.type === 'user') { const id = userMap?.get(norm(val)); if (!id) throw new Error(`Unknown user "${val}"`); data[fd.name] = id; }
          else if (fd.type === 'bool') data[fd.name] = ['1', 'true', 'yes', 'oui', 'x', 'active', 'actif'].includes(val.toLowerCase());
          else data[fd.name] = val;
        }
        const res = writeSchema(r, 'create').safeParse(data);
        if (!res.success) throw new Error(res.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; '));
        const clean = res.data as Record<string, unknown>;
        await this.validateWrite(req, r, clean);
        await db(req).$transaction(async (tx) => {
          if (r.number) clean[r.number.field] = await nextNumber(tx, r.number.series);
          await this.runValidate(r, tx, clean);
          const row = await (tx as any)[r.model].create({ data: { ...clean, ...r.createDefaults, createdBy: uid(req), updatedBy: uid(req) } });
          await audit(tx, req, `${r.name.toUpperCase()}_IMPORT`, r.name, row.id, undefined, row);
        });
        created++;
      } catch (e: any) {
        errors.push({ row: i + 2, message: String(e?.message ?? 'Invalid row').slice(0, 300) }); // +2: header is row 1
      }
    }
    return { created, failed: errors.length, errors: errors.slice(0, 100) };
  }

  @Patch('r/:resource/:id')
  async update(@Req() req: AppRequest, @Param('resource') name: string, @Param('id') rid: string, @Body() body: unknown) {
    const r = this.resource(req, name, 'write');
    const data: Record<string, unknown> = parse(writeSchema(r, 'update'), body);
    await this.validateWrite(req, r, data);
    return db(req).$transaction(async (tx) => {
      const delegate = (tx as any)[r.model];
      const before = await delegate.findFirst({ where: { id: id(rid), deletedAt: null, ...r.baseWhere } });
      if (!before) throw notFound();
      await this.runValidate(r, tx, data, before.id);
      const row = await delegate.update({ where: { id: before.id }, data: { ...data, updatedBy: uid(req) } });
      await audit(tx, req, `${r.name.toUpperCase()}_UPDATE`, r.name, row.id, before, row);
      return plain(this.strip(req, r, row));
    });
  }

  @Delete('r/:resource/:id')
  async remove(@Req() req: AppRequest, @Param('resource') name: string, @Param('id') rid: string) {
    const r = this.resource(req, name, 'write');
    return db(req).$transaction(async (tx) => {
      const delegate = (tx as any)[r.model];
      const before = await delegate.findFirst({ where: { id: id(rid), deletedAt: null, ...r.baseWhere } });
      if (!before) throw notFound();
      if (r.model === 'assetCategory' && (await tx.clientAsset.count({ where: { categoryId: before.id, deletedAt: null } })) > 0) {
        throw conflict('IN_USE', 'Equipment still uses this category: move it first, or untick Active to hide it');
      }
      if (r.model === 'account' && (await tx.account.count({ where: { parentId: before.id, deletedAt: null } })) > 0) {
        throw conflict('HAS_CHILDREN', 'Move or remove the child accounts first');
      }
      await delegate.update({ where: { id: before.id }, data: { deletedAt: new Date(), updatedBy: uid(req) } });
      await audit(tx, req, `${r.name.toUpperCase()}_DELETE`, r.name, before.id, before);
      return { ok: true };
    });
  }

  // ───────── Company settings ─────────

  @Patch('settings/company')
  async updateCompany(@Req() req: AppRequest, @Body() body: unknown) {
    const data = parse(z.object({
      legalName: z.string().trim().min(1).max(300).optional(),
      displayName: z.string().trim().min(1).max(300).optional(),
      address: z.string().trim().max(500).nullable().optional(),
      phone: z.string().trim().max(40).nullable().optional(),
      email: z.string().trim().email().max(320).nullable().optional(),
      taxId: z.string().trim().max(60).nullable().optional(),
      website: z.string().trim().max(200).nullable().optional(),
      // Small logo as a data URL (resized in the browser) — never an external URL.
      logoData: z.string().max(400_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Logo must be a PNG, JPEG or WebP image').nullable().optional(),
      invoiceNotes: z.string().max(2000).nullable().optional(),
      quoteNotes: z.string().max(2000).nullable().optional(),
      altCompanyName: z.string().trim().max(300).nullable().optional(),
      altAddress: z.string().trim().max(1000).nullable().optional(),
      altPhone: z.string().trim().max(40).nullable().optional(),
      altEmail: z.preprocess((v) => (v === '' ? null : v), z.string().trim().email().max(320).nullable()).optional(),
      altWebsite: z.string().trim().max(200).nullable().optional(),
      altLogoData: z.string().max(400_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Logo must be a PNG, JPEG or WebP image').nullable().optional(),
      defaultLocale: z.enum(['fr', 'en']).optional(),
      timezone: z.string().max(64).refine(validTimezone, 'Unknown timezone').optional(),
      dateFormat: z.enum(DATE_FORMATS as [string, ...string[]]).optional(),
      timeFormat: z.enum(['24h', '12h']).optional(),
      baseCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
      lockDate: z.coerce.date().nullable().optional(),
    }).strict(), body);
    need(req, 'settings.manage');
    if (data.lockDate !== undefined) need(req, 'accounting.write');
    return db(req).$transaction(async (tx) => {
      const before = await tx.companyProfile.findFirstOrThrow();
      if (data.baseCurrency && data.baseCurrency !== before.baseCurrency && (await tx.journalEntry.count()) > 0) {
        throw conflict('BASE_CURRENCY_LOCKED', 'Base currency cannot change after transactions have been posted');
      }
      const row = await tx.companyProfile.update({ where: { id: before.id }, data });
      const noLogo = ({ logoData, altLogoData, ...rest }: typeof row) => ({ ...rest, logo: logoData ? 'set' : null, altLogo: altLogoData ? 'set' : null }); // keep audit rows small
      await audit(tx, req, 'COMPANY_UPDATE', 'company_profile', row.id, noLogo(before), noLogo(row));
      return plain(row);
    });
  }

  @Get('settings/company')
  async company(@Req() req: AppRequest) {
    need(req, 'settings.manage');
    return plain(await db(req).companyProfile.findFirst());
  }

  @Get('settings/numbering')
  async numbering(@Req() req: AppRequest) {
    need(req, 'settings.manage');
    const rows = await db(req).numberingSeries.findMany({ orderBy: { code: 'asc' } });
    const now = new Date();
    // The preview shows what the next document will get (a pending period reset restarts at 1).
    return rows.map((r) => {
      const resets = r.resetPeriod !== 'NEVER' && r.currentPeriod !== periodKey(r.resetPeriod, now);
      return { ...r, preview: formatNumber(r.pattern, resets ? 1 : r.nextNumber, now) };
    });
  }

  @Patch('settings/numbering/:code')
  async updateSeries(@Req() req: AppRequest, @Param('code') code: string, @Body() body: unknown) {
    need(req, 'settings.manage');
    const input = parse(z.object({
      pattern: z.string().trim().min(1).max(60).optional(),
      resetPeriod: z.enum(['NEVER', 'YEARLY', 'MONTHLY']).optional(),
      nextNumber: z.number().int().min(1).max(999_999_999).optional(),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      await tx.$queryRaw`SELECT code FROM numbering_series WHERE code = ${code} FOR UPDATE`;
      const current = await tx.numberingSeries.findUnique({ where: { code } });
      if (!current) throw notFound();
      const pattern = input.pattern ?? current.pattern;
      const resetPeriod = input.resetPeriod ?? current.resetPeriod;
      await rules(async () => validatePattern(pattern, resetPeriod));
      // Numbers may only move forward within the same format, so an issued number is never reused.
      const sameFormat = pattern === current.pattern && resetPeriod === current.resetPeriod;
      if (input.nextNumber !== undefined && sameFormat && input.nextNumber < current.nextNumber) {
        throw bad('NUMBER_BACKWARDS', `Next number cannot be lower than ${current.nextNumber} with the same format`);
      }
      const data: Record<string, unknown> = { pattern, resetPeriod, nextNumber: input.nextNumber ?? current.nextNumber };
      // Switching the reset rule starts tracking from the current period (no surprise reset on the next document).
      if (resetPeriod !== current.resetPeriod) data.currentPeriod = periodKey(resetPeriod, new Date());
      const row = await tx.numberingSeries.update({ where: { code }, data });
      if (row.resetPeriod !== 'NEVER' && row.currentPeriod) {
        await tx.$executeRaw`
          INSERT INTO numbering_counters (code, period, next_number) VALUES (${code}, ${row.currentPeriod}, ${row.nextNumber})
          ON CONFLICT (code, period) DO UPDATE SET next_number = EXCLUDED.next_number`;
      }
      await audit(tx, req, 'NUMBERING_UPDATE', 'numbering_series', undefined, current, row);
      return { ...row, preview: formatNumber(row.pattern, row.nextNumber, new Date()) };
    });
  }

  // ───────── Users, invitations & roles ─────────

  @Get('users')
  async users(@Req() req: AppRequest) {
    need(req, 'users.manage', 'roles.manage');
    const [tenantUsers, roles, memberships] = await Promise.all([
      db(req).tenantUser.findMany(),
      db(req).userRole.findMany({ include: { role: { select: { code: true, name: true } } } }),
      this.pdb.userMembership.findMany({ where: { tenantId: req.tenant!.id }, select: { userId: true, status: true } }),
    ]);
    const people = await this.pdb.user.findMany({
      where: { id: { in: tenantUsers.map((u) => u.globalUserId) } },
      select: { id: true, email: true, username: true, displayName: true, status: true, lastLoginAt: true, preferredLocale: true, theme: true, avatarData: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    const status = new Map(memberships.map((m) => [m.userId, m.status]));
    return plain(tenantUsers.map((u) => {
      const p = byId.get(u.globalUserId);
      return {
        userId: u.globalUserId, username: p?.username ?? null, fullName: p?.displayName ?? null, email: p?.email ?? u.email,
        designation: u.designation, allBranches: u.allBranches, branchIds: u.branchIds, account: p?.status, avatar: p?.avatarData ?? null,
        language: p?.preferredLocale ?? null, theme: p?.theme ?? null, lastLoginAt: p?.lastLoginAt ?? null,
        membership: status.get(u.globalUserId) ?? 'NONE',
        roles: roles.filter((r) => r.userId === u.globalUserId).map((r) => r.role.code),
      };
    }).sort((a, b) => (a.fullName ?? a.username ?? a.email ?? '').localeCompare(b.fullName ?? b.username ?? b.email ?? '')));
  }

  @Get('users/options')
  async userOptions(@Req() req: AppRequest) {
    need(req, 'users.manage', 'employees.write', 'audit.read');
    const rows = await db(req).tenantUser.findMany();
    const people = await this.pdb.user.findMany({ where: { id: { in: rows.map((u) => u.globalUserId) } }, select: { id: true, email: true, username: true, displayName: true } });
    return people.map((p) => ({ id: p.id, label: p.displayName || p.username || p.email || p.id })).sort((a, b) => a.label.localeCompare(b.label));
  }

  /** True when the person belongs to this company only (so its admins may manage the global identity). */
  private async ownedHere(req: AppRequest, userId: string) {
    const [others, platform] = await Promise.all([
      this.pdb.userMembership.count({ where: { userId, tenantId: { not: req.tenant!.id }, status: { not: 'REVOKED' } } }),
      this.pdb.platformUserRole.count({ where: { userId } }),
    ]);
    return others === 0 && platform === 0;
  }

  private async loadRoles(req: AppRequest, codes: string[]) {
    const roleRows = await db(req).role.findMany({ where: { code: { in: codes } }, include: { permissions: { include: { permission: true } } } });
    if (roleRows.length !== new Set(codes).size) throw bad('INVALID_ROLE', 'Unknown role');
    this.assertCanGrant(req, roleRows);
    return roleRows;
  }

  private async checkBranches(req: AppRequest, allBranches: boolean, branchIds: string[]) {
    if (allBranches) return [];
    if (!branchIds.length) throw bad('BRANCH_REQUIRED', 'Select at least one branch or tick "Access to all branches"');
    const n = await db(req).branch.count({ where: { id: { in: branchIds }, deletedAt: null } });
    if (n !== new Set(branchIds).size) throw bad('INVALID_BRANCH', 'Unknown branch');
    return [...new Set(branchIds)];
  }

  /** Create a user (username and/or email sign-in). With a password the account is active at once; otherwise an invitation link is returned. */
  @Post('users')
  async createUser(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'users.manage');
    const input = parse(UserCreate, body);
    if (!input.password && !input.email) throw bad('PASSWORD_OR_EMAIL', 'Set a password, or give an email address to send an invitation');
    const roleRows = await this.loadRoles(req, input.roles);
    const branchIds = await this.checkBranches(req, input.allBranches, input.branchIds);
    const tenantId = req.tenant!.id;
    const emailNormalized = input.email ? normalizeEmail(input.email) : null;
    const byUsername = await this.pdb.user.findUnique({ where: { username: input.username } });
    const byEmail = emailNormalized ? await this.pdb.user.findUnique({ where: { emailNormalized } }) : null;
    if (byUsername && byEmail && byUsername.id !== byEmail.id) throw conflict('IDENTITY_CONFLICT', 'This username and this email belong to two different accounts');
    if (byUsername && !byEmail && emailNormalized && byUsername.emailNormalized !== emailNormalized) throw conflict('USERNAME_TAKEN', 'This username is already taken');
    let user = byUsername ?? byEmail;
    if (user) {
      // An existing account (e.g. used in another company) keeps its own password and identity.
      const m = await this.pdb.userMembership.findUnique({ where: { userId_tenantId: { userId: user.id, tenantId } } });
      if (m && m.status !== 'REVOKED') throw conflict('ALREADY_MEMBER', 'This user is already a member of this company');
      if (!user.username) user = await this.pdb.user.update({ where: { id: user.id }, data: { username: input.username } });
    } else {
      user = await this.pdb.user.create({
        data: {
          username: input.username, email: input.email ?? null, emailNormalized, displayName: input.fullName, preferredLocale: input.language,
          theme: input.theme, passwordHash: await hashPassword(input.password ?? randomToken()), status: input.password ? 'ACTIVE' : 'INVITED',
        },
      });
    }
    const status = user.status === 'ACTIVE' ? (input.active ? 'ACTIVE' : 'REVOKED') : 'PENDING';
    await this.pdb.userMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      update: { status, ...(status === 'ACTIVE' && { joinedAt: new Date() }) },
      create: { userId: user.id, tenantId, status, invitedBy: uid(req), joinedAt: status === 'ACTIVE' ? new Date() : null },
    });
    const tdb = db(req);
    const local = { email: user.email, displayName: input.fullName, designation: input.designation ?? null, allBranches: input.allBranches, branchIds };
    await tdb.tenantUser.upsert({ where: { globalUserId: user.id }, update: local, create: { globalUserId: user.id, ...local } });
    await tdb.userRole.deleteMany({ where: { userId: user.id } });
    await tdb.userRole.createMany({ data: roleRows.map((r) => ({ userId: user!.id, roleId: r.id })) });
    let invitationUrl: string | undefined;
    if (user.status === 'INVITED' && user.email) {
      const token = randomToken();
      await this.pdb.tenantInvitation.create({
        data: { tenantId, email: user.email, tokenHash: sha256(token), invitedBy: uid(req), expiresAt: new Date(Date.now() + 7 * 86_400_000) },
      });
      invitationUrl = `${config.publicUrl}/invite#${token}`;
    }
    await audit(tdb, req, 'USER_CREATE', 'tenant_user', user.id, undefined, { username: input.username, name: input.fullName, roles: input.roles });
    return { userId: user.id, invitationUrl };
  }

  /** Edit a user: company-level details always; name / username / email / password only for people who belong to this company alone. */
  @Put('users/:userId')
  async updateUser(@Req() req: AppRequest, @Param('userId') userId: string, @Body() body: unknown) {
    need(req, 'users.manage');
    const input = parse(UserUpdate, body);
    const target = id(userId);
    const tdb = db(req);
    const local = await tdb.tenantUser.findUnique({ where: { globalUserId: target } });
    if (!local) throw notFound();
    const person = await this.pdb.user.findUniqueOrThrow({ where: { id: target } });
    const identity: Record<string, unknown> = {};
    if (input.username !== undefined && input.username !== person.username) identity.username = input.username;
    if (input.fullName !== undefined && input.fullName !== person.displayName) identity.displayName = input.fullName;
    if (input.email !== undefined && (input.email ? normalizeEmail(input.email) : null) !== person.emailNormalized) {
      identity.email = input.email; identity.emailNormalized = input.email ? normalizeEmail(input.email) : null;
    }
    if (input.password) identity.passwordHash = await hashPassword(input.password);
    if (Object.keys(identity).length && !(await this.ownedHere(req, target))) {
      throw conflict('SHARED_ACCOUNT', 'This person also uses other companies: they change their name, email or password from their own profile');
    }
    if (identity.emailNormalized === null && !(identity.username ?? person.username)) throw bad('IDENTIFIER_REQUIRED', 'Keep a username or an email address');
    if (input.password) Object.assign(identity, { status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null });
    if (input.active === false && target === uid(req)) throw conflict('SELF_LOCKOUT', 'You cannot deactivate your own access');
    const branchIds = input.allBranches !== undefined || input.branchIds !== undefined
      ? await this.checkBranches(req, input.allBranches ?? local.allBranches, input.branchIds ?? local.branchIds) : undefined;
    if (input.roles) await this.applyRoles(req, target, input.roles);
    await this.pdb.user.update({ where: { id: target }, data: { ...identity, ...(input.language && { preferredLocale: input.language }), ...(input.theme && { theme: input.theme }) } });
    if (input.password) await this.pdb.userSession.updateMany({ where: { userId: target, revokedAt: null }, data: { revokedAt: new Date() } });
    if (input.active !== undefined) {
      const m = await this.pdb.userMembership.findUnique({ where: { userId_tenantId: { userId: target, tenantId: req.tenant!.id } } });
      if (m && !(m.status === 'PENDING' && input.active)) {
        await this.pdb.userMembership.update({ where: { id: m.id }, data: { status: input.active ? 'ACTIVE' : 'REVOKED' } });
      }
    }
    await tdb.tenantUser.update({
      where: { globalUserId: target },
      data: {
        ...(input.fullName !== undefined && { displayName: input.fullName }), ...(input.designation !== undefined && { designation: input.designation }),
        ...(identity.email !== undefined && { email: identity.email as string | null }),
        ...(branchIds !== undefined && { allBranches: input.allBranches ?? local.allBranches, branchIds }),
      },
    });
    await audit(tdb, req, 'USER_UPDATE', 'tenant_user', target, undefined, { ...input, password: input.password ? 'reset' : undefined });
    return { ok: true };
  }

  @Post('users/invite')
  async invite(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'users.manage');
    const { email, roles } = parse(z.object({ email: z.string().trim().email().max(320), roles: z.array(z.string()).min(1).max(20) }).strict(), body);
    const tdb = db(req);
    const roleRows = await tdb.role.findMany({ where: { code: { in: roles } }, include: { permissions: { include: { permission: true } } } });
    if (roleRows.length !== roles.length) throw bad('INVALID_ROLE', 'Unknown role');
    this.assertCanGrant(req, roleRows);
    const tenantId = req.tenant!.id;
    const emailNormalized = normalizeEmail(email);
    const user = await this.pdb.user.upsert({
      where: { emailNormalized }, update: {},
      create: { email, emailNormalized, passwordHash: await hashPassword(randomToken()), status: 'INVITED' },
    });
    const existing = await this.pdb.userMembership.findUnique({ where: { userId_tenantId: { userId: user.id, tenantId } } });
    if (existing?.status === 'ACTIVE') throw conflict('ALREADY_MEMBER', 'This user is already a member');
    await this.pdb.userMembership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId } },
      update: { status: 'PENDING' }, create: { userId: user.id, tenantId, status: 'PENDING', invitedBy: uid(req) },
    });
    await tdb.tenantUser.upsert({ where: { globalUserId: user.id }, update: {}, create: { globalUserId: user.id, email: user.email } });
    await tdb.userRole.createMany({ data: roleRows.map((r) => ({ userId: user.id, roleId: r.id })), skipDuplicates: true });
    // shortcut: no SMTP yet — the one-time link is returned to the inviter; send by email once SMTP is configured.
    const token = randomToken();
    await this.pdb.tenantInvitation.create({
      data: { tenantId, email: user.email ?? email, tokenHash: sha256(token), invitedBy: uid(req), expiresAt: new Date(Date.now() + 7 * 86_400_000) },
    });
    await audit(tdb, req, 'USER_INVITE', 'tenant_user', undefined, undefined, { email: user.email, roles });
    return { userId: user.id, invitationUrl: `${config.publicUrl}/invite#${token}` };
  }

  @Put('users/:userId/roles')
  async setRoles(@Req() req: AppRequest, @Param('userId') userId: string, @Body() body: unknown) {
    need(req, 'roles.manage', 'users.manage');
    const { roles } = parse(z.object({ roles: z.array(z.string()).max(20) }).strict(), body);
    await this.applyRoles(req, id(userId), roles);
    return { userId: id(userId), roles };
  }

  private async applyRoles(req: AppRequest, target: string, roles: string[]) {
    need(req, 'roles.manage', 'users.manage');
    const tdb = db(req);
    if (!(await tdb.tenantUser.findUnique({ where: { globalUserId: target } }))) throw notFound();
    const roleRows = await tdb.role.findMany({ where: { code: { in: roles } }, include: { permissions: { include: { permission: true } } } });
    if (roleRows.length !== roles.length) throw bad('INVALID_ROLE', 'Unknown role');
    const current = await tdb.userRole.findMany({ where: { userId: target }, include: { role: true } });
    const touchesOwner = roles.includes('TENANT_OWNER') !== current.some((c) => c.role.code === 'TENANT_OWNER');
    if (touchesOwner && !has(req, 'roles.manage')) throw forbidden();
    this.assertCanGrant(req, roleRows);
    if (target === uid(req) && !roles.includes('TENANT_OWNER') && current.some((c) => c.role.code === 'TENANT_OWNER')) {
      throw conflict('SELF_LOCKOUT', 'You cannot remove your own owner role');
    }
    await tdb.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: target } });
      await tx.userRole.createMany({ data: roleRows.map((r) => ({ userId: target, roleId: r.id })) });
      await audit(tx, req, 'USER_ROLES_SET', 'tenant_user', target, current.map((c) => c.role.code), roles);
    });
  }

  @Post('users/:userId/revoke')
  @HttpCode(200)
  async revoke(@Req() req: AppRequest, @Param('userId') userId: string) {
    need(req, 'users.manage');
    const target = id(userId);
    if (target === uid(req)) throw conflict('SELF_LOCKOUT', 'You cannot revoke your own access');
    const { count } = await this.pdb.userMembership.updateMany({ where: { userId: target, tenantId: req.tenant!.id }, data: { status: 'REVOKED' } });
    if (!count) throw notFound();
    await audit(db(req), req, 'USER_REVOKE', 'tenant_user', target);
    return { ok: true };
  }

  // ───────── Chart of accounts tree ─────────

  /** Every account with its own balance (debit − credit, base currency); the client rolls balances up the tree. */
  @Get('accounts/tree')
  async accountTree(@Req() req: AppRequest) {
    need(req, 'accounting.read', 'accounting.write', 'banking.read');
    const rows = await db(req).$queryRaw<any[]>`
      SELECT a.id, a.code, a.name, a.account_type AS type, a.parent_id AS "parentId", a.is_group AS "isGroup",
        a.is_bank AS "isBank", a.is_cash AS "isCash", a.system_key AS "systemKey", a.currency_code AS "currencyCode", a.is_active AS "isActive",
        coalesce((SELECT sum(l.debit - l.credit) FROM journal_entry_lines l WHERE l.account_id = a.id), 0) AS balance
      FROM chart_of_accounts a WHERE a.deleted_at IS NULL ORDER BY a.code`;
    const company = await db(req).companyProfile.findFirst({ select: { legalName: true, baseCurrency: true } });
    return plain({ company, accounts: rows });
  }

  // ───────── Connected users ─────────

  @Get('sessions')
  async sessions(@Req() req: AppRequest) {
    need(req, 'users.manage');
    const members = await this.pdb.userMembership.findMany({ where: { tenantId: req.tenant!.id, status: 'ACTIVE' }, select: { userId: true } });
    const idleSince = new Date(Date.now() - config.sessionIdleMinutes * 60_000);
    const rows = await this.pdb.userSession.findMany({
      where: { userId: { in: members.map((m) => m.userId) }, revokedAt: null, expiresAt: { gt: new Date() }, lastSeenAt: { gt: idleSince } },
      include: { user: { select: { id: true, displayName: true, username: true, email: true, avatarData: true } } },
      orderBy: { lastSeenAt: 'desc' },
    });
    return plain(rows.map((s) => ({
      id: s.id, current: s.id === req.sessionId, user: s.user, ip: s.ip, userAgent: s.userAgent, connectedAt: s.createdAt, lastSeenAt: s.lastSeenAt,
      client: /okhttp|nexussbg|sbg-employee/i.test(s.userAgent ?? '') ? 'mobile' : 'web', // the employee app signs in through OkHttp
      module: s.lastTenant === req.tenant!.slug ? s.lastModule : s.lastTenant ? 'OTHER_COMPANY' : null,
    })));
  }

  @Post('sessions/:id/revoke')
  @HttpCode(200)
  async revokeSession(@Req() req: AppRequest, @Param('id') sid: string) {
    need(req, 'users.manage');
    const s = await this.pdb.userSession.findUnique({ where: { id: id(sid) } });
    if (!s) throw notFound();
    if (s.id === req.sessionId) throw conflict('OWN_SESSION', 'Use "Log out" to end your own session');
    const member = await this.pdb.userMembership.findUnique({ where: { userId_tenantId: { userId: s.userId, tenantId: req.tenant!.id } } });
    if (!member) throw notFound(); // only sessions of this company's people
    await this.pdb.userSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    await audit(db(req), req, 'SESSION_REVOKE', 'user_session', s.userId);
    return { ok: true };
  }

  @Get('roles')
  async roles(@Req() req: AppRequest) {
    need(req, 'roles.manage', 'users.manage');
    const rows = await db(req).role.findMany({ include: { permissions: { include: { permission: true } } }, orderBy: { name: 'asc' } });
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, isSystemRole: r.isSystemRole, permissions: r.permissions.map((p) => p.permission.code).sort() }));
  }

  @Get('permissions')
  permissions(@Req() req: AppRequest) {
    need(req, 'roles.manage');
    return PERMISSIONS;
  }

  @Post('roles')
  async createRole(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'roles.manage');
    const data = parse(z.object({
      code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{1,59}$/), name: z.string().trim().min(1).max(120),
      permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const role = await tx.role.create({ data: { code: data.code, name: data.name } });
      await this.setRolePermissions(tx, role.id, data.permissions);
      await audit(tx, req, 'ROLE_CREATE', 'role', role.id, undefined, data);
      return { id: role.id };
    });
  }

  @Put('roles/:id')
  async updateRole(@Req() req: AppRequest, @Param('id') rid: string, @Body() body: unknown) {
    need(req, 'roles.manage');
    const data = parse(z.object({ name: z.string().trim().min(1).max(120).optional(), permissions: z.array(z.enum(PERMISSIONS)) }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const role = await tx.role.findUnique({ where: { id: id(rid) }, include: { permissions: { include: { permission: true } } } });
      if (!role) throw notFound();
      if (role.code === 'TENANT_OWNER') throw conflict('OWNER_ROLE_FIXED', 'The owner role always has every permission');
      if (data.name) await tx.role.update({ where: { id: role.id }, data: { name: data.name } });
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await this.setRolePermissions(tx, role.id, data.permissions);
      await audit(tx, req, 'ROLE_UPDATE', 'role', role.id, role.permissions.map((p) => p.permission.code), data);
      return { id: role.id };
    });
  }

  private async setRolePermissions(tx: any, roleId: string, codes: string[]) {
    const perms = await tx.permission.findMany({ where: { code: { in: codes } } });
    await tx.rolePermission.createMany({ data: perms.map((p: any) => ({ roleId, permissionId: p.id })), skipDuplicates: true });
  }

  // ───────── Audit ─────────

  @Get('audit')
  async auditLog(@Req() req: AppRequest, @Query() query: unknown) {
    need(req, 'audit.read');
    const f = parse(AuditQuery, query);
    const and: object[] = [];
    if (f.module) and.push({ action: { startsWith: `${f.module}_` } });
    if (f.action) and.push({ action: { endsWith: `_${f.action}` } });
    if (f.userId) and.push({ actorGlobalUserId: f.userId });
    if (f.from) and.push({ createdAt: { gte: new Date(`${f.from}T00:00:00Z`) } });
    if (f.to) and.push({ createdAt: { lt: new Date(new Date(`${f.to}T00:00:00Z`).getTime() + 86_400_000) } });
    if (f.q) and.push({ OR: [{ action: { contains: f.q, mode: 'insensitive' } }, { entityType: { contains: f.q, mode: 'insensitive' } }] });
    const where = and.length ? { AND: and } : {};
    const [rows, total] = await Promise.all([
      db(req).auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (f.page - 1) * f.limit, take: f.limit }),
      db(req).auditLog.count({ where }),
    ]);
    const actorIds = [...new Set(rows.map((r) => r.actorGlobalUserId).filter((x): x is string => !!x))];
    const people = await this.pdb.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true, username: true, email: true } });
    const who = new Map(people.map((p) => [p.id, p]));
    const items = rows.map((r) => {
      const { module, verb } = splitAction(r.action);
      const p = r.actorGlobalUserId ? who.get(r.actorGlobalUserId) : undefined;
      return {
        id: r.id, createdAt: r.createdAt, action: r.action, module, verb, entityType: r.entityType, entityId: r.entityId, ip: r.ipAddress,
        user: p ? { id: p.id, name: p.displayName || p.username || p.email, username: p.username ?? p.email } : null,
        description: describe(r.action, r.afterData ?? r.beforeData), beforeData: r.beforeData, afterData: r.afterData,
      };
    });
    return plain({ items, page: f.page, limit: f.limit, total });
  }

  /** Values for the audit filters (modules and actions actually present). */
  @Get('audit/facets')
  async auditFacets(@Req() req: AppRequest) {
    need(req, 'audit.read');
    const rows = await db(req).$queryRaw<{ action: string }[]>`SELECT DISTINCT action FROM audit_logs`;
    const modules = new Set<string>(); const verbs = new Set<string>();
    for (const r of rows) { const s = splitAction(r.action); modules.add(s.module); verbs.add(s.verb); }
    return { modules: [...modules].sort(), actions: [...verbs].sort() };
  }
}
