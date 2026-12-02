import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { D, toBase } from './accounting';
import { AuthGuard } from './auth';
import { audit, bad, conflict, db, has, id, moneyAccount, need, notFound, plain, postJournal, resolveRate, reverseJournal, todayUtc, uid, type TDb } from './erp-core';
import { generateRecurringInvoices } from './erp-docs';
import { approveExpenseData, createExpenseTx } from './erp-finance';
import { dueDates, iso, nextRepeat, periodLabel, proratedEntitlement, workingDays } from './planning';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const DAY = 86_400_000;
const num = (re: RegExp, msg: string) => z.union([z.string(), z.number()]).transform(String).refine((v) => re.test(v), msg);
const amount = num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount').refine((v) => Number(v) > 0, 'Amount must be positive');
const rateS = num(/^\d{1,10}(\.\d{1,8})?$/, 'Invalid rate');
const daysS = num(/^\d{1,3}(\.\d{1,2})?$/, 'Invalid number of days');
const optDate = z.preprocess((v) => (v === '' ? null : v), z.coerce.date().nullable()).optional();

const myEmployee = (req: AppRequest) =>
  db(req).employee.findFirst({ where: { userId: uid(req), deletedAt: null }, select: { id: true, firstName: true, lastName: true, hireDate: true } });

const names = async (tdb: TDb, ids: string[]) => {
  const rows = await tdb.employee.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, firstName: true, lastName: true, code: true } });
  return new Map(rows.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim()]));
};

// ═══════════════════ Recurring expenses & income ═══════════════════

/** Kinds of recurring entries the caller may see. */
const recurringKinds = (req: AppRequest) => [
  ...(has(req, 'expenses.read', 'expenses.write', 'expenses.approve') ? ['EXPENSE'] : []),
  ...(has(req, 'payments.read', 'payments.write') ? ['INCOME'] : []),
];

/**
 * Brings the dated occurrences in line with each schedule: creates the ones due up to a little ahead,
 * and drops still-pending ones that no longer match (schedule edited, paused or deleted). Idempotent.
 */
export async function syncOccurrences(tdb: TDb, kinds: string[]) {
  if (!kinds.length) return;
  const today = todayUtc();
  const entries = await tdb.recurringEntry.findMany({ where: { kind: { in: kinds } } });
  for (const e of entries) {
    if (e.deletedAt || e.status !== 'ACTIVE') {
      await tdb.recurringOccurrence.deleteMany({ where: { entryId: e.id, status: 'PENDING' } });
      continue;
    }
    const horizon = new Date(today.getTime() + Math.max(e.remindDays ?? 3, 35) * DAY);
    const dates = dueDates(e.startDate, e.frequency, horizon, e.endDate);
    await tdb.recurringOccurrence.deleteMany({ where: { entryId: e.id, status: 'PENDING', dueDate: { notIn: dates } } });
    if (dates.length) await tdb.recurringOccurrence.createMany({ data: dates.map((dueDate) => ({ entryId: e.id, dueDate })), skipDuplicates: true });
  }
}

const RecordBody = z.object({
  date: z.coerce.date().optional(),
  amount: amount.optional(),
  payAccountId: z.string().uuid().optional(),
  rate: rateS.optional(),
  note: z.string().trim().max(300).optional(),
  approve: z.boolean().optional(),
}).strict();

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class PlanningController {
  // ───────── Recurring: due & upcoming ─────────

  @Get('recurring/due')
  async due(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const kinds = recurringKinds(req);
    if (!kinds.length) need(req, 'expenses.read', 'payments.read');
    const tdb = db(req);
    await syncOccurrences(tdb, kinds);
    const status = q.status === 'DONE' ? { in: ['RECORDED', 'SKIPPED'] } : q.status === 'ALL' ? undefined : 'PENDING';
    const rows = await tdb.recurringOccurrence.findMany({
      where: { ...(status && { status }), entry: { kind: { in: kinds } } },
      include: { entry: true },
      orderBy: { dueDate: q.status === 'DONE' ? 'desc' : 'asc' }, take: 500,
    });
    const [sup, cli, acc] = await Promise.all([
      tdb.supplier.findMany({ where: { id: { in: rows.map((r) => r.entry.supplierId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      tdb.client.findMany({ where: { id: { in: rows.map((r) => r.entry.clientId).filter((x): x is string => !!x) } }, select: { id: true, legalName: true } }),
      tdb.account.findMany({ where: { id: { in: rows.flatMap((r) => [r.entry.accountId, r.entry.payAccountId]).filter((x): x is string => !!x) } }, select: { id: true, code: true, name: true } }),
    ]);
    const s = new Map(sup.map((x) => [x.id, x.name])); const c = new Map(cli.map((x) => [x.id, x.legalName])); const a = new Map(acc.map((x) => [x.id, `${x.code} · ${x.name}`]));
    const today = todayUtc().getTime();
    return plain(rows.map((r) => ({
      id: r.id, dueDate: r.dueDate, status: r.status, amount: r.amount, note: r.note, expenseId: r.expenseId, journalEntryId: r.journalEntryId, recordedAt: r.recordedAt,
      label: periodLabel(r.dueDate, r.entry.frequency),
      overdue: r.status === 'PENDING' && r.dueDate.getTime() < today,
      dueSoon: r.status === 'PENDING' && r.dueDate.getTime() <= today + (r.entry.remindDays ?? 3) * DAY,
      entry: {
        id: r.entry.id, kind: r.entry.kind, name: r.entry.name, amount: r.entry.amount, currencyCode: r.entry.currencyCode, frequency: r.entry.frequency,
        payAccountId: r.entry.payAccountId, party: r.entry.supplierId ? s.get(r.entry.supplierId) : r.entry.clientId ? c.get(r.entry.clientId) : null,
        account: a.get(r.entry.accountId), payAccount: r.entry.payAccountId ? a.get(r.entry.payAccountId) : null,
      },
    })));
  }

  /** Records one occurrence: an expense (for approval, or posted at once) or a posted income receipt. */
  @Post('recurring/due/:id/record')
  async record(@Req() req: AppRequest, @Param('id') oid: string, @Body() body: unknown) {
    const input = parse(RecordBody, body);
    return db(req).$transaction(async (tx) => {
      const occ = await tx.recurringOccurrence.findUnique({ where: { id: id(oid) }, include: { entry: true } });
      if (!occ || !recurringKinds(req).includes(occ.entry.kind)) throw notFound();
      const e = occ.entry;
      need(req, e.kind === 'EXPENSE' ? 'expenses.write' : 'payments.write');
      // Claim first so two clicks cannot record the same period twice.
      const claimed = await tx.recurringOccurrence.updateMany({ where: { id: occ.id, status: 'PENDING' }, data: { status: 'RECORDED' } });
      if (!claimed.count) throw conflict('ALREADY_DONE', 'This occurrence is already recorded or skipped');
      const amt = input.amount ?? (e.amount ? String(e.amount) : undefined);
      if (!amt) throw bad('AMOUNT_REQUIRED', 'Enter the amount for this period (this entry has a variable amount)');
      const payAccountId = input.payAccountId ?? e.payAccountId;
      if (!payAccountId) throw bad('ACCOUNT_REQUIRED', 'Choose the bank or cash account');
      const date = input.date ?? occ.dueDate;
      const text = `${e.name} — ${periodLabel(occ.dueDate, e.frequency)}${input.note ? ` (${input.note})` : ''}`.slice(0, 500);
      let link: { expenseId?: string; journalEntryId?: string };
      if (e.kind === 'EXPENSE') {
        const exp = await createExpenseTx(tx, req, {
          expenseDate: date, expenseAccountId: e.accountId, payAccountId, supplierId: e.supplierId, description: text,
          currencyCode: e.currencyCode, rate: input.rate, amount: amt,
        });
        if (input.approve) {
          need(req, 'expenses.approve');
          await tx.expense.update({ where: { id: exp.id }, data: await approveExpenseData(tx, req, exp) });
        }
        link = { expenseId: exp.id };
      } else {
        const income = await tx.account.findFirst({ where: { id: e.accountId, accountType: 'INCOME', deletedAt: null } });
        if (!income) throw bad('INVALID_ACCOUNT', 'The entry needs an income account');
        await moneyAccount(tx, payAccountId);
        const rate = await resolveRate(tx, e.currencyCode, input.rate);
        const fx = D(amt); const base = toBase(fx, rate);
        const common = { currencyCode: e.currencyCode, fxAmount: fx, rate, clientId: e.clientId };
        const je = await postJournal(tx, {
          date, memo: `Recurring income: ${text}`, sourceType: 'RECURRING', sourceId: occ.id, userId: uid(req),
          lines: [{ accountId: payAccountId, debit: base, ...common }, { accountId: income.id, credit: base, ...common }],
        });
        link = { journalEntryId: je.id };
      }
      const row = await tx.recurringOccurrence.update({
        where: { id: occ.id }, data: { amount: amt, note: input.note ?? null, recordedAt: new Date(), recordedBy: uid(req), ...link },
      });
      await audit(tx, req, `RECURRING_${e.kind}_RECORD`, 'recurring_entry', e.id, undefined, { name: text, amount: amt, currency: e.currencyCode });
      return plain(row);
    });
  }

  @Post('recurring/due/:id/skip')
  @HttpCode(200)
  async skip(@Req() req: AppRequest, @Param('id') oid: string, @Body() body: unknown) {
    const { note } = parse(z.object({ note: z.string().trim().max(300).optional() }).strict(), body ?? {});
    const tdb = db(req);
    const occ = await tdb.recurringOccurrence.findUnique({ where: { id: id(oid) }, include: { entry: true } });
    if (!occ || !recurringKinds(req).includes(occ.entry.kind)) throw notFound();
    need(req, occ.entry.kind === 'EXPENSE' ? 'expenses.write' : 'payments.write');
    const r = await tdb.recurringOccurrence.updateMany({ where: { id: occ.id, status: 'PENDING' }, data: { status: 'SKIPPED', note: note ?? null, recordedAt: new Date(), recordedBy: uid(req) } });
    if (!r.count) throw conflict('ALREADY_DONE', 'Only a pending occurrence can be skipped');
    await audit(tdb, req, 'RECURRING_SKIP', 'recurring_entry', occ.entryId, undefined, { name: `${occ.entry.name} — ${periodLabel(occ.dueDate, occ.entry.frequency)}` });
    return { ok: true };
  }

  /** Undo: a skipped period becomes pending again; a recorded one is reversed (income) or its expense rejected / cancelled. */
  @Post('recurring/due/:id/reopen')
  @HttpCode(200)
  async reopen(@Req() req: AppRequest, @Param('id') oid: string) {
    return db(req).$transaction(async (tx) => {
      const occ = await tx.recurringOccurrence.findUnique({ where: { id: id(oid) }, include: { entry: true } });
      if (!occ || !recurringKinds(req).includes(occ.entry.kind)) throw notFound();
      need(req, occ.entry.kind === 'EXPENSE' ? 'expenses.write' : 'payments.write');
      if (occ.status === 'PENDING') throw conflict('INVALID_STATUS', 'Already pending');
      if (occ.journalEntryId) {
        await reverseJournal(tx, occ.journalEntryId, todayUtc(), uid(req), `Undo recurring income ${occ.entry.name}`);
      }
      if (occ.expenseId) {
        const exp = await tx.expense.findUniqueOrThrow({ where: { id: occ.expenseId } });
        if (exp.status === 'PENDING') await tx.expense.update({ where: { id: exp.id }, data: { status: 'REJECTED', approvedBy: uid(req), approvedAt: new Date() } });
        else if (exp.status === 'APPROVED') {
          need(req, 'expenses.approve');
          await reverseJournal(tx, exp.journalEntryId!, todayUtc(), uid(req), `Cancel expense ${exp.number}`);
          await tx.expense.update({ where: { id: exp.id }, data: { status: 'CANCELLED' } });
        }
      }
      await tx.recurringOccurrence.update({ where: { id: occ.id }, data: { status: 'PENDING', amount: null, expenseId: null, journalEntryId: null, recordedAt: null, recordedBy: null, note: null } });
      await audit(tx, req, 'RECURRING_REOPEN', 'recurring_entry', occ.entryId, { status: occ.status }, { name: `${occ.entry.name} — ${periodLabel(occ.dueDate, occ.entry.frequency)}` });
      return { ok: true };
    });
  }

  // ───────── Tasks, meetings & reminders ─────────

  private async taskAccess(req: AppRequest, taskId: string) {
    const t = await db(req).task.findFirst({ where: { id: id(taskId), deletedAt: null } });
    if (!t) throw notFound();
    const me = await myEmployee(req);
    const manage = has(req, 'tasks.manage');
    const mine = t.createdBy === uid(req);
    const assigned = !!me && t.assigneeIds.includes(me.id);
    if (!manage && !mine && !assigned) throw notFound();
    return { t, me, canEdit: manage || mine };
  }

  private async checkAssignees(req: AppRequest, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!has(req, 'tasks.manage')) {
      const me = await myEmployee(req);
      if (unique.some((x) => x !== me?.id)) throw bad('ASSIGN_FORBIDDEN', 'You can only assign tasks to yourself');
    }
    if (unique.length && (await db(req).employee.count({ where: { id: { in: unique }, deletedAt: null } })) !== unique.length) {
      throw bad('INVALID_EMPLOYEE', 'Unknown employee');
    }
    return unique;
  }

  /** Employees the caller can assign: everyone with tasks.manage, otherwise only themselves. */
  // ───────── Notes (standalone, public or private) ─────────

  /** Notes visible to the caller: every public note, plus their own private ones. */
  @Get('notes')
  async notes(@Req() req: AppRequest) {
    need(req, 'notes.read');
    const tdb = db(req);
    const rows = await tdb.note.findMany({ where: { deletedAt: null, OR: [{ isPrivate: false }, { authorId: uid(req) }] }, orderBy: { createdAt: 'desc' }, take: 2000 });
    const emps = await tdb.employee.findMany({ where: { userId: { in: [...new Set(rows.map((r) => r.authorId))] } }, select: { userId: true, firstName: true, lastName: true } });
    const nm = new Map(emps.map((e) => [e.userId, `${e.firstName} ${e.lastName}`]));
    return plain(rows.map((r) => ({ id: r.id, body: r.body, isPrivate: r.isPrivate, createdAt: r.createdAt, updatedAt: r.updatedAt, authorName: nm.get(r.authorId) ?? '—', mine: r.authorId === uid(req) })));
  }

  @Post('notes')
  async createNote(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'notes.write');
    const d = parse(z.object({ body: z.string().trim().min(1).max(10000), isPrivate: z.boolean().default(true) }).strict(), body);
    const row = await db(req).note.create({ data: { body: d.body, isPrivate: d.isPrivate, authorId: uid(req) } });
    await audit(db(req), req, 'NOTE_CREATE', 'note', row.id, undefined, { isPrivate: row.isPrivate });
    return plain({ id: row.id });
  }

  @Patch('notes/:id')
  async updateNote(@Req() req: AppRequest, @Param('id') rid: string, @Body() body: unknown) {
    need(req, 'notes.write');
    const d = parse(z.object({ body: z.string().trim().min(1).max(10000).optional(), isPrivate: z.boolean().optional() }).strict(), body);
    const before = await db(req).note.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!before) throw notFound();
    if (before.authorId !== uid(req)) throw new ForbiddenException({ code: 'NOT_AUTHOR', message: 'You can only change your own notes' });
    await db(req).note.update({ where: { id: before.id }, data: d });
    return { ok: true };
  }

  @Delete('notes/:id')
  async deleteNote(@Req() req: AppRequest, @Param('id') rid: string) {
    need(req, 'notes.write');
    const before = await db(req).note.findFirst({ where: { id: id(rid), deletedAt: null } });
    if (!before) throw notFound();
    if (before.authorId !== uid(req) && !has(req, 'settings.manage')) throw new ForbiddenException({ code: 'NOT_AUTHOR', message: 'You can only delete your own notes' });
    await db(req).note.update({ where: { id: before.id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }

  @Get('tasks/people')
  async people(@Req() req: AppRequest) {
    const me = await myEmployee(req);
    if (!has(req, 'tasks.manage', 'leave.approve')) return me ? [{ id: me.id, label: `${me.firstName} ${me.lastName}`, me: true }] : [];
    const rows = await db(req).employee.findMany({ where: { deletedAt: null, status: 'ACTIVE' }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }], select: { id: true, firstName: true, lastName: true } });
    return rows.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}`, me: e.id === me?.id }));
  }

  @Get('tasks')
  async tasks(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const tdb = db(req);
    const me = await myEmployee(req);
    const all = q.scope === 'all' && has(req, 'tasks.manage');
    const where: any = { deletedAt: null };
    if (!all) where.OR = [{ createdBy: uid(req) }, ...(me ? [{ assigneeIds: { has: me.id } }] : [])];
    if (q.status === 'open') where.status = { in: ['OPEN', 'IN_PROGRESS'] };
    else if (q.status === 'done') where.status = { in: ['DONE', 'CANCELLED'] };
    if (q.kind && ['TASK', 'MEETING', 'REMINDER'].includes(q.kind)) where.kind = q.kind;
    if (q.assignee) where.assigneeIds = { has: id(q.assignee) };
    const rows = await tdb.task.findMany({ where, orderBy: [{ startAt: { sort: 'asc', nulls: 'last' } }, { dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], take: 500 });
    const emp = await names(tdb, rows.flatMap((t) => t.assigneeIds));
    const clients = await tdb.client.findMany({ where: { id: { in: rows.map((t) => t.clientId).filter((x): x is string => !!x) } }, select: { id: true, legalName: true } });
    const cl = new Map(clients.map((c) => [c.id, c.legalName]));
    return plain(rows.map((t) => ({
      ...t, assignees: t.assigneeIds.map((x) => ({ id: x, name: emp.get(x) ?? '?' })), client: t.clientId ? cl.get(t.clientId) ?? null : null,
      canEdit: has(req, 'tasks.manage') || t.createdBy === uid(req),
    })));
  }

  @Post('tasks')
  async createTask(@Req() req: AppRequest, @Body() body: unknown) {
    const input = parse(TaskBody, body);
    const assigneeIds = await this.checkAssignees(req, input.assigneeIds ?? []);
    checkTaskDates(input);
    const tdb = db(req);
    const row = await tdb.task.create({ data: { ...input, assigneeIds, createdBy: uid(req), updatedBy: uid(req) } });
    await audit(tdb, req, `TASK_CREATE`, 'task', row.id, undefined, { title: row.title, kind: row.kind });
    return plain(row);
  }

  @Patch('tasks/:id')
  async updateTask(@Req() req: AppRequest, @Param('id') tid: string, @Body() body: unknown) {
    const { t, canEdit } = await this.taskAccess(req, tid);
    if (!canEdit) throw bad('READ_ONLY', 'Only the organiser or a manager can edit this; you can update its status');
    const input = parse(TaskPatch, body);
    const data: any = { ...input, updatedBy: uid(req) };
    if (input.assigneeIds) data.assigneeIds = await this.checkAssignees(req, input.assigneeIds);
    checkTaskDates({ ...t, ...input });
    const row = await db(req).task.update({ where: { id: t.id }, data });
    await audit(db(req), req, 'TASK_UPDATE', 'task', t.id, undefined, { title: row.title });
    return plain(row);
  }

  @Post('tasks/:id/status')
  @HttpCode(200)
  async taskStatus(@Req() req: AppRequest, @Param('id') tid: string, @Body() body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']) }).strict(), body);
    const { t } = await this.taskAccess(req, tid);
    const tdb = db(req);
    const done = status === 'DONE';
    const row = await tdb.task.update({
      where: { id: t.id }, data: { status, completedAt: done ? new Date() : null, completedBy: done ? uid(req) : null, updatedBy: uid(req) },
    });
    let next: string | undefined;
    // A repeating task schedules its next occurrence when completed (once).
    if (done && t.status !== 'DONE' && t.repeat !== 'NONE') {
      const shift = (d: Date | null) => (d ? nextRepeat(d, t.repeat) : null);
      const n = await tdb.task.create({
        data: {
          kind: t.kind, title: t.title, description: t.description, priority: t.priority, startAt: shift(t.startAt), endAt: shift(t.endAt), dueAt: shift(t.dueAt),
          location: t.location, clientId: t.clientId, assigneeIds: t.assigneeIds, remindMinutes: t.remindMinutes, repeat: t.repeat, createdBy: t.createdBy, updatedBy: uid(req),
        },
      });
      next = n.id;
    }
    await audit(tdb, req, `TASK_${status === 'IN_PROGRESS' ? 'START' : status === 'OPEN' ? 'REOPEN' : status}`, 'task', t.id, { status: t.status }, { title: t.title });
    return plain({ ...row, nextId: next });
  }

  @Delete('tasks/:id')
  async deleteTask(@Req() req: AppRequest, @Param('id') tid: string) {
    const { t, canEdit } = await this.taskAccess(req, tid);
    if (!canEdit) throw bad('READ_ONLY', 'Only the organiser or a manager can delete this');
    await db(req).task.update({ where: { id: t.id }, data: { deletedAt: new Date(), updatedBy: uid(req) } });
    await audit(db(req), req, 'TASK_DELETE', 'task', t.id, { title: t.title }, undefined);
    return { ok: true };
  }

  // ───────── Notifications (top-bar bell) ─────────

  @Get('notifications')
  async notifications(@Req() req: AppRequest) {
    const tdb = db(req);
    await generateRecurringInvoices(tdb, req); // keeps recurring invoices on time while anyone is using the app
    const now = Date.now();
    const items: { type: string; id: string; title: string; when: Date | null; severity: 'info' | 'warn' | 'bad'; link: string }[] = [];
    const me = await myEmployee(req);
    const tasks = await tdb.task.findMany({
      where: {
        deletedAt: null, status: { in: ['OPEN', 'IN_PROGRESS'] }, OR: [{ createdBy: uid(req), assigneeIds: { isEmpty: true } }, ...(me ? [{ assigneeIds: { has: me.id } }] : [])],
        AND: [{ OR: [{ workOrderId: null }, { workOrder: { deletedAt: null, status: { in: ['OPEN', 'ASSIGNED', 'IN_PROGRESS'] } } }] }],
      },
      include: { workOrder: { select: { scheduledDate: true } } },
      take: 300,
    });
    for (const t of tasks) {
      // A work-order reminder follows the order's scheduled day (08:00 UTC+3) if it was rescheduled after assignment.
      const wd = t.workOrder?.scheduledDate;
      const at = wd ? new Date(wd.getTime() + 5 * 3_600_000) : t.startAt ?? t.dueAt;
      if (!at) continue;
      const remindAt = at.getTime() - (t.remindMinutes ?? 0) * 60_000;
      const startOfTomorrow = new Date(); startOfTomorrow.setHours(24, 0, 0, 0);
      if (remindAt <= now || at.getTime() < startOfTomorrow.getTime()) {
        const late = (wd ? at : t.dueAt ?? t.endAt ?? t.startAt)!.getTime() < now;
        items.push({ type: t.kind, id: t.id, title: t.title, when: at, severity: late ? 'bad' : 'warn', link: `tasks?id=${t.id}` });
      }
    }
    const kinds = recurringKinds(req);
    if (kinds.length) {
      await syncOccurrences(tdb, kinds);
      const due = await tdb.recurringOccurrence.findMany({ where: { status: 'PENDING', entry: { kind: { in: kinds } } }, include: { entry: true }, take: 300 });
      const today = todayUtc().getTime();
      for (const o of due) {
        if (o.dueDate.getTime() > today + (o.entry.remindDays ?? 3) * DAY) continue;
        items.push({
          type: `RECURRING_${o.entry.kind}`, id: o.id, title: `${o.entry.name} — ${periodLabel(o.dueDate, o.entry.frequency)}`, when: o.dueDate,
          severity: o.dueDate.getTime() < today ? 'bad' : 'warn', link: 'recurring?tab=entries',
        });
      }
    }
    if (has(req, 'leave.approve')) {
      const pending = await tdb.leaveRequest.findMany({ where: { status: 'PENDING', deletedAt: null }, include: { employee: { select: { firstName: true, lastName: true } } }, take: 100 });
      for (const l of pending) {
        items.push({ type: 'LEAVE_APPROVAL', id: l.id, title: `${l.employee.firstName} ${l.employee.lastName}: ${l.leaveType} ${iso(l.startDate)} → ${iso(l.endDate)}`, when: l.startDate, severity: 'info', link: 'leave' });
      }
    }
    items.sort((a, b) => (a.when?.getTime() ?? 0) - (b.when?.getTime() ?? 0));
    // Per-user state: snoozed items stay hidden until the snooze ends (then they come back unread); seen items are not counted.
    const states = new Map((await tdb.notificationState.findMany({ where: { userId: uid(req), itemKey: { in: items.map((i) => `${i.type}:${i.id}`) } } })).map((s) => [s.itemKey, s]));
    const visible = items.map((i) => {
      const key = `${i.type}:${i.id}`;
      const s = states.get(key);
      const snoozed = !!s?.snoozedUntil && s.snoozedUntil.getTime() > now;
      const seen = !!s?.seenAt; // a snooze clears it, so the item returns unread
      // ringKey changes after a snooze, so the device rings again when it ends.
      return { ...i, key, seen, snoozed, ringKey: s?.snoozedUntil ? `${key}@${s.snoozedUntil.getTime()}` : key };
    }).filter((i) => !i.snoozed);
    return plain({ count: visible.filter((i) => !i.seen).length, items: visible.slice(0, 50) });
  }

  /** Marks bell items as seen for the current user (no longer counted as unread). */
  @Post('notifications/seen')
  @HttpCode(200)
  async seen(@Req() req: AppRequest, @Body() body: unknown) {
    const { keys } = parse(z.object({ keys: z.array(NotifKey).min(1).max(100) }).strict(), body);
    const at = new Date();
    await db(req).$transaction(keys.map((itemKey) => db(req).notificationState.upsert({
      where: { userId_itemKey: { userId: uid(req), itemKey } }, create: { userId: uid(req), itemKey, seenAt: at }, update: { seenAt: at },
    })));
    return { ok: true };
  }

  /** Hides a bell item until the given time; it then comes back as unread and rings again. */
  @Post('notifications/snooze')
  @HttpCode(200)
  async snooze(@Req() req: AppRequest, @Body() body: unknown) {
    const { key, until } = parse(z.object({ key: NotifKey, until: z.coerce.date() }).strict(), body);
    const now = Date.now();
    if (until.getTime() <= now || until.getTime() > now + 31 * 86_400_000) throw bad('INVALID_SNOOZE', 'Snooze to a time within the next 31 days');
    await db(req).notificationState.upsert({
      where: { userId_itemKey: { userId: uid(req), itemKey: key } }, create: { userId: uid(req), itemKey: key, snoozedUntil: until }, update: { snoozedUntil: until, seenAt: null },
    });
    return { ok: true, until };
  }

  // ═══════════════════ Leave management ═══════════════════

  private async leaveContext(tdb: TDb) {
    const company = await tdb.companyProfile.findFirst({ select: { weekendDays: true } });
    return { weekend: company?.weekendDays?.length ? company.weekendDays : [5] };
  }

  private async countDays(tdb: TDb, start: Date, end: Date, halfDay: boolean) {
    const { weekend } = await this.leaveContext(tdb);
    const hol = await tdb.publicHoliday.findMany({ where: { deletedAt: null, holidayDate: { gte: start, lte: end } }, select: { holidayDate: true } });
    return workingDays(start, end, weekend, hol.map((h) => h.holidayDate), halfDay);
  }

  /** Per employee and balance-tracked leave type: entitled, carried over, taken, pending, remaining. */
  private async balances(tdb: TDb, year: number, employeeIds?: string[]) {
    const [types, employees] = await Promise.all([
      tdb.leaveType.findMany({ where: { tracksBalance: true, deletedAt: null, isActive: true }, orderBy: { code: 'asc' } }),
      tdb.employee.findMany({
        where: { deletedAt: null, ...(employeeIds ? { id: { in: employeeIds } } : { status: 'ACTIVE' }) },
        select: { id: true, code: true, firstName: true, lastName: true, hireDate: true }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
    ]);
    const ids = employees.map((e) => e.id);
    const [ents, reqs] = await Promise.all([
      tdb.leaveEntitlement.findMany({ where: { year, employeeId: { in: ids } } }),
      tdb.leaveRequest.findMany({
        where: { employeeId: { in: ids }, deletedAt: null, status: { in: ['PENDING', 'APPROVED'] }, startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
        select: { employeeId: true, leaveType: true, status: true, days: true },
      }),
    ]);
    return employees.map((e) => ({
      employee: { id: e.id, code: e.code, name: `${e.firstName} ${e.lastName}`, hireDate: e.hireDate },
      types: types.map((t) => {
        const row = ents.find((x) => x.employeeId === e.id && x.leaveType === t.code);
        const entitled = row ? Number(row.days) : proratedEntitlement(Number(t.annualDays), year, e.hireDate);
        const carried = row ? Number(row.carriedOver) : 0;
        const sum = (st: string) => reqs.filter((r) => r.employeeId === e.id && r.leaveType === t.code && r.status === st).reduce((s, r) => s + Number(r.days ?? 0), 0);
        const taken = sum('APPROVED'); const pending = sum('PENDING');
        return { code: t.code, name: t.name, entitled, carried, taken, pending, remaining: entitled + carried - taken, custom: !!row, maxCarryOver: t.maxCarryOver };
      }),
    }));
  }

  private async remainingFor(tdb: TDb, employeeId: string, code: string, year: number) {
    const [b] = await this.balances(tdb, year, [employeeId]);
    return b?.types.find((t) => t.code === code);
  }

  @Get('leave/settings')
  async leaveSettings(@Req() req: AppRequest) {
    const { weekend } = await this.leaveContext(db(req));
    const types = await db(req).leaveType.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { code: 'asc' } });
    const me = await myEmployee(req);
    return plain({ weekendDays: weekend, types, canApprove: has(req, 'leave.approve'), myEmployee: me });
  }

  @Put('leave/settings')
  async saveLeaveSettings(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'leave.approve', 'settings.manage');
    const { weekendDays } = parse(z.object({ weekendDays: z.array(z.number().int().min(1).max(7)).max(6) }).strict(), body);
    const tdb = db(req);
    const c = await tdb.companyProfile.findFirstOrThrow();
    await tdb.companyProfile.update({ where: { id: c.id }, data: { weekendDays: [...new Set(weekendDays)].sort() } });
    await audit(tdb, req, 'LEAVE_SETTINGS', 'company_profile', c.id, { weekendDays: c.weekendDays }, { weekendDays });
    return { weekendDays };
  }

  /** Working days a request would use (for the form preview). */
  @Get('leave/count')
  async leaveCount(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const p = parse(z.object({ start: z.coerce.date(), end: z.coerce.date(), halfDay: z.enum(['true', 'false']).optional() }).strict(), q);
    return { days: await this.countDays(db(req), p.start, p.end, p.halfDay === 'true') };
  }

  @Get('leave/balances')
  async leaveBalances(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const year = q.year ? Number(q.year) : new Date().getUTCFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw bad('INVALID_YEAR', 'Invalid year');
    if (has(req, 'leave.approve')) return plain(await this.balances(db(req), year));
    const me = await myEmployee(req);
    return plain(me ? await this.balances(db(req), year, [me.id]) : []);
  }

  @Get('leave/requests')
  async leaveRequests(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const tdb = db(req);
    const where: any = { deletedAt: null };
    if (!has(req, 'leave.approve')) {
      const me = await myEmployee(req);
      if (!me) return [];
      where.employeeId = me.id;
    } else if (q.employeeId) where.employeeId = id(q.employeeId);
    if (q.status) where.status = q.status;
    if (q.year) where.startDate = { gte: new Date(Date.UTC(Number(q.year), 0, 1)), lt: new Date(Date.UTC(Number(q.year) + 1, 0, 1)) };
    if (q.month && /^\d{4}-\d{2}$/.test(q.month)) {
      const [y, m] = q.month.split('-').map(Number);
      where.startDate = { lt: new Date(Date.UTC(y, m, 1)) };
      where.endDate = { gte: new Date(Date.UTC(y, m - 1, 1)) };
    }
    const rows = await tdb.leaveRequest.findMany({
      where, include: { employee: { select: { id: true, code: true, firstName: true, lastName: true } } }, orderBy: { startDate: 'desc' }, take: 500,
    });
    return plain(rows);
  }

  @Post('leave/requests')
  async requestLeave(@Req() req: AppRequest, @Body() body: unknown) {
    const input = parse(z.object({
      employeeId: z.string().uuid().optional(), leaveType: z.string().trim().min(1).max(30), startDate: z.coerce.date(), endDate: z.coerce.date(),
      halfDay: z.boolean().default(false), reason: z.string().trim().max(1000).optional(),
    }).strict(), body);
    const tdb = db(req);
    const me = await myEmployee(req);
    const employeeId = input.employeeId ?? me?.id;
    if (!employeeId) throw bad('NO_EMPLOYEE', 'Your login is not linked to an employee record');
    if (employeeId !== me?.id) need(req, 'leave.approve');
    if (input.endDate < input.startDate) throw bad('INVALID_DATES', 'The end date is before the start date');
    if (input.startDate.getUTCFullYear() !== input.endDate.getUTCFullYear()) throw bad('SPANS_YEARS', 'Split a request that crosses into the next year into two requests');
    const type = await tdb.leaveType.findFirst({ where: { code: input.leaveType, deletedAt: null, isActive: true } });
    if (!type) throw bad('INVALID_TYPE', 'Unknown leave type');
    const emp = await tdb.employee.findFirst({ where: { id: employeeId, deletedAt: null } });
    if (!emp) throw notFound();
    const days = await this.countDays(tdb, input.startDate, input.endDate, input.halfDay);
    if (days <= 0) throw bad('NO_WORKING_DAYS', 'These dates contain no working days (weekly rest days and public holidays are not counted)');
    const overlap = await tdb.leaveRequest.findFirst({
      where: { employeeId, deletedAt: null, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: input.endDate }, endDate: { gte: input.startDate } },
    });
    if (overlap) throw conflict('OVERLAP', `Overlaps another request (${iso(overlap.startDate)} → ${iso(overlap.endDate)})`);
    if (type.tracksBalance) {
      const b = await this.remainingFor(tdb, employeeId, type.code, input.startDate.getUTCFullYear());
      const available = (b?.remaining ?? 0) - (b?.pending ?? 0);
      if (days > available) throw bad('INSUFFICIENT_BALANCE', `Only ${available} day(s) of ${type.name} available (${days} requested)`);
    }
    const row = await tdb.leaveRequest.create({
      data: { employeeId, leaveType: type.code, startDate: input.startDate, endDate: input.endDate, halfDay: input.halfDay, days, reason: input.reason, createdBy: uid(req) },
    });
    await audit(tdb, req, 'LEAVE_REQUEST', 'leave_request', row.id, undefined, { name: `${emp.firstName} ${emp.lastName}`, type: type.code, days });
    return plain(row);
  }

  @Post('leave/requests/:id/:action')
  @HttpCode(200)
  async decideLeave(@Req() req: AppRequest, @Param('id') rid: string, @Param('action') action: string, @Body() body: unknown) {
    const { note } = parse(z.object({ note: z.string().trim().max(300).optional() }).strict(), body ?? {});
    const tdb = db(req);
    const r = await tdb.leaveRequest.findFirst({ where: { id: id(rid), deletedAt: null }, include: { employee: true } });
    if (!r) throw notFound();
    const me = await myEmployee(req);
    const own = r.employeeId === me?.id || r.createdBy === uid(req);
    let data: any;
    if (action === 'approve' || action === 'reject') {
      need(req, 'leave.approve');
      if (r.status !== 'PENDING') throw conflict('INVALID_STATUS', `This request is ${r.status.toLowerCase()}`);
      if (r.employeeId === me?.id && !has(req, 'roles.manage')) throw conflict('SELF_APPROVAL', 'Someone else must decide on your own leave');
      if (action === 'approve') {
        const type = await tdb.leaveType.findFirst({ where: { code: r.leaveType } });
        if (type?.tracksBalance) {
          const b = await this.remainingFor(tdb, r.employeeId, r.leaveType, r.startDate.getUTCFullYear());
          if (Number(r.days ?? 0) > (b?.remaining ?? 0)) throw conflict('INSUFFICIENT_BALANCE', `Only ${b?.remaining ?? 0} day(s) left`);
        }
      }
      data = { status: action === 'approve' ? 'APPROVED' : 'REJECTED', decidedBy: uid(req), decidedAt: new Date(), decisionNote: note ?? null };
    } else if (action === 'cancel') {
      if (r.status === 'PENDING' ? !own && !has(req, 'leave.approve') : r.status === 'APPROVED' ? !has(req, 'leave.approve') : true) {
        throw conflict('INVALID_STATUS', r.status === 'APPROVED' ? 'Ask a manager to cancel approved leave' : `This request is ${r.status.toLowerCase()}`);
      }
      data = { status: 'CANCELLED', decidedBy: uid(req), decidedAt: new Date(), decisionNote: note ?? null };
    } else throw notFound();
    const row = await tdb.leaveRequest.update({ where: { id: r.id }, data });
    await audit(tdb, req, `LEAVE_${data.status}`, 'leave_request', r.id, { status: r.status }, { name: `${r.employee.firstName} ${r.employee.lastName}`, days: r.days });
    return plain(row);
  }

  @Put('leave/entitlements')
  async setEntitlement(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'leave.approve');
    const input = parse(z.object({
      employeeId: z.string().uuid(), year: z.number().int().min(2000).max(2100), leaveType: z.string().max(30),
      days: daysS, carriedOver: daysS.default('0'), note: z.string().trim().max(300).optional(),
    }).strict(), body);
    const tdb = db(req);
    if (!(await tdb.leaveType.findFirst({ where: { code: input.leaveType, tracksBalance: true, deletedAt: null } }))) throw bad('INVALID_TYPE', 'Unknown balance-tracked leave type');
    const key = { employeeId_year_leaveType: { employeeId: input.employeeId, year: input.year, leaveType: input.leaveType } };
    const data = { days: input.days, carriedOver: input.carriedOver, note: input.note ?? null, updatedBy: uid(req) };
    const row = await tdb.leaveEntitlement.upsert({ where: key, update: data, create: { employeeId: input.employeeId, year: input.year, leaveType: input.leaveType, ...data } });
    await audit(tdb, req, 'LEAVE_ENTITLEMENT', 'leave_entitlement', row.id, undefined, input);
    return plain(row);
  }

  /** Moves each employee's unused days of `year` into `year + 1`, within the leave type's carry-over cap. */
  @Post('leave/carry-over')
  @HttpCode(200)
  async carryOver(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'leave.approve');
    const { year } = parse(z.object({ year: z.number().int().min(2000).max(2099) }).strict(), body);
    const tdb = db(req);
    const rows = await this.balances(tdb, year);
    const next = await this.balances(tdb, year + 1, rows.map((r) => r.employee.id));
    let n = 0;
    for (const r of rows) {
      for (const t of r.types) {
        const cap = t.maxCarryOver === null ? Infinity : Number(t.maxCarryOver);
        const carried = Math.max(0, Math.min(cap, t.remaining));
        const nextDays = next.find((x) => x.employee.id === r.employee.id)!.types.find((x) => x.code === t.code)!.entitled;
        const key = { employeeId_year_leaveType: { employeeId: r.employee.id, year: year + 1, leaveType: t.code } };
        await tdb.leaveEntitlement.upsert({
          where: key, update: { carriedOver: carried, updatedBy: uid(req) },
          create: { employeeId: r.employee.id, year: year + 1, leaveType: t.code, days: nextDays, carriedOver: carried, updatedBy: uid(req) },
        });
        n++;
      }
    }
    await audit(tdb, req, 'LEAVE_CARRY_OVER', 'leave_entitlement', undefined, undefined, { name: `${year} → ${year + 1}`, rows: n });
    return { updated: n };
  }
}

const NotifKey = z.string().regex(/^[A-Z_]{2,40}:[0-9a-f-]{36}$/, 'Invalid item');
const TaskFields = z.object({
  kind: z.enum(['TASK', 'MEETING', 'REMINDER']),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000).nullable(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
  startAt: optDate, endAt: optDate, dueAt: optDate,
  location: z.string().trim().max(300).nullable(),
  clientId: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable()),
  assigneeIds: z.array(z.string().uuid()).max(50),
  remindMinutes: z.number().int().min(0).max(43200).nullable(),
  repeat: z.enum(['NONE', 'DAILY', 'WEEKLY', 'MONTHLY']),
}).strict();
/** Edits change only the fields sent. */
const TaskPatch = TaskFields.partial();
/** New tasks get sensible defaults. */
const TaskBody = TaskPatch.extend({
  kind: TaskFields.shape.kind.default('TASK'), title: TaskFields.shape.title,
  priority: TaskFields.shape.priority.default('NORMAL'), repeat: TaskFields.shape.repeat.default('NONE'),
});

function checkTaskDates(t: { kind?: string; startAt?: Date | null; endAt?: Date | null }) {
  if (t.kind === 'MEETING' && !t.startAt) throw bad('START_REQUIRED', 'A meeting needs a start date and time');
  if (t.startAt && t.endAt && t.endAt < t.startAt) throw bad('INVALID_DATES', 'The end is before the start');
}
