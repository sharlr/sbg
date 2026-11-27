import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaClient as TenantClient } from '../generated/tenant';
import { BusinessError, D, Dec, formatNumber, issueStock, normalizeLines, periodKey, PostingLine, receiveStock } from './accounting';
import { clientIp } from './platform-db';
import type { AppRequest } from './types';
import { uuidParam } from './validation';

export type Tx = Prisma.TransactionClient;
export type TDb = TenantClient;

export const db = (req: AppRequest) => req.tenant!.db;
export const uid = (req: AppRequest) => req.user!.id;
export const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
export const bad = (code: string, message: string) => new BadRequestException({ code, message });
export const conflict = (code: string, message: string) => new ConflictException({ code, message });

export const has = (req: AppRequest, ...perms: string[]) => perms.some((p) => req.permissions!.has(p));
/** Throws 403 unless the user holds at least one of the permissions. */
export function need(req: AppRequest, ...perms: string[]) {
  if (!has(req, ...perms)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Permission denied' });
}

export function id(v: string) {
  const r = uuidParam.safeParse(v);
  if (!r.success) throw notFound();
  return r.data;
}

/** Maps pure-rule failures to HTTP 409 with the business code. */
export async function rules<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof BusinessError) throw conflict(e.code, e.message);
    throw e;
  }
}

/**
 * Gap-free document numbering via atomic row updates (row locks until commit). Series that reset yearly/monthly keep
 * one counter per period (numbering_counters), so back-dating into an earlier period continues that period's numbers.
 */
export async function nextNumber(tx: Tx, series: string, date: Date = new Date()): Promise<string> {
  const [s] = await tx.$queryRaw<{ pattern: string; reset: string }[]>`
    SELECT pattern, reset_period AS reset FROM numbering_series WHERE code = ${series} FOR UPDATE`;
  if (!s) throw new Error(`numbering series ${series} missing`);
  if (s.reset === 'NEVER') {
    const [r] = await tx.$queryRaw<{ n: number }[]>`
      UPDATE numbering_series SET next_number = next_number + 1 WHERE code = ${series} RETURNING next_number - 1 AS n`;
    return formatNumber(s.pattern, Number(r.n), date);
  }
  const period = periodKey(s.reset, date);
  const [r] = await tx.$queryRaw<{ n: number }[]>`
    INSERT INTO numbering_counters (code, period, next_number) VALUES (${series}, ${period}, 2)
    ON CONFLICT (code, period) DO UPDATE SET next_number = numbering_counters.next_number + 1
    RETURNING next_number - 1 AS n`;
  // Keep the series row on the latest period: the settings page previews and edits it.
  await tx.$executeRaw`
    UPDATE numbering_series SET current_period = ${period}, next_number = ${Number(r.n) + 1}
    WHERE code = ${series} AND (current_period IS NULL OR current_period <= ${period})`;
  return formatNumber(s.pattern, Number(r.n), date);
}

export async function systemAccount(tx: Tx, key: string): Promise<string> {
  const a = await tx.account.findUnique({ where: { systemKey: key }, select: { id: true } });
  if (!a) throw conflict('ACCOUNT_MISSING', `System account ${key} is not configured`);
  return a.id;
}

export async function baseCurrency(tx: Tx | TDb): Promise<string> {
  return (await tx.companyProfile.findFirst({ select: { baseCurrency: true } }))?.baseCurrency ?? 'DJF';
}

export async function moneyAccount(tx: Tx, accountId: string) {
  const a = await tx.account.findFirst({ where: { id: accountId, deletedAt: null, isActive: true } });
  if (!a || !(a.isBank || a.isCash)) throw bad('INVALID_ACCOUNT', 'Select an active bank or cash account');
  return a;
}

/** Rate for a transaction: 1 for the base currency, otherwise the supplied rate (must be > 0). */
export async function resolveRate(tx: Tx, currency: string, rate: string | number | undefined) {
  if (currency === (await baseCurrency(tx))) return D(1);
  const r = D(rate ?? 0);
  if (!r.greaterThan(0)) throw bad('RATE_REQUIRED', `Exchange rate to base currency is required for ${currency}`);
  return r;
}

export interface JournalInput {
  date: Date;
  memo: string;
  sourceType: string;
  sourceId?: string;
  userId: string;
  lines: PostingLine[];
}

/** The single entry point for posting to the ledger: balanced, numbered, period-lock checked, immutable. */
export async function postJournal(tx: Tx, j: JournalInput) {
  const company = await tx.companyProfile.findFirst({ select: { lockDate: true } });
  if (company?.lockDate && j.date <= company.lockDate) {
    throw conflict('PERIOD_LOCKED', `Accounting period is locked up to ${company.lockDate.toISOString().slice(0, 10)}`);
  }
  const lines = await rules(async () => normalizeLines(j.lines));
  const number = await nextNumber(tx, 'JE');
  return tx.journalEntry.create({
    data: {
      number, entryDate: j.date, memo: j.memo.slice(0, 500), sourceType: j.sourceType, sourceId: j.sourceId, createdBy: j.userId,
      lines: {
        create: lines.map((l) => ({
          accountId: l.accountId, debit: l.debit!, credit: l.credit!, currencyCode: l.currencyCode, fxAmount: l.fxAmount, rate: l.rate,
          clientId: l.clientId, supplierId: l.supplierId, employeeId: l.employeeId, description: l.description,
        })),
      },
    },
  });
}

/** Posts the mirror entry and marks the original REVERSED (originals are never edited). */
export async function reverseJournal(tx: Tx, entryId: string, date: Date, userId: string, memo: string) {
  const orig = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: true } });
  if (!orig) throw notFound();
  if (orig.status !== 'POSTED') throw conflict('ALREADY_REVERSED', 'Entry is already reversed');
  const rev = await postJournal(tx, {
    date, memo, sourceType: 'REVERSAL', sourceId: orig.id, userId,
    lines: orig.lines.map((l) => ({
      accountId: l.accountId, debit: l.credit, credit: l.debit, currencyCode: l.currencyCode, fxAmount: l.fxAmount, rate: l.rate,
      clientId: l.clientId, supplierId: l.supplierId, employeeId: l.employeeId, description: l.description,
    })),
  });
  await tx.journalEntry.update({ where: { id: orig.id }, data: { status: 'REVERSED' } });
  return rev;
}

async function lockBalance(tx: Tx, itemId: string, warehouseId: string) {
  await tx.$executeRaw`INSERT INTO stock_balances (item_id, warehouse_id, qty, value)
    VALUES (${itemId}::uuid, ${warehouseId}::uuid, 0, 0) ON CONFLICT DO NOTHING`;
  const [b] = await tx.$queryRaw<{ qty: Dec; value: Dec }[]>`
    SELECT qty, value FROM stock_balances WHERE item_id = ${itemId}::uuid AND warehouse_id = ${warehouseId}::uuid FOR UPDATE`;
  return { qty: D(b.qty), value: D(b.value) };
}

export interface StockMove {
  itemId: string; warehouseId: string; qty: Dec; date: Date; movementType: string;
  sourceType: string; sourceId: string; userId: string; clientId?: string | null;
}

export async function stockIn(tx: Tx, m: StockMove & { unitCost: Dec }) {
  const b = await lockBalance(tx, m.itemId, m.warehouseId);
  const { next, value } = await rules(async () => receiveStock(b, m.qty, m.unitCost));
  await tx.stockBalance.update({ where: { itemId_warehouseId: { itemId: m.itemId, warehouseId: m.warehouseId } }, data: next });
  await tx.stockEntry.create({
    data: {
      entryDate: m.date, itemId: m.itemId, warehouseId: m.warehouseId, movementType: m.movementType, qtyIn: m.qty, unitCost: m.unitCost,
      value, sourceType: m.sourceType, sourceId: m.sourceId, clientId: m.clientId, createdBy: m.userId,
    },
  });
  return value;
}

export async function stockOut(tx: Tx, m: StockMove) {
  const b = await lockBalance(tx, m.itemId, m.warehouseId);
  const { next, value, unitCost } = await rules(async () => issueStock(b, m.qty));
  await tx.stockBalance.update({ where: { itemId_warehouseId: { itemId: m.itemId, warehouseId: m.warehouseId } }, data: next });
  await tx.stockEntry.create({
    data: {
      entryDate: m.date, itemId: m.itemId, warehouseId: m.warehouseId, movementType: m.movementType, qtyOut: m.qty, unitCost,
      value: value.neg(), sourceType: m.sourceType, sourceId: m.sourceId, clientId: m.clientId, createdBy: m.userId,
    },
  });
  return { value, unitCost };
}

const json = (v: unknown) => (v === undefined || v === null ? undefined : JSON.parse(JSON.stringify(v)));

export function audit(tx: Tx | TDb, req: AppRequest, action: string, entityType: string, entityId?: string, before?: unknown, after?: unknown) {
  return tx.auditLog.create({
    data: {
      actorGlobalUserId: uid(req), action, entityType, entityId, beforeData: json(before), afterData: json(after), ipAddress: clientIp(req),
    },
  });
}

/** The employee record linked to the signed-in user (required for attendance / visits). */
export async function myEmployee(tdb: TDb | Tx, req: AppRequest) {
  const e = await tdb.employee.findFirst({ where: { userId: uid(req), deletedAt: null, status: 'ACTIVE' } });
  if (!e) throw new ForbiddenException({ code: 'NO_EMPLOYEE_PROFILE', message: 'No active employee profile is linked to your account' });
  return e;
}

export const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const todayUtc = () => dateOnly(new Date());

/** Serialises Decimal/Date for JSON responses consistently. */
export const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
