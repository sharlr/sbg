import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { contractLineText, D, Dec, documentTotals, periodBounds, PostingLine, settlement, toBase, ZERO } from './accounting';
import { AuthGuard } from './auth';
import {
  audit, bad, baseCurrency, conflict, db, has, id, moneyAccount, need, nextNumber, notFound, plain, postJournal, resolveRate,
  reverseJournal, rules, stockIn, stockOut, systemAccount, TDb, todayUtc, Tx, uid,
} from './erp-core';
import { dueDates } from './planning';
import { PlatformDb } from './platform-db';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

type Kind = 'quotations' | 'invoices' | 'purchases';
const KINDS: Record<Kind, { docType: string; series: string; read: string[]; write: string[] }> = {
  quotations: { docType: 'QUOTATION', series: 'QUO', read: ['sales.read'], write: ['sales.write'] },
  invoices: { docType: 'INVOICE', series: 'INV', read: ['sales.read', 'payments.read', 'accounting.read'], write: ['sales.write'] },
  purchases: { docType: 'PURCHASE', series: 'PUR', read: ['purchasing.read', 'payments.read', 'accounting.read'], write: ['purchasing.write'] },
};
const OPEN_INVOICE = ['APPROVED', 'SENT', 'PARTIALLY_PAID'];
const OPEN_PURCHASE = ['POSTED', 'PARTIALLY_PAID'];

const num = (re: RegExp, msg: string) => z.union([z.string(), z.number()]).transform(String).refine((v) => re.test(v), msg);
const amount = num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount');
const rateS = num(/^\d{1,10}(\.\d{1,8})?$/, 'Invalid rate');
const Line = z.object({
  itemId: z.string().uuid().nullable().optional(), description: z.string().trim().min(1).max(4000),
  qty: num(/^\d{1,12}(\.\d{1,3})?$/, 'Invalid quantity').refine((v) => Number(v) > 0, 'Quantity must be positive'),
  unitPrice: amount, taxRate: num(/^\d{1,3}(\.\d{1,4})?$/, 'Invalid tax rate').default('0'),
  discountPct: num(/^\d{1,3}(\.\d{1,4})?$/, 'Invalid discount').default('0'),
}).strict();
const DocBody = z.object({
  clientId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(),
  invoiceType: z.enum(['MONTHLY_SUPPORT', 'MATERIAL_SALE', 'INSTALLATION', 'REPAIR', 'MAINTENANCE', 'OTHER_SERVICE']).optional(),
  docDate: z.coerce.date(), dueDate: z.coerce.date().nullable().optional(), currencyCode: z.string().regex(/^[A-Z]{3}$/), rate: rateS.optional(),
  warehouseId: z.string().uuid().nullable().optional(), contractId: z.string().uuid().nullable().optional(),
  reference: z.string().trim().max(100).nullable().optional(), notes: z.string().max(4000).nullable().optional(),
  subject: z.string().trim().max(300).nullable().optional(),
  discountType: z.enum(['PERCENT', 'AMOUNT']).nullable().optional(), discountValue: amount.optional(),
  lines: z.array(Line).min(1).max(200),
}).strict();

function kind(k: string) {
  const c = KINDS[k as Kind];
  if (!c) throw notFound();
  return c;
}

const docInclude = {
  client: { select: { id: true, legalName: true, address: true, city: true, email: true, phone: true } },
  supplier: { select: { id: true, name: true, address: true, email: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  lines: { orderBy: { lineNo: 'asc' as const }, include: { item: { select: { code: true, name: true, itemType: true, unit: true } } } },
  allocations: { include: { payment: { select: { id: true, number: true, paymentDate: true, status: true } } } },
  deliveries: { select: { id: true, number: true, deliveryDate: true, status: true } },
};

function withBalance(d: any) {
  const balance = D(d.total).sub(d.paidAmount);
  const overdue = d.docType === 'INVOICE' && OPEN_INVOICE.includes(d.status) && d.dueDate && new Date(d.dueDate) < todayUtc();
  return { ...d, balance: balance.toString(), overdue: !!overdue };
}

const withUnapplied = (p: any) => ({
  ...p, unapplied: D(p.amount).sub(p.allocations.reduce((s: Dec, a: any) => s.add(a.amount), ZERO)).toString(),
});

/**
 * Validates allocation targets for a payment: open documents of the same party and currency, each at
 * most once and never above its open balance. Locks the documents so concurrent payments cannot over-allocate.
 */
async function loadAllocations(tx: Tx, direction: string, partyId: string, currency: string, input: { documentId: string; amount: string }[]) {
  const isIn = direction === 'IN';
  const ids = input.map((a) => a.documentId);
  if (new Set(ids).size !== ids.length) throw bad('DUPLICATE_ALLOCATION', 'Each document can be allocated once');
  if (ids.length) await tx.$queryRaw`SELECT id FROM documents WHERE id = ANY(${ids}::uuid[]) FOR UPDATE`;
  const allocs: { documentId: string; fx: Dec; docRate: Dec }[] = [];
  for (const a of input) {
    const d = await tx.document.findUnique({ where: { id: a.documentId } });
    const ok = d && (isIn
      ? d.docType === 'INVOICE' && d.clientId === partyId && OPEN_INVOICE.includes(d.status)
      : d.docType === 'PURCHASE' && d.supplierId === partyId && OPEN_PURCHASE.includes(d.status));
    if (!ok) throw bad('INVALID_ALLOCATION', 'Allocation must target an open document of this party');
    if (d!.currencyCode !== currency) throw bad('CURRENCY_MISMATCH', `${d!.number} is in ${d!.currencyCode}`);
    const fx = D(a.amount);
    if (!fx.greaterThan(0)) throw bad('INVALID_AMOUNT', 'Allocation amounts must be positive');
    if (fx.greaterThan(d!.total.sub(d!.paidAmount))) throw bad('OVER_ALLOCATED', `${d!.number}: amount exceeds the open balance`);
    allocs.push({ documentId: d!.id, fx, docRate: d!.rate });
  }
  return allocs;
}

/** Recomputes paid amount/status for documents after allocations change. */
async function refreshPaid(tx: Tx, documentIds: string[]) {
  for (const documentId of documentIds) {
    const doc = await tx.document.findUniqueOrThrow({ where: { id: documentId } });
    const agg = await tx.paymentAllocation.aggregate({ where: { documentId, payment: { status: 'POSTED' } }, _sum: { amount: true } });
    const paid = agg._sum.amount ?? ZERO;
    const settledStatus = paid.greaterThanOrEqualTo(doc.total) ? 'PAID' : paid.greaterThan(0) ? 'PARTIALLY_PAID' : doc.docType === 'INVOICE' ? (doc.sentAt ? 'SENT' : 'APPROVED') : 'POSTED';
    await tx.document.update({ where: { id: documentId }, data: { paidAmount: paid, status: settledStatus } });
  }
}

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class DocsController {
  constructor(private pdb: PlatformDb) {}

  // ───────── Documents (quotations, invoices, supplier bills) ─────────

  @Get('docs/:kind')
  async list(@Req() req: AppRequest, @Param('kind') k: string, @Query() q: Record<string, string>) {
    const c = kind(k);
    need(req, ...c.read, ...c.write);
    if (c.docType === 'INVOICE') await generateRecurringInvoices(db(req), req);
    const where: any = { docType: c.docType };
    if (q.status) where.status = String(q.status);
    if (q.clientId) where.clientId = id(q.clientId);
    if (q.supplierId) where.supplierId = id(q.supplierId);
    if (q.q) where.OR = [{ number: { contains: String(q.q), mode: 'insensitive' } }, { reference: { contains: String(q.q), mode: 'insensitive' } }];
    const rows = await db(req).document.findMany({
      where, include: { client: { select: { legalName: true } }, supplier: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 500,
    });
    return plain(rows.map(withBalance).filter((d) => (q.overdue === 'true' ? d.overdue : true)));
  }

  @Get('docs/:kind/:id')
  async one(@Req() req: AppRequest, @Param('kind') k: string, @Param('id') did: string) {
    const c = kind(k);
    need(req, ...c.read, ...c.write);
    const d = await db(req).document.findFirst({ where: { id: id(did), docType: c.docType }, include: docInclude });
    if (!d) throw notFound();
    const company = await db(req).companyProfile.findFirst();
    return plain({ ...withBalance(d), company });
  }

  private prepare(tx: Tx, c: (typeof KINDS)[Kind], input: z.infer<typeof DocBody>) {
    return prepareDoc(tx, c.docType, input);
  }

  // ───────── Recurring invoice profiles ─────────

  @Get('recurring-invoices')
  async recurringList(@Req() req: AppRequest) {
    need(req, 'sales.read', 'sales.write');
    const tdb = db(req);
    await generateRecurringInvoices(tdb, req);
    const rows = await tdb.recurringInvoice.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' } });
    const clients = new Map((await tdb.client.findMany({ where: { id: { in: rows.map((r) => r.clientId) } }, select: { id: true, legalName: true } })).map((x) => [x.id, x.legalName]));
    const stats = await tdb.document.groupBy({ by: ['recurringId'], where: { recurringId: { in: rows.map((r) => r.id) } }, _count: true, _max: { recurringDate: true } });
    return plain(rows.map((r) => {
      const s = stats.find((x) => x.recurringId === r.id);
      return { ...r, client: clients.get(r.clientId), total: profileTotal(r), invoices: s?._count ?? 0, lastDate: s?._max.recurringDate ?? null, nextDate: r.status === 'ACTIVE' ? nextProfileDate(r, s?._max.recurringDate ?? null) : null };
    }));
  }

  @Get('recurring-invoices/:id')
  async recurringOne(@Req() req: AppRequest, @Param('id') rid: string) {
    need(req, 'sales.read', 'sales.write');
    const tdb = db(req);
    const r = await tdb.recurringInvoice.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!r) throw notFound();
    const [docs, client, company, logs] = await Promise.all([
      tdb.document.findMany({ where: { recurringId: r.id }, orderBy: [{ docDate: 'desc' }, { number: 'desc' }], select: { id: true, number: true, docDate: true, dueDate: true, total: true, paidAmount: true, status: true, currencyCode: true, recurringDate: true } }),
      tdb.client.findFirst({ where: { id: r.clientId }, select: { id: true, legalName: true, email: true, phone: true, address: true, city: true, country: true } }),
      tdb.companyProfile.findFirst(),
      tdb.auditLog.findMany({ where: { entityType: 'recurring_invoice', entityId: r.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    const invoices = docs.map(withBalance);
    const last = docs.reduce<Date | null>((m, d) => (d.recurringDate && (!m || d.recurringDate > m) ? d.recurringDate : m), null);
    const nextDate = r.status === 'ACTIVE' ? nextProfileDate(r, last) : null;
    // What the next invoice will look like (numbered on creation).
    let preview = null;
    try {
      const { header, lines } = await prepareDoc(tdb, 'INVOICE', profileDoc(r, nextDate ?? todayUtc(), '1'));
      preview = { ...header, number: '—', status: 'PREVIEW', paidAmount: 0, balance: header.total, client, company, lines: lines.map((l, i) => ({ ...l, id: String(i) })) };
    } catch { /* profile no longer valid (e.g. item deleted): shown without preview */ }
    const people = await this.pdb.user.findMany({ where: { id: { in: [...new Set(logs.map((l) => l.actorGlobalUserId).filter((x): x is string => !!x))] } }, select: { id: true, displayName: true, username: true, email: true } });
    const who = new Map(people.map((p) => [p.id, p.displayName || p.username || p.email]));
    const activities = logs.map((l) => ({ id: l.id, at: l.createdAt, action: l.action.replace('RECURRING_INVOICE_', ''), by: l.actorGlobalUserId ? who.get(l.actorGlobalUserId) ?? null : null, data: l.afterData }));
    const unpaid = invoices.filter((d) => OPEN_INVOICE.includes(d.status)).reduce((s, d) => s.add(d.balance), ZERO);
    return plain({ ...r, client, total: profileTotal(r), nextDate, invoices, unpaid, preview, activities });
  }

  @Post('recurring-invoices')
  async recurringCreate(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'sales.write');
    const input = parse(ProfileBody, body);
    if (input.startDate < todayUtc()) throw bad('START_IN_PAST', 'The start date must be today or later');
    const tdb = db(req);
    await checkProfile(tdb, input);
    const row = await tdb.recurringInvoice.create({ data: { ...profileData(input), createdBy: uid(req), updatedBy: uid(req) } });
    await audit(tdb, req, 'RECURRING_INVOICE_CREATE', 'recurring_invoice', row.id, undefined, { name: row.name });
    await generateRecurringInvoices(tdb, req);
    return plain(row);
  }

  @Put('recurring-invoices/:id')
  async recurringUpdate(@Req() req: AppRequest, @Param('id') rid: string, @Body() body: unknown) {
    need(req, 'sales.write');
    const input = parse(ProfileBody, body);
    const tdb = db(req);
    const before = await tdb.recurringInvoice.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!before) throw notFound();
    // Moving the start back would back-fill invoices for past periods.
    if (input.startDate.getTime() !== before.startDate.getTime() && input.startDate < todayUtc()) throw bad('START_IN_PAST', 'A new start date must be today or later');
    await checkProfile(tdb, input);
    const row = await tdb.recurringInvoice.update({ where: { id: before.id }, data: { ...profileData(input), lastError: null, updatedBy: uid(req) } });
    await audit(tdb, req, 'RECURRING_INVOICE_UPDATE', 'recurring_invoice', row.id, undefined, { name: row.name });
    return plain(row);
  }

  @Post('recurring-invoices/:id/:action')
  @HttpCode(200)
  async recurringAction(@Req() req: AppRequest, @Param('id') rid: string, @Param('action') action: string) {
    need(req, 'sales.write');
    const tdb = db(req);
    const r = await tdb.recurringInvoice.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!r) throw notFound();
    if (action === 'invoice') {
      // "Create Invoice": an extra invoice from this profile, dated today, outside the schedule.
      const doc = await createProfileInvoice(tdb, req, r, todayUtc(), null, await baseCurrency(tdb));
      return { id: doc.id, number: doc.number };
    }
    const data = action === 'stop' ? { status: 'STOPPED' } : action === 'resume' ? { status: 'ACTIVE', lastError: null } : action === 'delete' ? { deletedAt: new Date(), status: 'STOPPED' } : null;
    if (!data) throw notFound();
    await tdb.recurringInvoice.update({ where: { id: r.id }, data: { ...data, updatedBy: uid(req) } });
    await audit(tdb, req, `RECURRING_INVOICE_${action.toUpperCase()}`, 'recurring_invoice', r.id, undefined, { name: r.name });
    if (action === 'resume') await generateRecurringInvoices(tdb, req);
    return { ok: true };
  }

  @Post('docs/:kind')
  async create(@Req() req: AppRequest, @Param('kind') k: string, @Body() body: unknown) {
    const c = kind(k);
    need(req, ...c.write);
    const input = parse(DocBody, body);
    return db(req).$transaction(async (tx) => {
      const { header, lines } = await this.prepare(tx, c, input);
      const doc = await tx.document.create({
        data: { ...header, docType: c.docType, number: await nextNumber(tx, c.series, input.docDate), createdBy: uid(req), updatedBy: uid(req), lines: { create: lines } },
      });
      await audit(tx, req, `${c.docType}_CREATE`, 'document', doc.id, undefined, { number: doc.number, total: doc.total });
      return plain(doc);
    });
  }

  @Patch('docs/:kind/:id')
  async update(@Req() req: AppRequest, @Param('kind') k: string, @Param('id') did: string, @Body() body: unknown) {
    const c = kind(k);
    need(req, ...c.write);
    const input = parse(DocBody, body);
    return db(req).$transaction(async (tx) => {
      const before = await tx.document.findFirst({ where: { id: id(did), docType: c.docType }, include: { lines: true } });
      if (!before) throw notFound();
      if (before.status !== 'DRAFT') throw conflict('NOT_DRAFT', 'Only drafts can be edited; approved documents are corrected by cancellation');
      const { header, lines } = await this.prepare(tx, c, input);
      await tx.documentLine.deleteMany({ where: { documentId: before.id } });
      const doc = await tx.document.update({ where: { id: before.id }, data: { ...header, updatedBy: uid(req), lines: { create: lines } } });
      await audit(tx, req, `${c.docType}_UPDATE`, 'document', doc.id, before, { total: doc.total });
      return plain(doc);
    });
  }

  @Post('docs/:kind/:id/:action')
  @HttpCode(200)
  async action(@Req() req: AppRequest, @Param('kind') k: string, @Param('id') did: string, @Param('action') action: string) {
    const c = kind(k);
    return db(req).$transaction(async (tx) => {
      const doc = await tx.document.findFirst({ where: { id: id(did), docType: c.docType }, include: { lines: { include: { item: true } } } });
      if (!doc) throw notFound();
      const go = async (from: string[], to: string, data: object = {}) => {
        if (!from.includes(doc.status)) throw conflict('INVALID_STATUS', `Cannot ${action} a document in status ${doc.status}`);
        const row = await tx.document.update({ where: { id: doc.id }, data: { status: to, updatedBy: uid(req), ...data } });
        await audit(tx, req, `${c.docType}_${action.toUpperCase()}`, 'document', doc.id, { status: doc.status }, { status: to });
        return plain(row);
      };
      const today = todayUtc();

      if (c.docType === 'QUOTATION') {
        need(req, 'sales.write');
        switch (action) {
          case 'approve': return go(['DRAFT'], 'APPROVED', { approvedBy: uid(req), approvedAt: new Date() });
          case 'send': return go(['APPROVED'], 'SENT', { sentAt: new Date() });
          case 'accept': return go(['APPROVED', 'SENT'], 'ACCEPTED');
          case 'reject': return go(['APPROVED', 'SENT'], 'REJECTED');
          case 'cancel': return go(['DRAFT', 'APPROVED', 'SENT'], 'CANCELLED', { cancelledAt: new Date() });
          case 'convert': {
            const inv = await tx.document.create({
              data: {
                docType: 'INVOICE', number: await nextNumber(tx, 'INV'), status: 'DRAFT', clientId: doc.clientId, sourceDocId: doc.id,
                invoiceType: 'MATERIAL_SALE', docDate: today, currencyCode: doc.currencyCode, rate: doc.rate, subtotal: doc.subtotal,
                taxTotal: doc.taxTotal, total: doc.total, baseTotal: doc.baseTotal, createdBy: uid(req), updatedBy: uid(req),
                discountType: doc.discountType, discountValue: doc.discountValue, discountAmount: doc.discountAmount, notes: doc.notes,
                lines: { create: doc.lines.map(({ id: _i, documentId: _d, item: _it, ...l }) => l) },
              },
            });
            await go(['APPROVED', 'SENT', 'ACCEPTED'], 'CONVERTED');
            return plain(inv);
          }
        }
      }

      if (c.docType === 'INVOICE') {
        switch (action) {
          case 'submit': need(req, 'sales.write'); return go(['DRAFT'], 'PENDING_APPROVAL');
          case 'approve': {
            need(req, 'invoices.approve');
            if (!['DRAFT', 'PENDING_APPROVAL'].includes(doc.status)) throw conflict('INVALID_STATUS', `Cannot approve in status ${doc.status}`);
            const je = await this.postInvoice(tx, doc, uid(req));
            return go(['DRAFT', 'PENDING_APPROVAL'], 'APPROVED', { approvedBy: uid(req), approvedAt: new Date(), journalEntryId: je.id, baseTotal: je.baseTotal });
          }
          case 'send': need(req, 'sales.write'); return go(['APPROVED'], 'SENT', { sentAt: new Date() });
          case 'cancel': {
            need(req, 'invoices.approve');
            if (doc.paidAmount.greaterThan(0)) throw conflict('HAS_PAYMENTS', 'Cancel the payments allocated to this invoice first');
            if (doc.journalEntryId) await reverseJournal(tx, doc.journalEntryId, today, uid(req), `Cancel invoice ${doc.number}`);
            return go(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'], 'CANCELLED', { cancelledAt: new Date() });
          }
        }
      }

      if (c.docType === 'PURCHASE') {
        need(req, 'purchasing.write');
        switch (action) {
          case 'post': {
            if (doc.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Only drafts can be posted');
            const je = await this.postPurchase(tx, doc, uid(req));
            return go(['DRAFT'], 'POSTED', { approvedBy: uid(req), approvedAt: new Date(), journalEntryId: je.id });
          }
          case 'cancel': {
            if (doc.paidAmount.greaterThan(0)) throw conflict('HAS_PAYMENTS', 'Cancel the payments allocated to this bill first');
            if (doc.status === 'POSTED') {
              for (const l of doc.lines.filter((x) => x.item?.itemType === 'STOCK')) {
                await stockOut(tx, {
                  itemId: l.itemId!, warehouseId: doc.warehouseId!, qty: l.qty, date: today, movementType: 'PURCHASE_RETURN',
                  sourceType: 'PURCHASE_CANCEL', sourceId: doc.id, userId: uid(req),
                });
              }
              if (doc.journalEntryId) await reverseJournal(tx, doc.journalEntryId, today, uid(req), `Cancel supplier bill ${doc.number}`);
            }
            return go(['DRAFT', 'POSTED'], 'CANCELLED', { cancelledAt: new Date() });
          }
        }
      }
      throw notFound();
    });
  }

  /** Dr Receivable / Cr Revenue (goods vs services, net of all discounts) / Cr VAT collected. */
  private async postInvoice(tx: Tx, doc: any, userId: string) {
    const rate = D(doc.rate);
    const party = { currencyCode: doc.currencyCode, rate, clientId: doc.clientId };
    const credits: PostingLine[] = [];
    const goods = await systemAccount(tx, 'SALES_GOODS');
    const services = await systemAccount(tx, 'SALES_SERVICES');
    for (const l of doc.lines) {
      const first = String(l.description).split('\n')[0].slice(0, 300);
      credits.push({ accountId: l.item?.itemType === 'STOCK' ? goods : services, credit: toBase(l.netAmount, rate), fxAmount: l.netAmount, ...party, description: first });
    }
    if (D(doc.taxTotal).greaterThan(0)) credits.push({ accountId: await systemAccount(tx, 'VAT_OUT'), credit: toBase(doc.taxTotal, rate), fxAmount: doc.taxTotal, ...party });
    const baseTotal = credits.reduce((s, l) => s.add(l.credit!), ZERO); // AR equals the sum of rounded credits -> always balanced
    const je = await postJournal(tx, {
      date: doc.docDate, memo: `Invoice ${doc.number}`, sourceType: 'INVOICE', sourceId: doc.id, userId,
      lines: [{ accountId: await systemAccount(tx, 'AR'), debit: baseTotal, fxAmount: doc.total, ...party }, ...credits],
    });
    return { id: je.id, baseTotal };
  }

  /** Receives stock lines at cost (base currency) and posts Dr Inventory/Expense, Dr VAT deductible / Cr Payable. */
  private async postPurchase(tx: Tx, doc: any, userId: string) {
    const rate = D(doc.rate);
    const party = { currencyCode: doc.currencyCode, rate, supplierId: doc.supplierId };
    const debits: PostingLine[] = [];
    const inventory = await systemAccount(tx, 'INVENTORY');
    const expense = await systemAccount(tx, 'PURCHASE_EXP');
    for (const l of doc.lines) {
      const base = toBase(l.netAmount, rate); // discounts reduce the stock cost / expense
      if (l.item?.itemType === 'STOCK') {
        if (!doc.warehouseId) throw bad('WAREHOUSE_REQUIRED', 'Select the receiving warehouse for stock items');
        await stockIn(tx, {
          itemId: l.itemId, warehouseId: doc.warehouseId, qty: l.qty, unitCost: base.div(l.qty).toDecimalPlaces(4), date: doc.docDate,
          movementType: 'RECEIPT', sourceType: 'PURCHASE', sourceId: doc.id, userId,
        });
      }
      debits.push({ accountId: l.item?.itemType === 'STOCK' ? inventory : expense, debit: base, fxAmount: l.netAmount, ...party, description: String(l.description).split('\n')[0].slice(0, 300) });
    }
    if (D(doc.taxTotal).greaterThan(0)) debits.push({ accountId: await systemAccount(tx, 'VAT_IN'), debit: toBase(doc.taxTotal, rate), fxAmount: doc.taxTotal, ...party });
    const baseTotal = debits.reduce((s, l) => s.add(l.debit!), ZERO);
    await tx.document.update({ where: { id: doc.id }, data: { baseTotal } });
    return postJournal(tx, {
      date: doc.docDate, memo: `Supplier bill ${doc.number}`, sourceType: 'PURCHASE', sourceId: doc.id, userId,
      lines: [...debits, { accountId: await systemAccount(tx, 'AP'), credit: baseTotal, fxAmount: doc.total, ...party }],
    });
  }

  // ───────── Recurring support invoices ─────────

  @Post('contracts/generate-invoices')
  @HttpCode(200)
  async generate(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'sales.write');
    const { period } = parse(z.object({ period: z.string() }).strict(), body);
    const { start, end } = await rules(async () => periodBounds(period));
    const tdb = db(req);
    const base = await baseCurrency(tdb);
    const contracts = await tdb.clientContract.findMany({
      where: { status: 'ACTIVE', deletedAt: null, startDate: { lte: end }, OR: [{ endDate: null }, { endDate: { gte: start } }] },
      include: { client: { select: { paymentTermsDays: true } } },
    });
    const created: string[] = [];
    const skipped: { contract: string; reason: string }[] = [];
    for (const ct of contracts) {
      const months = (start.getUTCFullYear() - ct.startDate.getUTCFullYear()) * 12 + start.getUTCMonth() - ct.startDate.getUTCMonth();
      const every = ct.billingFrequency === 'QUARTERLY' ? 3 : ct.billingFrequency === 'YEARLY' ? 12 : 1;
      if (months < 0 || months % every !== 0) continue;
      if (await tdb.document.findFirst({ where: { contractId: ct.id, contractPeriod: period, status: { not: 'CANCELLED' } } })) {
        skipped.push({ contract: ct.title, reason: 'Already generated for this period' });
        continue;
      }
      let rate = D(1);
      if (ct.currencyCode !== base) {
        const r = await tdb.exchangeRate.findFirst({ where: { currencyCode: ct.currencyCode, rateDate: { lte: start }, deletedAt: null }, orderBy: { rateDate: 'desc' } });
        if (!r) { skipped.push({ contract: ct.title, reason: `No ${ct.currencyCode} exchange rate on or before ${period}-01` }); continue; }
        rate = r.rate;
      }
      // The contract's discount (if any) becomes the invoice's document discount.
      const discount = ct.discountType && ct.discountValue?.greaterThan(0)
        ? { type: ct.discountType as 'PERCENT' | 'AMOUNT', value: ct.discountValue } : null;
      let t: ReturnType<typeof documentTotals>;
      try {
        t = documentTotals([{ qty: D(1), unitPrice: ct.amount, taxRate: ZERO }], discount);
      } catch (e: any) {
        skipped.push({ contract: ct.title, reason: e?.message ?? 'Invalid discount' });
        continue;
      }
      try {
        const doc = await tdb.$transaction(async (tx) => tx.document.create({
          data: {
            docType: 'INVOICE', number: await nextNumber(tx, 'INV', start), invoiceType: 'MONTHLY_SUPPORT', status: 'PENDING_APPROVAL',
            clientId: ct.clientId, contractId: ct.id, contractPeriod: period, docDate: start,
            dueDate: new Date(start.getTime() + ct.client.paymentTermsDays * 86_400_000), currencyCode: ct.currencyCode, rate,
            subtotal: t.subtotal, discountType: discount?.type ?? null, discountValue: discount?.value ?? ZERO, discountAmount: t.discountAmount,
            total: t.total, baseTotal: toBase(t.total, rate), createdBy: uid(req), updatedBy: uid(req),
            lines: { create: [{ lineNo: 1, description: contractLineText(ct.title, ct.description, start, every), qty: 1, unitPrice: ct.amount, lineTotal: t.computed[0].lineTotal, netAmount: t.computed[0].netAmount }] },
          },
        }));
        created.push(doc.number);
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e; // concurrent generation: the unique (contract, period) key prevents duplicates
        skipped.push({ contract: ct.title, reason: 'Already generated for this period' });
      }
    }
    await audit(tdb, req, 'CONTRACT_INVOICES_GENERATE', 'client_contract', undefined, undefined, { period, created });
    return { period, created, skipped };
  }

  // ───────── Payments (customer receipts / supplier payments) ─────────

  @Post('payments')
  async pay(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'payments.write');
    const input = parse(z.object({
      direction: z.enum(['IN', 'OUT']), clientId: z.string().uuid().optional(), supplierId: z.string().uuid().optional(),
      paymentDate: z.coerce.date(), accountId: z.string().uuid().optional(), methodId: z.string().uuid().optional(), currencyCode: z.string().regex(/^[A-Z]{3}$/), rate: rateS.optional(),
      amount, bankCharges: amount.optional(), reference: z.string().trim().max(100).optional(), notes: z.string().max(1000).optional(),
      allocations: z.array(z.object({ documentId: z.string().uuid(), amount })).max(200).default([]),
    }).strict(), body);
    const isIn = input.direction === 'IN';
    if (isIn ? !input.clientId || input.supplierId : !input.supplierId || input.clientId) {
      throw bad('PARTY_REQUIRED', isIn ? 'Customer receipts need a client' : 'Supplier payments need a supplier');
    }
    return db(req).$transaction(async (tx) => {
      const method = input.methodId ? await tx.paymentMethod.findFirst({ where: { id: input.methodId, deletedAt: null, isActive: true } }) : null;
      if (input.methodId && !method) throw bad('INVALID_METHOD', 'Unknown or inactive receipt channel');
      const accountId = input.accountId ?? method?.accountId;
      if (!accountId) throw bad('ACCOUNT_REQUIRED', 'Choose the cash or bank account');
      const account = await moneyAccount(tx, accountId);
      if (account.currencyCode && account.currencyCode !== input.currencyCode) {
        throw bad('CURRENCY_MISMATCH', `Account ${account.code} holds ${account.currencyCode}`);
      }
      const rate = await resolveRate(tx, input.currencyCode, input.rate);
      const paymentFx = D(input.amount);
      if (!paymentFx.greaterThan(0)) throw bad('INVALID_AMOUNT', 'Amount must be positive');
      const chargesFx = D(input.bankCharges ?? 0);
      if (isIn && chargesFx.greaterThanOrEqualTo(paymentFx)) throw bad('INVALID_CHARGES', 'Bank charges must be less than the amount received');
      const allocs = await loadAllocations(tx, input.direction, (input.clientId ?? input.supplierId)!, input.currencyCode, input.allocations);
      const s = await rules(async () => settlement(paymentFx, rate, allocs));
      const party = { currencyCode: input.currencyCode, rate, clientId: input.clientId ?? null, supplierId: input.supplierId ?? null };
      const control = await systemAccount(tx, isIn ? 'AR' : 'AP');
      const lines: PostingLine[] = isIn
        ? [
          { accountId: account.id, debit: s.bankBase, fxAmount: paymentFx, ...party },
          { accountId: control, credit: s.allocatedBase, fxAmount: allocs.reduce((t, a) => t.add(a.fx), ZERO), ...party },
          { accountId: control, credit: s.unallocatedBase, fxAmount: paymentFx.sub(allocs.reduce((t, a) => t.add(a.fx), ZERO)), ...party, description: 'Unallocated (advance)' },
        ]
        : [
          { accountId: account.id, credit: s.bankBase, fxAmount: paymentFx, ...party },
          { accountId: control, debit: s.allocatedBase, fxAmount: allocs.reduce((t, a) => t.add(a.fx), ZERO), ...party },
          { accountId: control, debit: s.unallocatedBase, fxAmount: paymentFx.sub(allocs.reduce((t, a) => t.add(a.fx), ZERO)), ...party, description: 'Unallocated (advance)' },
        ];
      // Bank charges: IN = the bank keeps part of the receipt; OUT = charged on top of the payment. Either way an expense.
      if (chargesFx.greaterThan(0)) {
        const chargesBase = toBase(chargesFx, rate);
        lines[0] = isIn
          ? { ...lines[0], debit: s.bankBase.sub(chargesBase), fxAmount: paymentFx.sub(chargesFx) }
          : { ...lines[0], credit: s.bankBase.add(chargesBase), fxAmount: paymentFx.add(chargesFx) };
        lines.push({ accountId: await systemAccount(tx, 'BANK_CHARGES'), debit: chargesBase, fxAmount: chargesFx, ...party, description: 'Bank charges' });
      }
      if (!s.fxDiff.isZero()) {
        const gain = isIn ? s.fxDiff.greaterThan(0) : s.fxDiff.isNegative();
        const amt = s.fxDiff.abs();
        lines.push({
          accountId: await systemAccount(tx, gain ? 'FX_GAIN' : 'FX_LOSS'), ...(gain ? { credit: amt } : { debit: amt }),
          ...party, fxAmount: ZERO, description: 'Realized exchange difference',
        });
      }
      const payment = await tx.payment.create({
        data: {
          number: await nextNumber(tx, isIn ? 'RCT' : 'PAY', input.paymentDate), direction: input.direction, clientId: input.clientId, supplierId: input.supplierId,
          paymentDate: input.paymentDate, accountId: account.id, currencyCode: input.currencyCode, rate, amount: paymentFx, baseAmount: s.bankBase, bankCharges: chargesFx,
          reference: input.reference, notes: input.notes, methodId: method?.id ?? null, createdBy: uid(req),
          allocations: { create: allocs.map((a) => ({ documentId: a.documentId, amount: a.fx, createdBy: uid(req) })) },
        },
      });
      const je = await postJournal(tx, {
        date: input.paymentDate, memo: `${isIn ? 'Customer receipt' : 'Supplier payment'} ${payment.number}`, sourceType: 'PAYMENT', sourceId: payment.id,
        userId: uid(req), lines,
      });
      await tx.payment.update({ where: { id: payment.id }, data: { journalEntryId: je.id } });
      await refreshPaid(tx, allocs.map((a) => a.documentId));
      await audit(tx, req, 'PAYMENT_POST', 'payment', payment.id, undefined, input);
      return plain({ ...payment, journalEntryId: je.id });
    });
  }

  @Get('payments')
  async payments(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'payments.read', 'payments.write');
    const rows = await db(req).payment.findMany({
      where: { ...(q.direction && { direction: String(q.direction) }), ...(q.clientId && { clientId: id(q.clientId) }), ...(q.supplierId && { supplierId: id(q.supplierId) }) },
      include: { client: { select: { legalName: true } }, supplier: { select: { name: true } }, account: { select: { code: true, name: true } }, method: { select: { name: true } },
        allocations: { include: { document: { select: { number: true } } } } },
      orderBy: { createdAt: 'desc' }, take: 500,
    });
    return plain(rows.map(withUnapplied));
  }

  /** One payment with everything a printed receipt needs. */
  @Get('payments/:id')
  async payment(@Req() req: AppRequest, @Param('id') pid: string) {
    need(req, 'payments.read', 'payments.write');
    const p = await db(req).payment.findUnique({
      where: { id: id(pid) },
      include: {
        client: { select: { id: true, legalName: true, address: true, city: true, country: true } },
        supplier: { select: { id: true, name: true, address: true } },
        account: { select: { code: true, name: true, isBank: true, isCash: true } }, method: { select: { code: true, name: true } },
        allocations: { orderBy: { createdAt: 'asc' }, include: { document: { select: { id: true, number: true, docDate: true, total: true, docType: true } } } },
      },
    });
    if (!p) throw notFound();
    return plain({ ...withUnapplied(p), company: await db(req).companyProfile.findFirst() });
  }

  /**
   * Customer statement of account in one currency: opening balance, invoices and payments with a running balance
   * (mode ALL), or only invoices still open (mode UNPAID). Approved/sent/paid invoices only; drafts and cancelled excluded.
   */
  @Get('statement')
  async statement(@Req() req: AppRequest, @Query() query: unknown) {
    need(req, 'sales.read', 'payments.read', 'reports.financial');
    const p = parse(z.object({
      clientId: z.string().uuid(), from: z.coerce.date(), to: z.coerce.date(), mode: z.enum(['ALL', 'UNPAID']).default('ALL'),
      currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    }).strict(), query);
    if (p.to < p.from) throw bad('INVALID_DATES', 'The end date is before the start date');
    const tdb = db(req);
    const client = await tdb.client.findFirst({ where: { id: p.clientId }, select: { id: true, legalName: true, address: true, city: true, country: true } });
    if (!client) throw notFound();
    const company = await tdb.companyProfile.findFirst();
    const live = { clientId: client.id, docType: 'INVOICE', status: { in: [...OPEN_INVOICE, 'PAID'] } };
    const used = await tdb.document.findMany({ where: live, distinct: ['currencyCode'], select: { currencyCode: true } });
    const currencies = [...new Set([...used.map((d) => d.currencyCode), company?.baseCurrency ?? 'DJF'])];
    const currency = p.currency ?? (used.length === 1 ? used[0].currencyCode : company?.baseCurrency ?? 'DJF');
    const inv = { ...live, currencyCode: currency };
    const pay = { clientId: client.id, direction: 'IN', status: 'POSTED', currencyCode: currency };
    const docSel = { id: true, number: true, docDate: true, dueDate: true, total: true, paidAmount: true, status: true } as const;
    let opening = ZERO;
    let rows: { date: Date; type: 'INVOICE' | 'PAYMENT'; id: string; number: string; dueDate?: Date | null; amount: Dec; payment: Dec; balance?: Dec }[];
    if (p.mode === 'UNPAID') {
      const docs = await tdb.document.findMany({ where: { ...inv, status: { in: OPEN_INVOICE }, docDate: { gte: p.from, lte: p.to } }, select: docSel, orderBy: [{ docDate: 'asc' }, { number: 'asc' }] });
      rows = docs.map((d) => ({ date: d.docDate, type: 'INVOICE', id: d.id, number: d.number, dueDate: d.dueDate, amount: d.total, payment: d.paidAmount }));
    } else {
      const [before, paidBefore, docs, pays] = await Promise.all([
        tdb.document.aggregate({ where: { ...inv, docDate: { lt: p.from } }, _sum: { total: true } }),
        tdb.payment.aggregate({ where: { ...pay, paymentDate: { lt: p.from } }, _sum: { amount: true } }),
        tdb.document.findMany({ where: { ...inv, docDate: { gte: p.from, lte: p.to } }, select: docSel }),
        tdb.payment.findMany({ where: { ...pay, paymentDate: { gte: p.from, lte: p.to } }, select: { id: true, number: true, paymentDate: true, amount: true, reference: true } }),
      ]);
      opening = D(before._sum.total ?? 0).sub(paidBefore._sum.amount ?? 0);
      rows = [
        ...docs.map((d) => ({ date: d.docDate, type: 'INVOICE' as const, id: d.id, number: d.number, dueDate: d.dueDate, amount: d.total, payment: ZERO })),
        ...pays.map((x) => ({ date: x.paymentDate, type: 'PAYMENT' as const, id: x.id, number: x.reference ? `${x.number} (${x.reference})` : x.number, amount: ZERO, payment: x.amount })),
      ].sort((a, b) => a.date.getTime() - b.date.getTime() || (a.type === b.type ? a.number.localeCompare(b.number) : a.type === 'INVOICE' ? -1 : 1));
    }
    let bal = opening;
    for (const r of rows) { bal = bal.add(r.amount).sub(r.payment); r.balance = bal; }
    const invoiced = rows.reduce((s, r) => s.add(r.amount), ZERO);
    const paid = rows.reduce((s, r) => s.add(r.payment), ZERO);
    return plain({
      client, company, currency, currencies, mode: p.mode, from: p.from, to: p.to, rows,
      summary: { opening, invoiced, paid, balance: bal },
    });
  }

  /** Posted payments of a party that still have an unapplied (advance) amount. */
  @Get('advances')
  async advances(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'payments.read', 'payments.write');
    const where = q.clientId ? { direction: 'IN', clientId: id(q.clientId) } : q.supplierId ? { direction: 'OUT', supplierId: id(q.supplierId) } : null;
    if (!where) throw bad('PARTY_REQUIRED', 'clientId or supplierId is required');
    const rows = await db(req).payment.findMany({ where: { ...where, status: 'POSTED' }, include: { allocations: true }, orderBy: { paymentDate: 'asc' } });
    return plain(rows.map(withUnapplied).filter((p) => D(p.unapplied).greaterThan(0)));
  }

  /**
   * Applies the unapplied part of an existing payment (advance) to open documents. No cash moves; if the
   * payment and document rates differ, the realized exchange difference is posted (sourceType PAYMENT_APPLY).
   */
  @Post('payments/:id/apply')
  async apply(@Req() req: AppRequest, @Param('id') pid: string, @Body() body: unknown) {
    need(req, 'payments.write');
    const { allocations } = parse(z.object({
      allocations: z.array(z.object({ documentId: z.string().uuid(), amount })).min(1).max(100), date: z.coerce.date().optional(),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const paymentId = id(pid);
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const p = await tx.payment.findUnique({ where: { id: paymentId }, include: { allocations: true } });
      if (!p) throw notFound();
      if (p.status !== 'POSTED') throw conflict('PAYMENT_CANCELLED', 'This payment is cancelled');
      const unapplied = p.amount.sub(p.allocations.reduce((s, a) => s.add(a.amount), ZERO));
      const allocs = await loadAllocations(tx, p.direction, (p.clientId ?? p.supplierId)!, p.currencyCode, allocations);
      const applying = allocs.reduce((s, a) => s.add(a.fx), ZERO);
      if (applying.greaterThan(unapplied)) throw bad('OVER_ALLOCATED', `Only ${unapplied} ${p.currencyCode} of ${p.number} is still unapplied`);
      const payBase = allocs.reduce((s, a) => s.add(toBase(a.fx, p.rate)), ZERO);
      const docBase = allocs.reduce((s, a) => s.add(toBase(a.fx, a.docRate)), ZERO);
      const diff = payBase.sub(docBase);
      let journalEntryId: string | null = null;
      if (!diff.isZero()) {
        const isIn = p.direction === 'IN';
        const party = { currencyCode: p.currencyCode, rate: p.rate, clientId: p.clientId, supplierId: p.supplierId };
        const control = await systemAccount(tx, isIn ? 'AR' : 'AP');
        const gain = isIn ? diff.greaterThan(0) : diff.isNegative();
        const je = await postJournal(tx, {
          date: todayUtc(), memo: `Apply ${p.number} — exchange difference`, sourceType: 'PAYMENT_APPLY', sourceId: p.id, userId: uid(req),
          lines: [
            isIn ? { accountId: control, debit: payBase, fxAmount: applying, ...party } : { accountId: control, credit: payBase, fxAmount: applying, ...party },
            isIn ? { accountId: control, credit: docBase, fxAmount: applying, ...party } : { accountId: control, debit: docBase, fxAmount: applying, ...party },
            { accountId: await systemAccount(tx, gain ? 'FX_GAIN' : 'FX_LOSS'), ...(gain ? { credit: diff.abs() } : { debit: diff.abs() }), ...party, fxAmount: ZERO, description: 'Realized exchange difference' },
          ],
        });
        journalEntryId = je.id;
      }
      await tx.paymentAllocation.createMany({ data: allocs.map((a) => ({ paymentId: p.id, documentId: a.documentId, amount: a.fx, createdBy: uid(req) })) });
      await refreshPaid(tx, allocs.map((a) => a.documentId));
      await audit(tx, req, 'PAYMENT_APPLY', 'payment', p.id, undefined, { allocations, exchangeDifference: diff.toString() });
      return { paymentId: p.id, applied: applying.toString(), unapplied: unapplied.sub(applying).toString(), journalEntryId };
    });
  }

  @Post('payments/:id/cancel')
  @HttpCode(200)
  async cancelPayment(@Req() req: AppRequest, @Param('id') pid: string) {
    need(req, 'payments.write');
    return db(req).$transaction(async (tx) => {
      const p = await tx.payment.findUnique({ where: { id: id(pid) }, include: { allocations: true } });
      if (!p) throw notFound();
      if (p.status !== 'POSTED') throw conflict('ALREADY_CANCELLED', 'Payment is already cancelled');
      // Reverse the payment entry and any exchange-difference entries from later applications.
      const entries = await tx.journalEntry.findMany({ where: { sourceId: p.id, sourceType: { in: ['PAYMENT', 'PAYMENT_APPLY'] }, status: 'POSTED' } });
      for (const je of entries) await reverseJournal(tx, je.id, todayUtc(), uid(req), `Cancel payment ${p.number}`);
      const row = await tx.payment.update({ where: { id: p.id }, data: { status: 'CANCELLED' } });
      await refreshPaid(tx, p.allocations.map((a) => a.documentId));
      await audit(tx, req, 'PAYMENT_CANCEL', 'payment', p.id);
      return plain(row);
    });
  }

  /** Open documents for a party (payment allocation picker). */
  @Get('open-documents')
  async openDocs(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'payments.write');
    const where = q.clientId
      ? { docType: 'INVOICE', clientId: id(q.clientId), status: { in: OPEN_INVOICE } }
      : q.supplierId ? { docType: 'PURCHASE', supplierId: id(q.supplierId), status: { in: OPEN_PURCHASE } } : null;
    if (!where) throw bad('PARTY_REQUIRED', 'clientId or supplierId is required');
    const rows = await db(req).document.findMany({ where, orderBy: { docDate: 'asc' } });
    return plain(rows.map(withBalance));
  }
}

/** Validates and totals a client invoice / quotation / supplier bill (shared by the editor and recurring profiles). */
export async function prepareDoc(tx: Tx | TDb, docType: string, input: z.infer<typeof DocBody>) {
    if (docType === 'PURCHASE') {
      if (!input.supplierId || input.clientId) throw bad('PARTY_REQUIRED', 'Select a supplier');
      if (!(await tx.supplier.findFirst({ where: { id: input.supplierId, deletedAt: null } }))) throw bad('INVALID_SUPPLIER', 'Unknown supplier');
    } else {
      if (!input.clientId || input.supplierId) throw bad('PARTY_REQUIRED', 'Select a client');
      if (!(await tx.client.findFirst({ where: { id: input.clientId, deletedAt: null } }))) throw bad('INVALID_CLIENT', 'Unknown client');
    }
    const rate = await resolveRate(tx, input.currencyCode, input.rate);
    const lines = input.lines.map((l) => ({ ...l, qty: D(l.qty), unitPrice: D(l.unitPrice), taxRate: D(l.taxRate), discountPct: D(l.discountPct) }));
    const discount = input.discountType && input.discountValue ? { type: input.discountType, value: D(input.discountValue) } : null;
    const t = await rules(async () => documentTotals(lines, discount));
    const itemIds = [...new Set(lines.filter((l) => l.itemId).map((l) => l.itemId!))];
    if ((await tx.item.count({ where: { id: { in: itemIds }, deletedAt: null } })) !== itemIds.length) throw bad('INVALID_ITEM', 'Unknown item');
    return {
      header: {
        clientId: input.clientId ?? null, supplierId: input.supplierId ?? null, invoiceType: docType === 'INVOICE' ? input.invoiceType ?? 'OTHER_SERVICE' : null,
        docDate: input.docDate, dueDate: input.dueDate ?? null, currencyCode: input.currencyCode, rate, warehouseId: input.warehouseId ?? null,
        contractId: input.contractId ?? null, reference: input.reference ?? null, notes: input.notes ?? null, subject: input.subject ?? null,
        subtotal: t.subtotal, taxTotal: t.taxTotal, total: t.total, baseTotal: toBase(t.total, rate),
        discountType: discount?.type ?? null, discountValue: discount?.value ?? ZERO, discountAmount: t.discountAmount,
      },
      lines: lines.map((l, i) => ({
        lineNo: i + 1, itemId: l.itemId ?? null, description: l.description, qty: l.qty, unitPrice: l.unitPrice, taxRate: l.taxRate,
        discountPct: l.discountPct, lineTotal: t.computed[i].lineTotal, netAmount: t.computed[i].netAmount, taxAmount: t.computed[i].taxAmount,
      })),
    };
  }

const ProfileBody = z.object({
  clientId: z.string().uuid(), name: z.string().trim().min(1).max(200), reference: z.string().trim().max(100).nullable().optional(),
  frequency: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY']), startDate: z.coerce.date(), endDate: z.coerce.date().nullable().optional(),
  paymentTermsDays: z.number().int().min(0).max(365).default(0), subject: z.string().trim().max(300).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(), terms: z.string().max(4000).nullable().optional(),
  invoiceType: z.enum(['MONTHLY_SUPPORT', 'MATERIAL_SALE', 'INSTALLATION', 'REPAIR', 'MAINTENANCE', 'OTHER_SERVICE']).default('OTHER_SERVICE'),
  currencyCode: z.string().regex(/^[A-Z]{3}$/), discountType: z.enum(['PERCENT', 'AMOUNT']).nullable().optional(), discountValue: amount.optional(),
  createAs: z.enum(['DRAFT', 'PENDING_APPROVAL']).default('PENDING_APPROVAL'), lines: z.array(Line).min(1).max(200),
}).strict();
type Profile = z.infer<typeof ProfileBody>;

const profileData = (p: Profile) => ({
  ...p, reference: p.reference || null, endDate: p.endDate ?? null, subject: p.subject || null, notes: p.notes || null, terms: p.terms || null,
  discountType: p.discountType && p.discountValue ? p.discountType : null, discountValue: p.discountType && p.discountValue ? p.discountValue : null,
});

/** The invoice a profile produces for one period (validated and totalled like a manual invoice). */
const profileDoc = (p: { clientId: string; reference: string | null; subject: string | null; notes: string | null; terms: string | null; invoiceType: string; currencyCode: string; discountType: string | null; discountValue: unknown; paymentTermsDays: number; lines: unknown }, date: Date, rate: string) => ({
  clientId: p.clientId, docDate: date, dueDate: new Date(date.getTime() + p.paymentTermsDays * 86_400_000), currencyCode: p.currencyCode, rate,
  reference: p.reference, subject: p.subject, notes: [p.notes, p.terms].filter(Boolean).join('\n\n') || null, invoiceType: p.invoiceType as Profile['invoiceType'],
  ...(p.discountType && p.discountValue ? { discountType: p.discountType as 'PERCENT', discountValue: String(p.discountValue) } : {}),
  lines: z.array(Line).parse(p.lines),
});

async function checkProfile(tdb: TDb, p: Profile) {
  if (p.endDate && p.endDate < p.startDate) throw bad('INVALID_DATES', 'The end date is before the start date');
  await prepareDoc(tdb, 'INVOICE', profileDoc({ ...profileData(p), discountValue: p.discountValue ?? null }, p.startDate, '1'));
}

const profileTotal = (r: { lines: unknown; discountType: string | null; discountValue: unknown }) => {
  try {
    const lines = z.array(Line).parse(r.lines).map((l) => ({ qty: D(l.qty), unitPrice: D(l.unitPrice), taxRate: D(l.taxRate), discountPct: D(l.discountPct) }));
    return documentTotals(lines, r.discountType && r.discountValue ? { type: r.discountType as 'PERCENT', value: D(String(r.discountValue)) } : null).total;
  } catch { return null; }
};

/** First scheduled date after the last generated one (null when the profile has run its course). */
function nextProfileDate(r: { startDate: Date; frequency: string; endDate: Date | null }, last: Date | null) {
  const horizon = new Date(Math.max(Date.now(), last?.getTime() ?? 0) + 400 * 86_400_000);
  return dueDates(r.startDate, r.frequency, horizon, r.endDate).find((d) => !last || d > last) ?? null;
}

type ProfileRow = Awaited<ReturnType<TDb['recurringInvoice']['findFirstOrThrow']>>;

/** One invoice from a profile. `period` set = the scheduled invoice of that period (unique); null = an extra invoice made by hand. */
async function createProfileInvoice(tdb: TDb, req: AppRequest, p: ProfileRow, date: Date, period: Date | null, base: string) {
  let rate = '1';
  if (p.currencyCode !== base) {
    const r = await tdb.exchangeRate.findFirst({ where: { currencyCode: p.currencyCode, rateDate: { lte: date }, deletedAt: null }, orderBy: { rateDate: 'desc' } });
    if (!r) throw bad('RATE_REQUIRED', `No ${p.currencyCode} exchange rate on or before ${date.toISOString().slice(0, 10)}`);
    rate = String(r.rate);
  }
  return tdb.$transaction(async (tx) => {
    const { header, lines } = await prepareDoc(tx, 'INVOICE', profileDoc(p, date, rate));
    const doc = await tx.document.create({
      data: {
        ...header, docType: 'INVOICE', status: p.createAs, number: await nextNumber(tx, 'INV', date), recurringId: p.id, recurringDate: period,
        createdBy: period ? p.createdBy : uid(req), updatedBy: period ? p.createdBy : uid(req), lines: { create: lines },
      },
    });
    await audit(tx, req, period ? 'RECURRING_INVOICE_GENERATE' : 'RECURRING_INVOICE_MANUAL', 'recurring_invoice', p.id, undefined, { number: doc.number, total: doc.total, name: p.name });
    return doc;
  });
}

/**
 * Creates the invoices of every active profile due up to today (idempotent: one invoice per profile and period, guarded by a
 * unique index). Called when invoices / profiles are viewed and by the notification poll, so it runs whenever the app is in use.
 * shortcut: no background job per company; move to a scheduler if invoices must appear while nobody uses the app.
 */
export async function generateRecurringInvoices(tdb: TDb, req: AppRequest) {
  const today = todayUtc();
  const profiles = await tdb.recurringInvoice.findMany({ where: { status: 'ACTIVE', deletedAt: null, startDate: { lte: today } } });
  if (!profiles.length) return;
  const base = await baseCurrency(tdb);
  for (const p of profiles) {
    const done = new Set((await tdb.document.findMany({ where: { recurringId: p.id, recurringDate: { not: null } }, select: { recurringDate: true } })).map((d) => d.recurringDate!.getTime()));
    let error: string | null = null;
    for (const date of dueDates(p.startDate, p.frequency, today, p.endDate).filter((d) => !done.has(d.getTime()))) {
      try {
        await createProfileInvoice(tdb, req, p, date, date, base);
      } catch (e: any) {
        if (e?.code === 'P2002') continue; // generated concurrently by another request
        error = e?.response?.message ?? e?.message ?? 'Could not create the invoice';
        break;
      }
    }
    if (error !== p.lastError) await tdb.recurringInvoice.update({ where: { id: p.id }, data: { lastError: error } });
  }
}