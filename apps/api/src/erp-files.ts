import { Body, Controller, Delete, Get, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AuthGuard } from './auth';
import { audit, bad, db, has, id, need, notFound, plain } from './erp-core';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

export const MAX_ATTACHMENT = 10 * 1024 * 1024;

/** What files can hang off which records, and who may see / change them. */
const ENTITIES: Record<string, { model: string; read: string[]; write: string[]; noSoftDelete?: boolean }> = {
  payment: { model: 'payment', read: ['payments.read'], write: ['payments.write'], noSoftDelete: true },
  contract: { model: 'clientContract', read: ['clients.read', 'sales.read'], write: ['sales.write'] },
  client: { model: 'client', read: ['clients.read'], write: ['clients.write'] },
  supplier: { model: 'supplier', read: ['suppliers.read', 'purchasing.read'], write: ['suppliers.write'] },
};

const ZIP = [0x50, 0x4b, 0x03, 0x04];
/** Accepted types, recognised by their content (magic bytes), never by the name the browser sends. */
const TYPES: { ext: string[]; mime: string; magic: number[] }[] = [
  { ext: ['pdf'], mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { ext: ['png'], mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { ext: ['jpg', 'jpeg'], mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  { ext: ['docx'], mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: ZIP },
  { ext: ['xlsx'], mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: ZIP },
];

export function detectType(fileName: string, data: Buffer) {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const t = TYPES.find((x) => x.ext.includes(ext));
  if (!t || data.length < t.magic.length || !t.magic.every((b, i) => data[i] === b)) return null;
  return t.mime;
}

/** Keep a readable name but drop paths, control and header-breaking characters. */
export function cleanName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? '';
  const s = base.replace(/[\u0000-\u001f\u007f"<>|:*?;]/g, '').replace(/\s+/g, ' ').trim().slice(-150);
  return s && !s.startsWith('.') ? s : 'file';
}

const Upload = z.object({
  fileName: z.string().min(1).max(255),
  data: z.string().min(4).max(Math.ceil((MAX_ATTACHMENT * 4) / 3) + 8).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Invalid file data'),
  note: z.string().trim().max(300).optional(),
}).strict();

@Controller('t/:tenantSlug/files')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class FilesController {
  private async target(req: AppRequest, type: string, entityId: string, write: boolean) {
    const e = ENTITIES[type];
    if (!e) throw notFound();
    need(req, ...(write ? e.write : [...e.read, ...e.write]));
    const row = await (db(req) as any)[e.model].findFirst({ where: { id: id(entityId), ...(!e.noSoftDelete && { deletedAt: null }) }, select: { id: true } });
    if (!row) throw notFound();
    return row.id as string;
  }

  @Get(':type/:entityId')
  async list(@Req() req: AppRequest, @Param('type') type: string, @Param('entityId') entityId: string) {
    const eid = await this.target(req, type, entityId, false);
    const rows = await db(req).attachment.findMany({
      where: { entityType: type, entityId: eid }, omit: { data: true }, orderBy: { createdAt: 'desc' },
    });
    return plain({ items: rows, canWrite: has(req, ...ENTITIES[type].write) });
  }

  @Post(':type/:entityId')
  async upload(@Req() req: AppRequest, @Param('type') type: string, @Param('entityId') entityId: string, @Body() body: unknown) {
    const eid = await this.target(req, type, entityId, true);
    const input = parse(Upload, body);
    const data = Buffer.from(input.data, 'base64');
    if (!data.length) throw bad('EMPTY_FILE', 'The file is empty');
    if (data.length > MAX_ATTACHMENT) throw bad('FILE_TOO_LARGE', 'Files are limited to 10 MB');
    const fileName = cleanName(input.fileName);
    const mimeType = detectType(fileName, data);
    if (!mimeType) throw bad('FILE_TYPE', 'Accepted files: PDF, PNG, JPEG, Word (.docx) or Excel (.xlsx)');
    const tdb = db(req);
    const row = await tdb.attachment.create({
      data: {
        entityType: type, entityId: eid, fileName, mimeType, sizeBytes: data.length, note: input.note || null,
        sha256: createHash('sha256').update(data).digest('hex'), data, createdBy: req.user!.id,
      },
      omit: { data: true },
    });
    await audit(tdb, req, 'ATTACHMENT_UPLOAD', type, eid, undefined, { name: fileName, size: data.length });
    return plain(row);
  }

  @Get(':type/:entityId/:fileId')
  async download(@Req() req: AppRequest, @Res() res: Response, @Param('type') type: string, @Param('entityId') entityId: string, @Param('fileId') fileId: string) {
    const eid = await this.target(req, type, entityId, false);
    const f = await db(req).attachment.findFirst({ where: { id: id(fileId), entityType: type, entityId: eid } });
    if (!f) throw notFound();
    const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_');
    res.setHeader('content-type', f.mimeType);
    res.setHeader('content-length', String(f.data.length));
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'none'; sandbox");
    res.setHeader('content-disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.end(Buffer.from(f.data));
  }

  @Delete(':type/:entityId/:fileId')
  async remove(@Req() req: AppRequest, @Param('type') type: string, @Param('entityId') entityId: string, @Param('fileId') fileId: string) {
    const eid = await this.target(req, type, entityId, true);
    const tdb = db(req);
    const f = await tdb.attachment.findFirst({ where: { id: id(fileId), entityType: type, entityId: eid }, omit: { data: true } });
    if (!f) throw notFound();
    await tdb.attachment.delete({ where: { id: f.id } });
    await audit(tdb, req, 'ATTACHMENT_DELETE', type, eid, { name: f.fileName }, undefined);
    return { ok: true };
  }
}
