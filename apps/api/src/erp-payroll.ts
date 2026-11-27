import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BusinessError, D, Dec, ZERO } from './accounting';
import { AuthGuard } from './auth';
import {
  audit, bad, baseCurrency, conflict, db, has, id, moneyAccount, need, notFound, plain, postJournal, reverseJournal, systemAccount, uid, type TDb, type Tx,
} from './erp-core';
import { computePay, NO_INPUTS, type Bracket, type PayRules } from './payroll';
import { EMPLOYMENT_TYPES, UNSALARIED } from './resources';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const num = (re: RegExp, msg: string) => z.union([z.string(), z.number()]).transform(String).refine((v) => re.test(v), msg);
const money0 = num(/^\d{1,14}(\.\d{1,4})?$/, 'Invalid amount');
const money = money0.refine((v) => Number(v) > 0, 'Amount must be positive');
const PERIOD = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM');
const DECLARATIONS = ['DECLARED', 'UNDECLARED', 'FIXED'] as const;

const InputRow = z.object({
  employeeId: z.string().uuid(),
  absentDays: num(/^\d{1,2}(\.\d{1,2})?$/, 'Invalid days').refine((v) => Number(v) <= 31, 'At most 31 days').default('0'),
  lateMinutes: z.coerce.number().int().min(0).max(100_000).default(0),
  advance: money0.default('0'), bonus: money0.default('0'), otherDeduction: money0.default('0'),
  notes: z.string().trim().max(300).nullish(),
}).strict();

const sum = (rows: any[], k: string) => rows.reduce((s: Dec, r) => s.add(r[k] ?? 0), ZERO);
const totals = (slips: any[]) => ({
  headcount: slips.length, gross: sum(slips, 'gross'), cnss: sum(slips, 'cnss'), its: sum(slips, 'its'), advance: sum(slips, 'advance'),
  net: sum(slips, 'net'), bonus: sum(slips, 'bonus'), netBonus: sum(slips, 'netBonus'), totalCost: sum(slips, 'totalCost'),
});
const EMP = { select: { code: true, firstName: true, lastName: true } } as const;

async function payRules(tx: Tx | TDb): Promise<PayRules> {
  const c = await tx.companyProfile.findFirst();
  return { daysPerMonth: c?.payrollDaysPerMonth ?? 30, lateRatePerMinute: c?.lateRatePerMinute ?? ZERO, lateRounding: c?.lateRounding ?? ZERO };
}
const brackets = (tx: Tx): Promise<Bracket[]> => tx.itsBracket.findMany({ where: { deletedAt: null }, orderBy: { lowerBound: 'asc' } });

/** Payslip figures for one employee from their current salary data and that month's inputs. */
function slipData(e: any, input: any | null, r: PayRules, b: Bracket[]) {
  const base = D(e.monthlySalary ?? 0);
  try {
    const p = computePay(
      { base, seniority: D(e.seniorityAmount), cnss: D(e.cnssAmount), declaration: e.declaration },
      input ? { absentDays: D(input.absentDays), lateMinutes: input.lateMinutes, advance: D(input.advance), bonus: D(input.bonus), otherDeduction: D(input.otherDeduction) } : NO_INPUTS,
      r, b,
    );
    return { basic: base, branchId: e.branchId, declaration: e.declaration, ...p };
  } catch (err) {
    if (err instanceof BusinessError) throw conflict(err.code, `${e.firstName} ${e.lastName}: ${err.message}`);
    throw err;
  }
}

/** Recomputes the draft payslips of a month (optionally only some employees) after inputs or salaries change. */
async function recompute(tx: Tx, period: string, employeeIds?: string[]) {
  const slips = await tx.payslip.findMany({
    where: { run: { period, status: 'DRAFT' }, ...(employeeIds && { employeeId: { in: employeeIds } }) }, include: { employee: true },
  });
  if (!slips.length) return;
  const [r, b] = [await payRules(tx), await brackets(tx)];
  const inputs = new Map((await tx.payrollInput.findMany({ where: { period, employeeId: { in: slips.map((s) => s.employeeId) } } })).map((i) => [i.employeeId, i]));
  for (const s of slips) await tx.payslip.update({ where: { id: s.id }, data: slipData(s.employee, inputs.get(s.employeeId) ?? null, r, b) });
}

/** Employees whose payroll for the month is already approved: their inputs are frozen. */
async function lockedEmployees(tx: Tx | TDb, period: string) {
  const rows = await tx.payslip.findMany({ where: { run: { period, status: { not: 'DRAFT' } } }, select: { employeeId: true } });
  return new Set(rows.map((r) => r.employeeId));
}

@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class PayrollController {
  private needPayroll(req: AppRequest, write = false) {
    need(req, write ? 'payroll.write' : 'payroll.read');
    need(req, 'salaries.read');
  }

  // ───────── Rules ─────────

  @Get('payroll/settings')
  async settings(@Req() req: AppRequest) {
    this.needPayroll(req);
    return plain(await payRules(db(req)));
  }

  @Put('payroll/settings')
  async saveSettings(@Req() req: AppRequest, @Body() body: unknown) {
    this.needPayroll(req, true);
    const s = parse(z.object({
      daysPerMonth: z.coerce.number().int().min(1).max(31), lateRatePerMinute: money0, lateRounding: money0,
    }).strict(), body);
    const c = await db(req).companyProfile.findFirst();
    if (!c) throw notFound();
    await db(req).$transaction(async (tx) => {
      await tx.companyProfile.update({ where: { id: c.id }, data: { payrollDaysPerMonth: s.daysPerMonth, lateRatePerMinute: s.lateRatePerMinute, lateRounding: s.lateRounding } });
      await audit(tx, req, 'PAYROLL_SETTINGS_UPDATE', 'company_profile', c.id, undefined, s);
    });
    return plain(await payRules(db(req)));
  }

  // ───────── Employees directory & import ─────────

  @Get('employees/directory')
  async directory(@Req() req: AppRequest) {
    need(req, 'employees.read');
    const rows = await db(req).employee.findMany({
      where: { deletedAt: null }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      include: { branch: { select: { id: true, code: true, name: true } }, designation: { select: { name: true } }, department: { select: { name: true } } },
    });
    const pay = has(req, 'salaries.read');
    return plain(rows.map(({ monthlySalary, hourlyCost, seniorityAmount, cnssAmount, declaration, ...e }) => ({
      ...e, ...(pay && { monthlySalary, hourlyCost, seniorityAmount, cnssAmount, declaration }),
    })));
  }

  /** Creates or updates employees by code from a spreadsheet; all rows or none. */
  @Post('employees/import')
  @HttpCode(200)
  async importEmployees(@Req() req: AppRequest, @Body() body: unknown) {
    need(req, 'employees.write');
    const opt = z.string().trim().max(200).nullish().transform((v) => v || null);
    const { rows } = parse(z.object({
      rows: z.array(z.object({
        code: z.string().trim().min(1).max(40), firstName: z.string().trim().min(1).max(100), lastName: z.string().trim().max(100).nullish(),
        branch: opt, department: opt, designation: opt, phone: opt, email: z.string().trim().email().max(320).nullish().or(z.literal('')),
        hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Hire date must be YYYY-MM-DD').nullish().or(z.literal('')),
        declaration: z.enum(DECLARATIONS).nullish().or(z.literal('')), status: z.enum(['ACTIVE', 'INACTIVE']).nullish().or(z.literal('')),
        monthlySalary: money0.nullish().or(z.literal('')), seniorityAmount: money0.nullish().or(z.literal('')), cnssAmount: money0.nullish().or(z.literal('')),
        employmentType: z.enum(EMPLOYMENT_TYPES as [string, ...string[]]).nullish().or(z.literal('')), contractEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/,'Contract end must be YYYY-MM-DD').nullish().or(z.literal('')),
      }).strict()).min(1).max(2000),
    }).strict(), body);
    const salaries = rows.some((r) => r.monthlySalary || r.seniorityAmount || r.cnssAmount || r.declaration);
    if (salaries) need(req, 'salaries.read');
    return db(req).$transaction(async (tx) => {
      const branches = await tx.branch.findMany({ where: { deletedAt: null } });
      const named = async (model: 'department' | 'designation', name: string | null) => {
        if (!name) return null;
        const d = tx[model] as any;
        const found = await d.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, deletedAt: null } });
        return (found ?? await d.create({ data: { name, createdBy: uid(req) } })).id as string;
      };
      let created = 0; let updated = 0;
      for (const [i, r] of rows.entries()) {
        let branchId: string | null = null;
        if (r.branch) {
          const k = r.branch.toLowerCase();
          const b = branches.find((x) => x.code.toLowerCase() === k || x.name.toLowerCase() === k);
          if (!b) throw bad('UNKNOWN_BRANCH', `Row ${i + 2}: unknown branch "${r.branch}"`);
          branchId = b.id;
        }
        const data = {
          firstName: r.firstName, lastName: r.lastName ?? '', branchId, phone: r.phone, email: r.email || null,
          departmentId: await named('department', r.department), designationId: await named('designation', r.designation),
          ...(r.hireDate && { hireDate: new Date(`${r.hireDate}T00:00:00Z`) }), ...(r.status && { status: r.status }),
          ...(r.employmentType && { employmentType: r.employmentType }), ...(r.contractEnd && { contractEnd: new Date(`${r.contractEnd}T00:00:00Z`) }),
          ...(r.declaration && { declaration: r.declaration }), ...(r.monthlySalary && { monthlySalary: r.monthlySalary }),
          ...(r.seniorityAmount && { seniorityAmount: r.seniorityAmount }), ...(r.cnssAmount && { cnssAmount: r.cnssAmount }),
        };
        const existing = await tx.employee.findUnique({ where: { code: r.code } });
        if (existing) { await tx.employee.update({ where: { id: existing.id }, data: { ...data, deletedAt: null, updatedBy: uid(req) } }); updated++; }
        else { await tx.employee.create({ data: { code: r.code, ...data, createdBy: uid(req) } }); created++; }
      }
      await audit(tx, req, 'EMPLOYEES_IMPORT', 'employee', undefined, undefined, { created, updated });
      return { created, updated };
    }, { timeout: 60_000 });
  }

  // ───────── Monthly inputs ─────────

  @Get('payroll/inputs')
  async inputs(@Req() req: AppRequest, @Query('period') p: string) {
    this.needPayroll(req);
    const period = parse(PERIOD, p);
    const tdb = db(req);
    const [emps, rows, locked] = await Promise.all([
      tdb.employee.findMany({ where: { deletedAt: null, status: 'ACTIVE', employmentType: { notIn: UNSALARIED } }, orderBy: { code: 'asc' }, include: { branch: { select: { name: true } } } }),
      tdb.payrollInput.findMany({ where: { period } }),
      lockedEmployees(tdb, period),
    ]);
    const byEmp = new Map(rows.map((r) => [r.employeeId, r]));
    return plain(emps.map((e) => ({
      employeeId: e.id, code: e.code, name: `${e.firstName} ${e.lastName}`.trim(), branch: e.branch?.name ?? null, locked: locked.has(e.id),
      input: byEmp.get(e.id) ?? null,
    })));
  }

  @Put('payroll/inputs')
  async saveInputs(@Req() req: AppRequest, @Body() body: unknown) {
    this.needPayroll(req, true);
    const { period, rows } = parse(z.object({ period: PERIOD, rows: z.array(InputRow).min(1).max(2000) }).strict(), body);
    if (new Set(rows.map((r) => r.employeeId)).size !== rows.length) throw bad('DUPLICATE_EMPLOYEE', 'Each employee can appear once');
    return db(req).$transaction(async (tx) => {
      const locked = await lockedEmployees(tx, period);
      const ids = rows.map((r) => r.employeeId);
      const known = await tx.employee.count({ where: { id: { in: ids }, deletedAt: null } });
      if (known !== ids.length) throw bad('UNKNOWN_EMPLOYEE', 'Unknown employee');
      if (rows.some((r) => locked.has(r.employeeId))) throw conflict('PAYROLL_APPROVED', `Payroll for ${period} is already approved for some of these employees`);
      for (const r of rows) {
        const data = { absentDays: r.absentDays, lateMinutes: r.lateMinutes, advance: r.advance, bonus: r.bonus, otherDeduction: r.otherDeduction, notes: r.notes ?? null, updatedBy: uid(req) };
        await tx.payrollInput.upsert({ where: { employeeId_period: { employeeId: r.employeeId, period } }, create: { employeeId: r.employeeId, period, ...data }, update: data });
      }
      await recompute(tx, period, ids);
      await audit(tx, req, 'PAYROLL_INPUTS_SAVE', 'payroll_input', undefined, undefined, { period, rows: rows.length });
      return { saved: rows.length };
    }, { timeout: 60_000 });
  }

  @Delete('payroll/inputs/:id')
  async deleteInput(@Req() req: AppRequest, @Param('id') iid: string) {
    this.needPayroll(req, true);
    return db(req).$transaction(async (tx) => {
      const row = await tx.payrollInput.findUnique({ where: { id: id(iid) } });
      if (!row) throw notFound();
      if ((await lockedEmployees(tx, row.period)).has(row.employeeId)) throw conflict('PAYROLL_APPROVED', `Payroll for ${row.period} is already approved`);
      await tx.payrollInput.delete({ where: { id: row.id } });
      await recompute(tx, row.period, [row.employeeId]);
      await audit(tx, req, 'PAYROLL_INPUT_DELETE', 'payroll_input', row.id, row);
      return { ok: true };
    });
  }

  // ───────── Runs ─────────

  @Post('payroll/runs')
  async createRun(@Req() req: AppRequest, @Body() body: unknown) {
    this.needPayroll(req, true);
    const { period, branchId } = parse(z.object({ period: PERIOD, branchId: z.string().uuid().nullish() }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const branch = branchId ? await tx.branch.findFirst({ where: { id: branchId, deletedAt: null } }) : null;
      if (branchId && !branch) throw bad('INVALID_BRANCH', 'Unknown branch');
      const reference = `PAY-${period}-${branch ? branch.code.toUpperCase() : 'ALL'}`;
      if (await tx.payrollRun.findUnique({ where: { reference } })) throw conflict('RUN_EXISTS', `${reference} already exists`);
      const taken = (await tx.payslip.findMany({ where: { run: { period } }, select: { employeeId: true } })).map((s) => s.employeeId);
      const emps = await tx.employee.findMany({
        where: { status: 'ACTIVE', deletedAt: null, monthlySalary: { gt: 0 }, employmentType: { notIn: UNSALARIED }, ...(branchId && { branchId }), id: { notIn: taken } }, orderBy: { code: 'asc' },
      });
      if (!emps.length) throw bad('NO_EMPLOYEES', taken.length ? `Everyone is already in another ${period} payroll` : 'No active employees with a base salary');
      const [r, b] = [await payRules(tx), await brackets(tx)];
      const inputs = new Map((await tx.payrollInput.findMany({ where: { period, employeeId: { in: emps.map((e) => e.id) } } })).map((i) => [i.employeeId, i]));
      const run = await tx.payrollRun.create({ data: { period, reference, branchId: branch?.id ?? null, createdBy: uid(req) } });
      for (const e of emps) await tx.payslip.create({ data: { runId: run.id, employeeId: e.id, ...slipData(e, inputs.get(e.id) ?? null, r, b) } });
      await audit(tx, req, 'PAYROLL_CREATE', 'payroll_run', run.id, undefined, { reference, employees: emps.length });
      return plain(run);
    }, { timeout: 60_000 });
  }

  @Get('payroll/runs')
  async runs(@Req() req: AppRequest) {
    this.needPayroll(req);
    const runs = await db(req).payrollRun.findMany({ include: { payslips: true, branch: { select: { code: true, name: true } } }, orderBy: [{ period: 'desc' }, { reference: 'asc' }] });
    return plain(runs.map(({ payslips, ...r }) => ({ ...r, ...totals(payslips) })));
  }

  @Get('payroll/runs/:id')
  async run(@Req() req: AppRequest, @Param('id') rid: string) {
    this.needPayroll(req);
    const run = await db(req).payrollRun.findUnique({
      where: { id: id(rid) },
      include: { branch: { select: { name: true } }, payslips: { include: { employee: EMP, branch: { select: { name: true } } }, orderBy: { employee: { code: 'asc' } } } },
    });
    if (!run) throw notFound();
    return plain({ ...run, totals: totals(run.payslips) });
  }

  @Post('payroll/runs/:id/recalculate')
  @HttpCode(200)
  async recalc(@Req() req: AppRequest, @Param('id') rid: string) {
    this.needPayroll(req, true);
    return db(req).$transaction(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id: id(rid) }, include: { payslips: { select: { employeeId: true } } } });
      if (!run) throw notFound();
      if (run.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Only draft payroll can be recalculated');
      await recompute(tx, run.period, run.payslips.map((p) => p.employeeId));
      return { ok: true };
    }, { timeout: 60_000 });
  }

  @Delete('payroll/runs/:id')
  async deleteRun(@Req() req: AppRequest, @Param('id') rid: string) {
    this.needPayroll(req, true);
    return db(req).$transaction(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id: id(rid) } });
      if (!run) throw notFound();
      if (run.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Approved payroll cannot be deleted');
      await tx.payrollRun.delete({ where: { id: run.id } });
      await audit(tx, req, 'PAYROLL_DELETE', 'payroll_run', run.id, { reference: run.reference });
      return { ok: true };
    });
  }

  /** Approve: books salary expense against CNSS/ITS payable, recovered advances and net salaries payable. */
  @Post('payroll/runs/:id/post')
  @HttpCode(200)
  async postRun(@Req() req: AppRequest, @Param('id') rid: string) {
    this.needPayroll(req, true);
    return db(req).$transaction(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id: id(rid) }, include: { payslips: { include: { employee: EMP } } } });
      if (!run) throw notFound();
      if (run.status !== 'DRAFT') throw conflict('INVALID_STATUS', 'Payroll is already approved');
      const negative = run.payslips.filter((p) => p.netBonus.isNegative());
      if (negative.length) {
        throw conflict('NEGATIVE_PAY', `Net + bonus is negative for ${negative.map((p) => `${p.employee.firstName} ${p.employee.lastName}`).join(', ')} — lower the advance and carry the rest to next month`);
      }
      const t = totals(run.payslips);
      const c = { currencyCode: await baseCurrency(tx), rate: D(1) };
      const lines = [
        { accountId: await systemAccount(tx, 'SALARY_EXP'), debit: t.totalCost, fxAmount: t.totalCost, ...c },
        { accountId: await systemAccount(tx, 'PAYROLL_DEDUCTIONS'), credit: t.cnss.add(t.its), fxAmount: t.cnss.add(t.its), ...c, description: 'CNSS + ITS' },
        { accountId: await systemAccount(tx, 'STAFF_ADVANCES'), credit: t.advance, fxAmount: t.advance, ...c, description: 'Advances recovered' },
        { accountId: await systemAccount(tx, 'SALARY_PAYABLE'), credit: t.netBonus, fxAmount: t.netBonus, ...c },
      ].filter((l) => !l.fxAmount.isZero()); // fxAmount is each line's amount here
      const je = await postJournal(tx, {
        date: new Date(`${run.period}-01T00:00:00Z`), memo: `Payroll ${run.reference}`, sourceType: 'PAYROLL', sourceId: run.id, userId: uid(req), lines,
      });
      const row = await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'POSTED', journalEntryId: je.id } });
      await audit(tx, req, 'PAYROLL_POST', 'payroll_run', run.id, undefined, { reference: run.reference, totalCost: t.totalCost, netBonus: t.netBonus });
      return plain(row);
    });
  }

  @Post('payroll/runs/:id/pay')
  @HttpCode(200)
  async payRun(@Req() req: AppRequest, @Param('id') rid: string, @Body() body: unknown) {
    this.needPayroll(req, true);
    need(req, 'payments.write');
    const input = parse(z.object({ accountId: z.string().uuid(), date: z.coerce.date() }).strict(), body);
    return db(req).$transaction(async (tx) => {
      const run = await tx.payrollRun.findUnique({ where: { id: id(rid) }, include: { payslips: true } });
      if (!run) throw notFound();
      if (run.status !== 'POSTED') throw conflict('INVALID_STATUS', 'Approve the payroll before paying it');
      await moneyAccount(tx, input.accountId);
      const net = totals(run.payslips).netBonus;
      const c = { currencyCode: await baseCurrency(tx), rate: D(1), fxAmount: net };
      const je = await postJournal(tx, {
        date: input.date, memo: `Salary payment ${run.reference}`, sourceType: 'PAYROLL_PAYMENT', sourceId: run.id, userId: uid(req),
        lines: [{ accountId: await systemAccount(tx, 'SALARY_PAYABLE'), debit: net, ...c }, { accountId: input.accountId, credit: net, ...c }],
      });
      const row = await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'PAID', paymentJournalId: je.id } });
      await audit(tx, req, 'PAYROLL_PAY', 'payroll_run', run.id);
      return plain(row);
    });
  }

  // ───────── Payslips ─────────

  @Get('payroll/payslips')
  async payslips(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    this.needPayroll(req);
    const period = q.period && /^\d{4}(-\d{2})?$/.test(q.period) ? q.period : undefined;
    const rows = await db(req).payslip.findMany({
      where: {
        ...(period && { run: { period: { startsWith: period } } }), ...(q.branchId && { branchId: id(q.branchId) }),
        ...(q.q && { employee: { OR: ['code', 'firstName', 'lastName'].map((k) => ({ [k]: { contains: String(q.q).slice(0, 100), mode: 'insensitive' as const } })) } }),
      },
      include: { employee: EMP, branch: { select: { name: true } }, run: { select: { period: true, reference: true, status: true } } },
      orderBy: [{ run: { period: 'desc' } }, { employee: { code: 'asc' } }], take: 2000,
    });
    return plain(rows);
  }

  /** Everything needed to print several payslips (or salary envelopes) at once. */
  @Get('payroll/print')
  async print(@Req() req: AppRequest, @Query('ids') ids: string) {
    this.needPayroll(req);
    const list = String(ids ?? '').split(',').filter(Boolean).slice(0, 500).map(id);
    const rows = await db(req).payslip.findMany({
      where: { id: { in: list } },
      include: {
        run: { select: { period: true, reference: true } }, branch: { select: { name: true } },
        employee: { include: { department: { select: { name: true } }, designation: { select: { name: true } }, branch: { select: { name: true } } } },
      },
      orderBy: { employee: { code: 'asc' } },
    });
    return plain({ company: await db(req).companyProfile.findFirst(), payslips: rows });
  }

  // ───────── Salary advances ─────────

  @Get('payroll/advances')
  async advances(@Req() req: AppRequest, @Query('period') p?: string) {
    this.needPayroll(req);
    const period = p ? parse(PERIOD, p) : undefined;
    const [y, m] = period ? period.split('-').map(Number) : [0, 0];
    const rows = await db(req).salaryAdvance.findMany({
      where: period ? { advanceDate: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } } : {},
      include: { employee: EMP, account: { select: { code: true, name: true } } }, orderBy: [{ advanceDate: 'desc' }, { createdAt: 'desc' }], take: 1000,
    });
    return plain(rows);
  }

  /** Cash out to the employee now (Dr staff advances, Cr cash/bank); recovered from that month's payslip. */
  @Post('payroll/advances')
  async createAdvance(@Req() req: AppRequest, @Body() body: unknown) {
    this.needPayroll(req, true);
    need(req, 'payments.write');
    const input = parse(z.object({
      employeeId: z.string().uuid(), advanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amount: money, accountId: z.string().uuid(), notes: z.string().trim().max(300).nullish(),
    }).strict(), body);
    const period = input.advanceDate.slice(0, 7);
    const date = new Date(`${input.advanceDate}T00:00:00Z`);
    return db(req).$transaction(async (tx) => {
      const e = await tx.employee.findFirst({ where: { id: input.employeeId, deletedAt: null } });
      if (!e) throw bad('UNKNOWN_EMPLOYEE', 'Unknown employee');
      if ((await lockedEmployees(tx, period)).has(e.id)) throw conflict('PAYROLL_APPROVED', `Payroll for ${period} is already approved for ${e.firstName} — date the advance next month`);
      await moneyAccount(tx, input.accountId);
      const amt = D(input.amount);
      const c = { currencyCode: await baseCurrency(tx), rate: D(1), fxAmount: amt };
      const adv = await tx.salaryAdvance.create({ data: { employeeId: e.id, advanceDate: date, amount: amt, accountId: input.accountId, notes: input.notes ?? null, createdBy: uid(req) } });
      const je = await postJournal(tx, {
        date, memo: `Salary advance ${e.firstName} ${e.lastName}`, sourceType: 'SALARY_ADVANCE', sourceId: adv.id, userId: uid(req),
        lines: [{ accountId: await systemAccount(tx, 'STAFF_ADVANCES'), debit: amt, ...c }, { accountId: input.accountId, credit: amt, ...c }],
      });
      await tx.salaryAdvance.update({ where: { id: adv.id }, data: { journalEntryId: je.id } });
      await tx.payrollInput.upsert({
        where: { employeeId_period: { employeeId: e.id, period } },
        create: { employeeId: e.id, period, advance: amt, updatedBy: uid(req) }, update: { advance: { increment: amt }, updatedBy: uid(req) },
      });
      await recompute(tx, period, [e.id]);
      await audit(tx, req, 'SALARY_ADVANCE_CREATE', 'salary_advance', adv.id, undefined, input);
      return plain({ ...adv, journalEntryId: je.id });
    });
  }

  @Post('payroll/advances/:id/cancel')
  @HttpCode(200)
  async cancelAdvance(@Req() req: AppRequest, @Param('id') aid: string) {
    this.needPayroll(req, true);
    need(req, 'payments.write');
    return db(req).$transaction(async (tx) => {
      const a = await tx.salaryAdvance.findUnique({ where: { id: id(aid) } });
      if (!a) throw notFound();
      if (a.status !== 'POSTED') throw conflict('INVALID_STATUS', 'Already cancelled');
      const period = a.advanceDate.toISOString().slice(0, 7);
      if ((await lockedEmployees(tx, period)).has(a.employeeId)) throw conflict('PAYROLL_APPROVED', `Payroll for ${period} is already approved; it recovered this advance`);
      if (a.journalEntryId) await reverseJournal(tx, a.journalEntryId, a.advanceDate, uid(req), 'Salary advance cancelled');
      await tx.salaryAdvance.update({ where: { id: a.id }, data: { status: 'CANCELLED' } });
      const inp = await tx.payrollInput.findUnique({ where: { employeeId_period: { employeeId: a.employeeId, period } } });
      if (inp) await tx.payrollInput.update({ where: { id: inp.id }, data: { advance: inp.advance.greaterThan(a.amount) ? inp.advance.sub(a.amount) : ZERO, updatedBy: uid(req) } });
      await recompute(tx, period, [a.employeeId]);
      await audit(tx, req, 'SALARY_ADVANCE_CANCEL', 'salary_advance', a.id);
      return { ok: true };
    });
  }
}
