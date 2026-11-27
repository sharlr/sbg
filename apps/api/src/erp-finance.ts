import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessError, crossToBase, D, toBase } from './accounting';
import { AuthGuard } from './auth';
import {
  audit, bad, baseCurrency, conflict, db, id, moneyAccount, need, nextNumber, notFound, plain, postJournal, resolveRate, reverseJournal, systemAccount,
  todayUtc, uid, type Tx,
} from './erp-core';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const num = (re: RegExp, msg: string) => z.union([z.string(), z.number()]).transform(String).refine((v) => re.test(v), msg);
const amount = num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount').refine((v) => Number(v) > 0, 'Amount must be positive');
const rateS = num(/^\d{1,10}(\.\d{1,8})?$/, 'Invalid rate');

export interface ExpenseInput {
  expenseDate: Date; expenseAccountId: string; payAccountId: string; supplierId?: string | null; description: string;
  currencyCode: string; rate?: string; amount: string;
}

/** Creates a PENDING expense (shared by the expense form and recorded recurring expenses). */
export async function createExpenseTx(tx: Tx, req: AppRequest, input: ExpenseInput) {
  const exp = await tx.account.findFirst({ where: { id: input.expenseAccountId, accountType: 'EXPENSE', deletedAt: null } });
  if (!exp) throw bad('INVALID_ACCOUNT', 'Select an expense account');
  await moneyAccount(tx, input.payAccountId);
  const rate = await resolveRate(tx, input.currencyCode, input.rate);
  const row = await tx.expense.create({
    data: {
      number: await nextNumber(tx, 'EXP', input.expenseDate), expenseDate: input.expenseDate, expenseAccountId: exp.id, payAccountId: input.payAccountId,
      supplierId: input.supplierId ?? null, description: input.description, currencyCode: input.currencyCode, rate, amount: input.amount,
      baseAmount: toBase(D(input.amount), rate), createdBy: uid(req),
    },
  });
  await audit(tx, req, 'EXPENSE_CREATE', 'expense', row.id, undefined, { ...input, number: row.number });
  return row;
}

/** Posts an expense (Dr expense / Cr bank or cash) and returns the approval fields to store. */
export async function approveExpenseData(tx: Tx, req: AppRequest, e: { id: string; number: string; description: string; expenseDate: Date; currencyCode: string; amount: any; rate: any; baseAmount: any; supplierId: string | null; expenseAccountId: string; payAccountId: string }) {
  const common = { currencyCode: e.currencyCode, fxAmount: e.amount, rate: e.rate, supplierId: e.supplierId };
  const je = await postJournal(tx, {
    date: e.expenseDate, memo: `Expense ${e.number}: ${e.description}`, sourceType: 'EXPENSE', sourceId: e.id, userId: uid(req),
    lines: [{ accountId: e.expenseAccountId, debit: e.baseAmount, ...common }, { accountId: e.payAccountId, credit: e.baseAmount, ...common }],
  });
  return { status: 'APPROVED', approvedBy: uid(req), approvedAt: new Date(), journalEntryId: je.id };
}

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class FinanceController {
  // ───────── Expenses (approval then posting) ─────────

  @Post('expenses')
  async createExpense(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'expenses.write');
    const input = parse(z.object({
      expenseDate: z.coerce.date(), expenseAccountId: z.string().uuid(), payAccountId: z.string().uuid(), supplierId: z.string().uuid().nullable().optional(),
      description: z.string().trim().min(2).max(500), currencyCode: z.string().regex(/^[A-Z]{3}$/), rate: rateS.optional(), amount,
    }).strict(), body);
    return db(req).$transaction(async (tx) => plain(await createExpenseTx(tx, req, input)));
  }

  @Get('expenses')
  async expenses(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'expenses.read', 'expenses.approve');
    return plain(await db(req).expense.findMany({
      where: { ...(q.status && { status: String(q.status) }) },
      include: { expenseAccount: { select: { code: true, name: true } }, payAccount: { select: { code: true, name: true } }, supplier: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }, take: 500,
    }));
  }

  @Post('expenses/:id/:action')
  @HttpCode(200)
  async expenseAction(@Req() req: AppRequest, @Param('id') eid: string, @Param('action') action: string) {
    need(req, 'expenses.approve');
    return db(req).$transaction(async (tx) => {
      const e = await tx.expense.findUnique({ where: { id: id(eid) } });
      if (!e) throw notFound();
      let data: any;
      if (action === 'approve' && e.status === 'PENDING') {
        data = await approveExpenseData(tx, req, e);
      } else if (action === 'reject' && e.status === 'PENDING') {
        data = { status: 'REJECTED', approvedBy: uid(req), approvedAt: new Date() };
      } else if (action === 'cancel' && e.status === 'APPROVED') {
        await reverseJournal(tx, e.journalEntryId!, todayUtc(), uid(req), `Cancel expense ${e.number}`);
        data = { status: 'CANCELLED' };
      } else throw conflict('INVALID_STATUS', `Cannot ${action} an expense in status ${e.status}`);
      const row = await tx.expense.update({ where: { id: e.id }, data });
      await audit(tx, req, `EXPENSE_${data.status}`, 'expense', e.id, { status: e.status }, { status: data.status });
      return plain(row);
    });
  }

  // ───────── Bank & cash ─────────

  @Get('banking/balances')
  async balances(@Req() req: AppRequest) {
    need(req, 'banking.read');
    const rows = await db(req).$queryRaw<any[]>`
      SELECT a.id, a.code, a.name, a.is_bank AS "isBank", a.is_cash AS "isCash", a.currency_code AS "currencyCode",
        coalesce(sum(l.debit - l.credit), 0) AS "baseBalance",
        coalesce(sum(CASE WHEN l.currency_code = a.currency_code THEN (CASE WHEN l.debit > 0 THEN l.fx_amount ELSE -l.fx_amount END) END), 0) AS "fxBalance"
      FROM chart_of_accounts a LEFT JOIN journal_entry_lines l ON l.account_id = a.id
      WHERE (a.is_bank OR a.is_cash) AND a.deleted_at IS NULL
      GROUP BY a.id ORDER BY a.code`;
    return plain(rows);
  }

  /**
   * Transfer between own accounts, each in its own currency. Amount sent is in the source account's currency;
   * amount received in the destination's (defaults to the amount sent when both currencies match).
   * Charges (source currency) go to bank charges; any rate difference goes to exchange gain / loss.
   */
  @Post('transfers')
  async transfer(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'payments.write');
    const input = parse(z.object({
      transferDate: z.coerce.date(), fromAccountId: z.string().uuid(), toAccountId: z.string().uuid(),
      amount, receivedAmount: amount.optional(), charges: num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid charges').optional(),
      rate: rateS.optional(), toRate: rateS.optional(), saveRates: z.boolean().default(false),
      currencyCode: z.string().regex(/^[A-Z]{3}$/).optional(), // legacy: must match the source account
      memo: z.string().max(500).optional(),
    }).strict(), body);
    if (input.fromAccountId === input.toAccountId) throw bad('SAME_ACCOUNT', 'Choose two different accounts');
    return db(req).$transaction(async (tx) => {
      const baseCur = await baseCurrency(tx);
      const from = await moneyAccount(tx, input.fromAccountId);
      const to = await moneyAccount(tx, input.toAccountId);
      const curA = from.currencyCode ?? baseCur;
      const curB = to.currencyCode ?? baseCur;
      if (input.currencyCode && input.currencyCode !== curA) throw bad('CURRENCY_MISMATCH', `${from.code} is in ${curA}`);
      const same = curA === curB;
      if (!same && !input.receivedAmount) throw bad('RECEIVED_REQUIRED', `Enter the amount received in ${curB}`);
      const rateFor = async (cur: string, given?: string) => {
        if (cur === baseCur) return D(1);
        if (given) return D(given);
        const r = await tx.exchangeRate.findFirst({ where: { currencyCode: cur, rateDate: { lte: input.transferDate }, deletedAt: null }, orderBy: { rateDate: 'desc' } });
        if (!r) throw bad('RATE_REQUIRED', `No ${cur} exchange rate on or before this date: enter it or add it in Exchange rates`);
        return D(r.rate);
      };
      const rateA = await rateFor(curA, input.rate);
      const rateB = same ? rateA : await rateFor(curB, input.toRate);
      const sent = D(input.amount);
      let charges = D(input.charges ?? 0);
      const received = D(input.receivedAmount ?? input.amount);
      // Same currency: whatever the receiving bank kept is a bank charge too.
      if (same) {
        if (received.greaterThan(sent)) throw bad('INVALID_AMOUNT', 'The amount received cannot exceed the amount sent');
        charges = charges.plus(sent.minus(received));
      }
      if (input.saveRates) {
        for (const [cur, r, given] of [[curA, rateA, input.rate], [curB, rateB, input.toRate]] as const) {
          if (cur === baseCur || !given) continue;
          await tx.exchangeRate.upsert({
            where: { currencyCode_rateDate: { currencyCode: cur, rateDate: input.transferDate } },
            create: { currencyCode: cur, rateDate: input.transferDate, rate: r, createdBy: uid(req) }, update: { rate: r, deletedAt: null, updatedBy: uid(req) },
          });
        }
      }
      // Same currency: the account is credited the amount sent (charges included in it); otherwise sent + charges.
      const outFx = same ? sent.plus(D(input.charges ?? 0)) : sent.plus(charges);
      const outBase = toBase(outFx, rateA);
      const inBase = toBase(received, rateB);
      const chargesBase = toBase(charges, rateA);
      const diff = outBase.minus(inBase).minus(chargesBase); // > 0 exchange loss, < 0 gain (rounding only when currencies match)
      const number = await nextNumber(tx, 'TRF');
      const lines: any[] = [
        { accountId: to.id, debit: inBase, currencyCode: curB, fxAmount: received, rate: rateB },
        { accountId: from.id, credit: outBase, currencyCode: curA, fxAmount: outFx, rate: rateA },
      ];
      if (!charges.isZero()) lines.push({ accountId: await systemAccount(tx, 'BANK_CHARGES'), debit: chargesBase, currencyCode: curA, fxAmount: charges, rate: rateA });
      if (!diff.isZero()) {
        const loss = diff.greaterThan(0);
        lines.push({ accountId: await systemAccount(tx, loss ? 'FX_LOSS' : 'FX_GAIN'), [loss ? 'debit' : 'credit']: diff.abs(), currencyCode: baseCur, fxAmount: diff.abs(), rate: D(1) });
      }
      const je = await postJournal(tx, {
        date: input.transferDate, memo: `Transfer ${number}${input.memo ? `: ${input.memo}` : ''}`, sourceType: 'TRANSFER', userId: uid(req), lines,
      });
      const row = await tx.bankTransfer.create({
        data: {
          number, transferDate: input.transferDate, fromAccountId: from.id, toAccountId: to.id, currencyCode: curA, rate: rateA, amount: sent,
          toCurrencyCode: curB, toRate: rateB, toAmount: received, charges, memo: input.memo, journalEntryId: je.id, createdBy: uid(req),
        },
      });
      await audit(tx, req, 'TRANSFER_POST', 'bank_transfer', row.id, undefined, { ...input, charges: charges.toString(), exchangeDifference: diff.toString() });
      return plain(row);
    });
  }

  /** Latest rate to base per active currency on or before a date. */
  @Get('exchange-rates/on')
  async ratesOn(@Req() req: AppRequest, @Query('date') d: string) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? new Date(`${d}T00:00:00Z`) : new Date();
    const tdb = db(req);
    const baseCur = await baseCurrency(tdb);
    const currencies = await tdb.currency.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } });
    const rates = await Promise.all(currencies.filter((c) => c.code !== baseCur).map(async (c) => {
      const r = await tdb.exchangeRate.findFirst({ where: { currencyCode: c.code, rateDate: { lte: date }, deletedAt: null }, orderBy: { rateDate: 'desc' } });
      return { currencyCode: c.code, name: c.name, rate: r?.rate ?? null, rateDate: r?.rateDate ?? null };
    }));
    return plain({ baseCurrency: baseCur, date: date.toISOString().slice(0, 10), rates });
  }

  /**
   * Saves a day's rates quoted against any currency, e.g. quote USD: { DJF: 178, INR: 92 } gives INR to base DJF = 178 / 92.
   * The base currency must be in the list unless it is the quote currency.
   */
  @Post('exchange-rates/day')
  @HttpCode(200)
  async saveDay(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'accounting.write');
    const input = parse(z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), quote: z.string().regex(/^[A-Z]{3}$/),
      rates: z.record(z.string().regex(/^[A-Z]{3}$/), rateS).refine((r) => Object.keys(r).length <= 200, 'Too many currencies'),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const baseCur = await baseCurrency(tx);
      let toBaseRates: Record<string, string>;
      try { toBaseRates = crossToBase(input.quote, baseCur, input.rates); } catch (e) { if (e instanceof BusinessError) throw bad(e.code, e.message); throw e; }
      const date = new Date(`${input.date}T00:00:00Z`);
      for (const [currencyCode, rate] of Object.entries(toBaseRates)) {
        await tx.exchangeRate.upsert({
          where: { currencyCode_rateDate: { currencyCode, rateDate: date } },
          create: { currencyCode, rateDate: date, rate, createdBy: uid(req) }, update: { rate, deletedAt: null, updatedBy: uid(req) },
        });
      }
      await audit(tx, req, 'EXCHANGE_RATES_DAY', 'exchange_rate', undefined, undefined, { ...input, toBase: toBaseRates });
      return { baseCurrency: baseCur, date: input.date, rates: toBaseRates };
    });
  }

  @Get('transfers')
  async transfers(@Req() req: AppRequest) {
    need(req, 'banking.read');
    return plain(await db(req).bankTransfer.findMany({
      include: { fromAccount: { select: { code: true, name: true } }, toAccount: { select: { code: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 300,
    }));
  }

  // ───────── Journals ─────────

  @Get('journals')
  async journals(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    need(req, 'accounting.read');
    const where: any = {};
    if (q.sourceType) where.sourceType = String(q.sourceType);
    if (q.sourceId) where.sourceId = id(q.sourceId);
    if (q.from || q.to) where.entryDate = { ...(q.from && { gte: new Date(q.from) }), ...(q.to && { lte: new Date(q.to) }) };
    return plain(await db(req).journalEntry.findMany({
      where, include: { lines: { include: { account: { select: { code: true, name: true } } } } }, orderBy: [{ entryDate: 'desc' }, { number: 'desc' }], take: 300,
    }));
  }

  @Get('journals/:id')
  async journal(@Req() req: AppRequest, @Param('id') jid: string) {
    need(req, 'accounting.read');
    const je = await db(req).journalEntry.findUnique({ where: { id: id(jid) }, include: { lines: { include: { account: { select: { code: true, name: true } } } } } });
    if (!je) throw notFound();
    return plain(je);
  }

  @Post('journals')
  async manualJournal(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'accounting.write');
    const input = parse(z.object({
      date: z.coerce.date(), memo: z.string().trim().min(2).max(500), opening: z.boolean().default(false),
      lines: z.array(z.object({
        accountId: z.string().uuid(), debit: num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount').default('0'),
        credit: num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount').default('0'), description: z.string().max(300).optional(),
      }).strict()).min(2).max(100),
    }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const base = await baseCurrency(tx);
      const ids = [...new Set(input.lines.map((l) => l.accountId))];
      if ((await tx.account.count({ where: { id: { in: ids }, deletedAt: null } })) !== ids.length) throw bad('INVALID_ACCOUNT', 'Unknown account');
      const je = await postJournal(tx, {
        date: input.date, memo: input.memo, sourceType: input.opening ? 'OPENING' : 'MANUAL', userId: uid(req),
        lines: input.lines.map((l) => ({
          accountId: l.accountId, debit: D(l.debit), credit: D(l.credit), currencyCode: base, fxAmount: D(l.debit).add(l.credit), rate: D(1), description: l.description,
        })),
      });
      await audit(tx, req, 'JOURNAL_POST', 'journal_entry', je.id, undefined, input);
      return plain(je);
    });
  }

  @Post('journals/:id/reverse')
  @HttpCode(200)
  async reverse(@Req() req: AppRequest, @Param('id') jid: string, @Body() body: unknown) {
    need(req, 'accounting.write');
    const { date } = parse(z.object({ date: z.coerce.date().optional() }).strict(), body ?? {});
    return db(req).$transaction(async (tx) => {
      const je = await tx.journalEntry.findUnique({ where: { id: id(jid) } });
      if (!je) throw notFound();
      if (!['MANUAL', 'OPENING'].includes(je.sourceType)) throw conflict('USE_SOURCE_DOCUMENT', 'Cancel the source document instead; it reverses its own entries');
      const rev = await reverseJournal(tx, je.id, date ?? todayUtc(), uid(req), `Reversal of ${je.number}`);
      await audit(tx, req, 'JOURNAL_REVERSE', 'journal_entry', je.id, undefined, { reversal: rev.number });
      return plain(rev);
    });
  }
}
