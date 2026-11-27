import { Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, Logger, OnModuleDestroy, OnModuleInit, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { AuthGuard } from './auth';
import { config } from './config';
import { audit, bad, db, id, need, notFound, plain, uid } from './erp-core';
import { PlatformDb } from './platform-db';
import { ProvisioningService } from './provisioning';
import { PermissionGuard, TenantDbManager, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const exec = promisify(execFile);
export const BACKUP_DIR = process.env.BACKUP_DIR ?? '/backups';

/** Offset (ms) of a time zone at a given instant: local wall clock minus UTC. */
function tzOffset(tz: string, at: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
}

/** Next instant strictly after `from` at which the wall clock in `tz` reads `hhmm`. */
export function nextRunAt(hhmm: string, tz: string, from = new Date()) {
  const [h, m] = hhmm.split(':').map(Number);
  const local = new Date(from.getTime() + tzOffset(tz, from));
  for (let d = 0; d < 3; d++) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d, h, m);
    let t = wall - tzOffset(tz, new Date(wall));
    t = wall - tzOffset(tz, new Date(t)); // second pass settles DST transitions
    if (t > from.getTime()) return new Date(t);
  }
  throw new Error('unreachable');
}

const sha256File = (path: string) => new Promise<string>((resolve, reject) => {
  const h = createHash('sha256');
  createReadStream(path).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

const Schedule = z.object({
  timeOfDay: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time as HH:MM'),
  retentionDays: z.number().int().min(1).max(365),
  enabled: z.boolean(),
}).strict();

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Backup');
  private timer?: NodeJS.Timeout;
  private busy = new Set<string>(); // one backup/restore at a time per company

  constructor(private pdb: PlatformDb, private prov: ProvisioningService, private tenants: TenantDbManager) {}

  onModuleInit() { this.timer = setInterval(() => void this.tick(), 60_000); }
  onModuleDestroy() { clearInterval(this.timer); }

  private async target(tenantId: string) {
    const tenant = await this.pdb.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const td = await this.pdb.tenantDatabase.findUniqueOrThrow({ where: { tenantId } });
    return { tenant, td, dir: join(BACKUP_DIR, tenantId) };
  }

  private pgEnv(dbName: string) {
    return { ...process.env, PGHOST: config.tenantDbHost, PGPORT: String(config.tenantDbPort), PGUSER: 'sbg_migrator', PGPASSWORD: config.migratorPassword, PGDATABASE: dbName };
  }

  private scrub(e: any) { return String(e?.stderr || e?.message || e).split(config.migratorPassword).join('***').slice(0, 800); }

  private async lock<T>(tenantId: string, fn: () => Promise<T>) {
    if (this.busy.has(tenantId)) throw new ConflictException({ code: 'BACKUP_BUSY', message: 'A backup or restore is already running for this company' });
    this.busy.add(tenantId);
    try { return await fn(); } finally { this.busy.delete(tenantId); }
  }

  async create(tenantId: string, kind: 'AUTO' | 'MANUAL' | 'PRE_RESTORE', userId: string | null, retentionDays?: number) {
    const run = async () => {
      const { tenant, td, dir } = await this.target(tenantId);
      await mkdir(dir, { recursive: true });
      const last = await this.pdb.tenantBackup.aggregate({ where: { tenantId }, _max: { version: true } });
      const version = (last._max.version ?? 0) + 1;
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const fileName = `${tenant.slug}-v${version}-${stamp}.dump`;
      const path = join(dir, fileName);
      try {
        await exec('pg_dump', ['-Fc', '-Z', '6', '--no-owner', '--no-privileges', '-f', path], { env: this.pgEnv(td.databaseName), timeout: 30 * 60_000 });
      } catch (e) {
        await rm(path, { force: true });
        this.log.error(`backup failed for ${tenant.slug}: ${this.scrub(e)}`);
        throw new ConflictException({ code: 'BACKUP_FAILED', message: 'The backup could not be created' });
      }
      const size = (await stat(path)).size;
      const days = kind === 'MANUAL' ? null : kind === 'PRE_RESTORE' ? 30 : retentionDays ?? 30;
      return this.pdb.tenantBackup.create({
        data: {
          tenantId, version, fileName, sizeBytes: BigInt(size), sha256: await sha256File(path), kind, createdBy: userId,
          expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
        },
      });
    };
    return kind === 'PRE_RESTORE' ? run() : this.lock(tenantId, run);
  }

  async restore(tenantId: string, backupId: string, userId: string) {
    return this.lock(tenantId, async () => {
      const b = await this.pdb.tenantBackup.findFirst({ where: { id: backupId, tenantId, status: 'READY' } });
      if (!b) throw notFound();
      const { tenant, td, dir } = await this.target(tenantId);
      const path = join(dir, b.fileName);
      if ((await sha256File(path).catch(() => null)) !== b.sha256) {
        throw new ConflictException({ code: 'BACKUP_CORRUPT', message: 'This backup file is missing or damaged; it cannot be restored' });
      }
      const safety = await this.create(tenantId, 'PRE_RESTORE', userId);
      this.tenants.invalidate(tenantId);
      try {
        await exec('pg_restore', ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--single-transaction', '--exit-on-error', '-d', td.databaseName, path],
          { env: this.pgEnv(td.databaseName), timeout: 30 * 60_000 });
      } catch (e) {
        this.log.error(`restore failed for ${tenant.slug}: ${this.scrub(e)}`);
        throw new ConflictException({ code: 'RESTORE_FAILED', message: 'The restore failed; the company data was left unchanged' });
      } finally {
        this.tenants.invalidate(tenantId);
      }
      // Bring an older backup up to the current schema and re-apply the restricted app role's privileges.
      await this.prov.upgrade(tenantId);
      this.tenants.invalidate(tenantId);
      return { restored: b.version, safetyVersion: safety.version };
    });
  }

  async remove(tenantId: string, backupId: string) {
    const b = await this.pdb.tenantBackup.findFirst({ where: { id: backupId, tenantId } });
    if (!b) throw notFound();
    await rm(join(BACKUP_DIR, tenantId, b.fileName), { force: true });
    await this.pdb.tenantBackup.delete({ where: { id: b.id } });
    return b;
  }

  async tick() {
    try {
      const now = new Date();
      for (const old of await this.pdb.tenantBackup.findMany({ where: { expiresAt: { lt: now } }, take: 100 })) {
        await this.remove(old.tenantId, old.id).catch((e) => this.log.warn(`cleanup ${old.id}: ${this.scrub(e)}`));
      }
      const due = await this.pdb.tenantBackupSchedule.findMany({ where: { enabled: true, nextRunAt: { lte: now } }, take: 20 });
      for (const s of due) {
        const tenant = await this.pdb.tenant.findUnique({ where: { id: s.tenantId } });
        if (!tenant || tenant.status !== 'ACTIVE') continue;
        // Claim the run (safe even with several API instances): only the one that moves next_run_at proceeds.
        const claimed = await this.pdb.tenantBackupSchedule.updateMany({
          where: { id: s.id, nextRunAt: s.nextRunAt }, data: { nextRunAt: nextRunAt(s.timeOfDay, tenant.timezone, now) },
        });
        if (!claimed.count) continue;
        await this.create(s.tenantId, 'AUTO', null, s.retentionDays).catch((e) => this.log.error(`scheduled backup ${tenant.slug}: ${this.scrub(e)}`));
      }
    } catch (e) {
      this.log.error(`scheduler: ${this.scrub(e)}`);
    }
  }
}

@Controller('t/:tenantSlug/backups')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class BackupController {
  constructor(private pdb: PlatformDb, private backups: BackupService) {}

  @Get()
  async list(@Req() req: AppRequest) {
    need(req, 'backups.manage');
    const tenantId = req.tenant!.id;
    const [items, schedule, tenant] = await Promise.all([
      this.pdb.tenantBackup.findMany({ where: { tenantId }, orderBy: { version: 'desc' } }),
      this.pdb.tenantBackupSchedule.findFirst({ where: { tenantId } }),
      this.pdb.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } }),
    ]);
    return plain({ items: items.map((b) => ({ ...b, sizeBytes: Number(b.sizeBytes) })), schedule, timezone: tenant.timezone });
  }

  @Post()
  async create(@Req() req: AppRequest) {
    need(req, 'backups.manage');
    const b = await this.backups.create(req.tenant!.id, 'MANUAL', uid(req));
    await audit(db(req), req, 'BACKUP_CREATE', 'backup', b.id, undefined, { name: b.fileName });
    return plain({ ...b, sizeBytes: Number(b.sizeBytes) });
  }

  @Put('schedule')
  async schedule(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'backups.manage');
    const input = parse(Schedule, body);
    const tenantId = req.tenant!.id;
    const tenant = await this.pdb.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    const data = { ...input, nextRunAt: nextRunAt(input.timeOfDay, tenant.timezone) };
    const existing = await this.pdb.tenantBackupSchedule.findFirst({ where: { tenantId } });
    const s = existing
      ? await this.pdb.tenantBackupSchedule.update({ where: { id: existing.id }, data })
      : await this.pdb.tenantBackupSchedule.create({ data: { tenantId, ...data } });
    await audit(db(req), req, 'BACKUP_SCHEDULE', 'backup', s.id, undefined, input);
    return plain(s);
  }

  @Get(':id/download')
  async download(@Req() req: AppRequest, @Res() res: Response, @Param('id') bid: string) {
    need(req, 'backups.manage');
    const b = await this.pdb.tenantBackup.findFirst({ where: { id: id(bid), tenantId: req.tenant!.id } });
    if (!b) throw notFound();
    const path = join(BACKUP_DIR, req.tenant!.id, b.fileName);
    const size = await stat(path).then((s) => s.size).catch(() => null);
    if (size === null) throw notFound();
    await audit(db(req), req, 'BACKUP_DOWNLOAD', 'backup', b.id, undefined, { name: b.fileName });
    res.setHeader('content-type', 'application/octet-stream');
    res.setHeader('content-length', String(size));
    res.setHeader('content-disposition', `attachment; filename="${b.fileName}"`);
    createReadStream(path).pipe(res);
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() req: AppRequest, @Param('id') bid: string, @Body() body: unknown) {
    need(req, 'backups.manage');
    const { confirm } = parse(z.object({ confirm: z.string() }).strict(), body);
    if (confirm !== req.tenant!.slug) throw bad('CONFIRM', `Type the company code "${req.tenant!.slug}" to confirm`);
    const r = await this.backups.restore(req.tenant!.id, id(bid), uid(req));
    // The audit log itself was restored too: record the restore in the restored database.
    await audit(db(req), req, 'BACKUP_RESTORE', 'backup', id(bid), undefined, { name: `Version ${r.restored}`, safety: r.safetyVersion });
    return r;
  }

  @Delete(':id')
  async remove(@Req() req: AppRequest, @Param('id') bid: string) {
    need(req, 'backups.manage');
    const b = await this.backups.remove(req.tenant!.id, id(bid));
    await audit(db(req), req, 'BACKUP_DELETE', 'backup', b.id, { name: b.fileName }, undefined);
    return { ok: true };
  }
}
