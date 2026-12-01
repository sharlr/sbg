import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from './auth';
import { config } from './config';
import { decrypt, encrypt } from './crypto';
import { audit, bad, db, has, id, need, notFound, plain, uid } from './erp-core';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const opt = (max: number) => z.string().trim().max(max).nullable().optional();
const CredFields = {
  assetId: z.string().uuid().nullable().optional(),
  label: z.string().trim().min(1).max(200),
  host: opt(500), username: opt(300), notes: opt(5000),
  password: z.string().max(2000).nullable().optional(), // omitted = keep, null/'' = clear
};
const CredCreate = z.object({ clientId: z.string().uuid(), ...CredFields }).strict();
const CredPatch = z.object(CredFields).partial().strict();

/** What the API returns for a credential: never the secret itself. */
const safe = ({ secretEnc, ...c }: any) => ({ ...c, hasPassword: !!secretEnc });

/** Client IT records (inventory, change log, credentials) and the shared knowledge library. */
@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class ClientItController {
  /** Everything IT for one client, for the client page. Credentials are listed only with credentials.read. */
  @Get('clients/:id/it')
  async clientIt(@Req() req: AppRequest, @Param('id') cid: string) {
    need(req, 'clientit.read', 'credentials.read');
    const clientId = id(cid);
    const tdb = db(req);
    const it = has(req, 'clientit.read');
    const [assets, changes, creds] = await Promise.all([
      it ? tdb.clientAsset.findMany({ where: { clientId, deletedAt: null }, include: { category: { select: { name: true } } }, orderBy: [{ status: 'asc' }, { category: { name: 'asc' } }, { name: 'asc' }] }) : [],
      it ? tdb.clientChange.findMany({ where: { clientId, deletedAt: null }, orderBy: [{ changeDate: 'desc' }, { createdAt: 'desc' }], take: 300 }) : [],
      has(req, 'credentials.read') ? tdb.clientCredential.findMany({ where: { clientId, deletedAt: null }, orderBy: { label: 'asc' } }) : null,
    ]);
    const empIds = changes.map((c) => c.performedById).filter((x): x is string => !!x);
    const itemIds = changes.map((c) => c.itemId).filter((x): x is string => !!x);
    const [emps, items] = await Promise.all([
      tdb.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, firstName: true, lastName: true } }),
      tdb.item.findMany({ where: { id: { in: itemIds } }, select: { id: true, code: true, name: true } }),
    ]);
    const en = new Map(emps.map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
    const inm = new Map(items.map((i) => [i.id, `${i.code} · ${i.name}`]));
    const an = new Map(assets.map((a) => [a.id, a.name]));
    return plain({
      assets,
      changes: changes.map((c) => ({ ...c, performedBy: c.performedById ? en.get(c.performedById) ?? null : null, item: c.itemId ? inm.get(c.itemId) ?? null : null, asset: c.assetId ? an.get(c.assetId) ?? null : null })),
      credentials: creds?.map((c) => ({ ...safe(c), asset: c.assetId ? an.get(c.assetId) ?? null : null })) ?? null,
    });
  }

  private async checkAsset(req: AppRequest, clientId: string, assetId: string | null | undefined) {
    if (assetId && !(await db(req).clientAsset.count({ where: { id: assetId, clientId, deletedAt: null } }))) throw bad('INVALID_ASSET', 'The equipment belongs to another client');
  }

  @Post('client-credentials')
  async createCred(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'credentials.write');
    const { password, ...d } = parse(CredCreate, body);
    if (!(await db(req).client.count({ where: { id: d.clientId, deletedAt: null } }))) throw bad('INVALID_CLIENT', 'Unknown client');
    await this.checkAsset(req, d.clientId, d.assetId);
    const row = await db(req).clientCredential.create({ data: { ...d, secretEnc: password ? encrypt(password, config.encryptionKey) : null, createdBy: uid(req), updatedBy: uid(req) } });
    await audit(db(req), req, 'CREDENTIAL_CREATE', 'client_credential', row.id, undefined, { label: row.label, clientId: row.clientId });
    return plain(safe(row));
  }

  @Patch('client-credentials/:id')
  async updateCred(@Req() req: AppRequest, @Param('id') rid: string, @Body() body: unknown) {
    need(req, 'credentials.write');
    const before = await db(req).clientCredential.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!before) throw notFound();
    const { password, ...d } = parse(CredPatch, body);
    await this.checkAsset(req, before.clientId, d.assetId);
    const data: any = { ...d, updatedBy: uid(req) };
    if (password !== undefined) data.secretEnc = password ? encrypt(password, config.encryptionKey) : null;
    const row = await db(req).clientCredential.update({ where: { id: before.id }, data });
    await audit(db(req), req, 'CREDENTIAL_UPDATE', 'client_credential', row.id, { label: before.label }, { label: row.label, passwordChanged: password !== undefined });
    return plain(safe(row));
  }

  @Delete('client-credentials/:id')
  async deleteCred(@Req() req: AppRequest, @Param('id') rid: string) {
    need(req, 'credentials.write');
    const before = await db(req).clientCredential.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!before) throw notFound();
    await db(req).clientCredential.update({ where: { id: before.id }, data: { deletedAt: new Date(), updatedBy: uid(req) } });
    await audit(db(req), req, 'CREDENTIAL_DELETE', 'client_credential', before.id, { label: before.label }, undefined);
    return { ok: true };
  }

  /** Credentials across clients (never the passwords). Filters: clientId, q (label, host, username, notes, equipment). */
  @Get('client-credentials')
  async credentials(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'credentials.read');
    const tdb = db(req);
    const where: any = { deletedAt: null };
    if (q.clientId) where.clientId = id(q.clientId);
    const s = String(q.q ?? '').trim().slice(0, 200);
    const rows = await tdb.clientCredential.findMany({ where, orderBy: [{ label: 'asc' }], take: 5000 });
    const [clients, assets] = await Promise.all([
      tdb.client.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.clientId))] } }, select: { id: true, legalName: true, clientCode: true } }),
      tdb.clientAsset.findMany({ where: { id: { in: rows.map((r) => r.assetId).filter((x): x is string => !!x) } }, select: { id: true, name: true, ipAddress: true } }),
    ]);
    const cm = new Map(clients.map((c) => [c.id, c]));
    const am = new Map(assets.map((a) => [a.id, a]));
    const items = rows.map((r) => ({ ...safe(r), client: cm.get(r.clientId), asset: r.assetId ? am.get(r.assetId)?.name ?? null : null }))
      .filter((r) => !s || s.toLowerCase().split(/\s+/).every((w) => [r.label, r.host, r.username, r.notes, r.asset, r.client?.legalName].some((v) => v?.toLowerCase().includes(w))));
    return plain({ items });
  }

  /** Equipment of one client, for the credential form (needs only credentials access). */
  @Get('client-credentials/assets')
  async credentialAssets(@Req() req: AppRequest, @Query('clientId') cid: string) {
    need(req, 'credentials.write');
    return db(req).clientAsset.findMany({ where: { clientId: id(cid), deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  /** Shows one password; every reveal is written to the audit trail. */
  @Post('client-credentials/:id/reveal')
  @HttpCode(200)
  async reveal(@Req() req: AppRequest, @Param('id') rid: string) {
    need(req, 'credentials.read');
    const c = await db(req).clientCredential.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!c) throw notFound();
    await audit(db(req), req, 'CREDENTIAL_REVEAL', 'client_credential', c.id, undefined, { label: c.label, clientId: c.clientId });
    return { password: c.secretEnc ? decrypt(c.secretEnc, config.encryptionKey) : '' };
  }

  /** Full export including decrypted passwords (requires credentials.read). Logged once as a bulk reveal. */
  @Get('client-credentials/export')
  async exportCreds(@Req() req: AppRequest) {
    need(req, 'credentials.read');
    const tdb = db(req);
    const rows = await tdb.clientCredential.findMany({ where: { deletedAt: null }, orderBy: [{ label: 'asc' }] });
    const [clients, assets] = await Promise.all([
      tdb.client.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.clientId))] } }, select: { id: true, legalName: true } }),
      tdb.clientAsset.findMany({ where: { id: { in: rows.map((r) => r.assetId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const cm = new Map(clients.map((c) => [c.id, c.legalName]));
    const am = new Map(assets.map((a) => [a.id, a.name]));
    await audit(tdb, req, 'CREDENTIAL_EXPORT', 'client_credential', undefined, undefined, { count: rows.length });
    return plain({
      items: rows.map((r) => ({
        client: cm.get(r.clientId) ?? '', label: r.label, host: r.host ?? '', username: r.username ?? '',
        password: r.secretEnc ? decrypt(r.secretEnc, config.encryptionKey) : '', equipment: r.assetId ? am.get(r.assetId) ?? '' : '', notes: r.notes ?? '',
      })),
    });
  }

  /** Bulk add/update credentials from CSV. Matches an existing one by client + label (update), else creates. */
  @Post('client-credentials/import')
  @HttpCode(200)
  async importCreds(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'credentials.write');
    const o = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
    const { rows } = parse(z.object({
      rows: z.array(z.object({
        client: z.string().trim().min(1).max(300), label: z.string().trim().min(1).max(200),
        host: o(500), username: o(300), password: z.string().max(2000).nullish().transform((v) => v || null), equipment: o(300), notes: o(5000),
      }).strict()).min(1).max(5000),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const clients = await tx.client.findMany({ where: { deletedAt: null }, select: { id: true, legalName: true, clientCode: true } });
      const assets = await tx.clientAsset.findMany({ where: { deletedAt: null }, select: { id: true, clientId: true, name: true } });
      let created = 0; let updated = 0;
      for (const [i, r] of rows.entries()) {
        const line = `Row ${i + 2}`;
        const k = r.client.toLowerCase();
        const c = clients.find((x) => x.clientCode?.toLowerCase() === k) ?? clients.find((x) => x.legalName.toLowerCase() === k);
        if (!c) throw bad('UNKNOWN_CLIENT', `${line}: unknown client "${r.client}"`);
        let assetId: string | null = null;
        if (r.equipment) {
          const a = assets.find((x) => x.clientId === c.id && x.name.toLowerCase() === r.equipment!.toLowerCase());
          if (!a) throw bad('UNKNOWN_ASSET', `${line}: "${r.equipment}" is not equipment of ${c.legalName}`);
          assetId = a.id;
        }
        const data = { clientId: c.id, label: r.label, host: r.host, username: r.username, assetId, notes: r.notes, updatedBy: uid(req) };
        const secret = r.password ? encrypt(r.password, config.encryptionKey) : undefined; // blank = keep existing on update
        const existing = await tx.clientCredential.findFirst({ where: { clientId: c.id, label: { equals: r.label, mode: 'insensitive' }, deletedAt: null } });
        if (existing) { await tx.clientCredential.update({ where: { id: existing.id }, data: { ...data, ...(secret !== undefined && { secretEnc: secret }) } }); updated++; }
        else { await tx.clientCredential.create({ data: { ...data, secretEnc: secret ?? null, createdBy: uid(req) } }); created++; }
      }
      await audit(tx, req, 'CREDENTIAL_IMPORT', 'client_credential', undefined, undefined, { rows: rows.length, created, updated });
      return { created, updated };
    });
  }

  // ───────── Client inventory: report & import ─────────

  /** Inventory across clients with filters; warranty = expired | soon (next 90 days) | valid | none. */
  @Get('client-inventory')
  async inventory(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'clientit.read');
    const where: any = { deletedAt: null };
    if (q.clientId) where.clientId = id(q.clientId);
    if (q.siteId) where.clientLocationId = id(q.siteId);
    if (q.categoryId) where.categoryId = id(q.categoryId);
    if (q.status) where.status = String(q.status).slice(0, 20);
    if (q.brand) where.brand = { equals: String(q.brand).slice(0, 200), mode: 'insensitive' };
    const today = new Date(new Date().toISOString().slice(0, 10));
    const soon = new Date(today.getTime() + 90 * 86_400_000);
    if (q.warranty === 'expired') where.warrantyEnd = { lt: today };
    else if (q.warranty === 'soon') where.warrantyEnd = { gte: today, lte: soon };
    else if (q.warranty === 'valid') where.warrantyEnd = { gte: today };
    else if (q.warranty === 'none') where.warrantyEnd = null;
    const s = String(q.q ?? '').trim().slice(0, 200);
    if (s) where.AND = s.split(/\s+/).map((w) => ({ OR: ['name', 'brand', 'model', 'serialNumber', 'ipAddress', 'hostname', 'osVersion', 'notes'].map((f) => ({ [f]: { contains: w, mode: 'insensitive' } })) }));
    const tdb = db(req);
    const rows = await tdb.clientAsset.findMany({ where, include: { category: { select: { name: true } } }, orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }], take: 5000 });
    const [clients, sites] = await Promise.all([
      tdb.client.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.clientId))] } }, select: { id: true, legalName: true, clientCode: true } }),
      tdb.clientLocation.findMany({ where: { id: { in: rows.map((r) => r.clientLocationId).filter((x): x is string => !!x) } }, select: { id: true, label: true } }),
    ]);
    const cm = new Map(clients.map((c) => [c.id, c]));
    const sm = new Map(sites.map((x) => [x.id, x.label]));
    return plain({ items: rows.map((r) => ({ ...r, client: cm.get(r.clientId), site: r.clientLocationId ? sm.get(r.clientLocationId) ?? null : null })), truncated: rows.length === 5000 });
  }

  /** Spreadsheet import. Client by code or name; site by name within that client; same client + serial number updates the existing line. */
  @Post('client-inventory/import')
  @HttpCode(200)
  async importInventory(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'clientit.write');
    const o = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must be YYYY-MM-DD').nullish().or(z.literal('')).transform((v) => (v ? new Date(`${v}T00:00:00Z`) : null));
    const { rows } = parse(z.object({
      rows: z.array(z.object({
        client: z.string().trim().min(1).max(300), site: o(200), category: o(100), name: z.string().trim().min(1).max(300),
        brand: o(200), model: o(200), serialNumber: o(200), ipAddress: o(100), hostname: o(200), osVersion: o(200),
        installedAt: day, warrantyEnd: day, status: o(20), notes: o(5000),
      }).strict()).min(1).max(5000),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const clients = await tx.client.findMany({ where: { deletedAt: null }, select: { id: true, legalName: true, clientCode: true } });
      const sites = await tx.clientLocation.findMany({ where: { deletedAt: null }, select: { id: true, clientId: true, label: true } });
      const cats = await tx.assetCategory.findMany({ where: { deletedAt: null } });
      let created = 0; let updated = 0;
      for (const [i, r] of rows.entries()) {
        const line = `Row ${i + 2}`;
        const k = r.client.toLowerCase();
        const c = clients.find((x) => x.clientCode?.toLowerCase() === k) ?? clients.find((x) => x.legalName.toLowerCase() === k);
        if (!c) throw bad('UNKNOWN_CLIENT', `${line}: unknown client "${r.client}"`);
        let clientLocationId: string | null = null;
        if (r.site) {
          const st = sites.find((x) => x.clientId === c.id && x.label.toLowerCase() === r.site!.toLowerCase());
          if (!st) throw bad('UNKNOWN_SITE', `${line}: "${r.site}" is not a site of ${c.legalName}`);
          clientLocationId = st.id;
        }
        // Category by name or original code; an unknown name is added to the list (like departments in the employee import).
        const ck = (r.category ?? 'Other').trim().toLowerCase();
        let cat = cats.find((x) => x.name.toLowerCase() === ck || x.code?.toLowerCase() === ck.replace(/[\s-]+/g, '_'));
        if (!cat) { cat = await tx.assetCategory.create({ data: { name: (r.category ?? 'Other').trim(), createdBy: uid(req) } }); cats.push(cat); }
        const categoryId = cat.id;
        const status = (r.status ?? 'ACTIVE').toUpperCase();
        if (!['ACTIVE', 'FAULTY', 'RETIRED'].includes(status)) throw bad('INVALID_STATUS', `${line}: status must be ACTIVE, FAULTY or RETIRED`);
        const data = {
          clientId: c.id, clientLocationId, categoryId, name: r.name, brand: r.brand, model: r.model, serialNumber: r.serialNumber, ipAddress: r.ipAddress,
          hostname: r.hostname, osVersion: r.osVersion, installedAt: r.installedAt, warrantyEnd: r.warrantyEnd, status, notes: r.notes, updatedBy: uid(req),
        };
        const existing = r.serialNumber ? await tx.clientAsset.findFirst({ where: { clientId: c.id, serialNumber: { equals: r.serialNumber, mode: 'insensitive' }, deletedAt: null } }) : null;
        if (existing) { await tx.clientAsset.update({ where: { id: existing.id }, data }); updated++; }
        else { await tx.clientAsset.create({ data: { ...data, createdBy: uid(req) } }); created++; }
      }
      await audit(tx, req, 'CLIENT_ASSETS_IMPORT', 'client-assets', undefined, undefined, { rows: rows.length, created, updated });
      return { created, updated };
    });
  }

  // ───────── Knowledge library (readable by every member) ─────────

  /** Colleagues to pick as "who to ask" — names only, so any member may list them. */
  @Get('knowledge/people')
  async kbPeople(@Req() req: AppRequest) {
    const rows = await db(req).employee.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], select: { id: true, firstName: true, lastName: true } });
    return rows.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}` }));
  }

  @Get('knowledge')
  async kb(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const tdb = db(req);
    const where: any = { deletedAt: null };
    if (q.category) where.category = String(q.category).slice(0, 20);
    const s = String(q.q ?? '').trim().slice(0, 200);
    // Every word must appear somewhere in the article.
    if (s) where.AND = s.split(/\s+/).map((w) => ({ OR: ['title', 'problem', 'solution', 'commands', 'tags'].map((f) => ({ [f]: { contains: w, mode: 'insensitive' } })) }));
    const rows = await tdb.kbArticle.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 500 });
    const users = [...new Set(rows.flatMap((r) => [r.createdBy, r.updatedBy]).filter((x): x is string => !!x))];
    const [emps, tus] = await Promise.all([
      tdb.employee.findMany({ where: { OR: [{ id: { in: rows.map((r) => r.expertId).filter((x): x is string => !!x) } }, { userId: { in: users } }] }, select: { id: true, userId: true, firstName: true, lastName: true, phone: true, email: true } }),
      tdb.tenantUser.findMany({ where: { globalUserId: { in: users } }, select: { globalUserId: true, displayName: true, email: true } }),
    ]);
    const byId = new Map(emps.map((e) => [e.id, e]));
    const userName = (u: string | null) => {
      if (!u) return null;
      const e = emps.find((x) => x.userId === u);
      if (e) return `${e.firstName} ${e.lastName}`;
      const t = tus.find((x) => x.globalUserId === u);
      return t?.displayName || t?.email || null;
    };
    return plain(rows.map((r) => {
      const ex = r.expertId ? byId.get(r.expertId) : null;
      return { ...r, author: userName(r.createdBy), editor: userName(r.updatedBy), expert: ex ? { name: `${ex.firstName} ${ex.lastName}`, phone: ex.phone, email: ex.email } : null };
    }));
  }
}
