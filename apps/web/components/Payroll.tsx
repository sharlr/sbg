'use client';
import { downloadCsv, num } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { amountInWords } from '@/lib/words';
import { csvNumber, csvObjects } from '@/lib/csv';

const DECL: Record<string, [string, string, string]> = {
  DECLARED: ['Declared (CNSS + ITS)', 'Déclaré (CNSS + ITS)', 'decl-yes'],
  UNDECLARED: ['Undeclared', 'Non déclaré', 'decl-no'],
  FIXED: ['Fixed pay', 'Salaire fixe', 'decl-fixed'],
};

export function DeclarationTag({ value, short }: { value?: string | null; short?: boolean }) {
  const { locale } = useI18n();
  const d = DECL[value ?? ''];
  if (!d) return null;
  return short ? <span className="muted small">{(value ?? '').toLowerCase()}</span> : <span className={`decl ${d[2]}`}>{locale === 'fr' ? d[1] : d[0]}</span>;
}

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_FR = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
export const monthName = (period: string, locale: string) => {
  const [y, m] = period.split('-').map(Number);
  return `${(locale === 'fr' ? MONTHS_FR : MONTHS_EN)[m - 1]} ${y}`;
};

function serviceYears(hire: string | null, period: string) {
  if (!hire) return 0;
  const [y, m] = period.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 0)); const h = new Date(hire);
  let n = end.getUTCFullYear() - h.getUTCFullYear();
  if (end.getUTCMonth() < h.getUTCMonth() || (end.getUTCMonth() === h.getUTCMonth() && end.getUTCDate() < h.getUTCDate())) n--;
  return Math.max(0, n);
}

/** Printed payslip (bulletin de paie). Official format hides the bonus and shows net instead of net + bonus. */
export function PayslipPaper({ p, company, official }: { p: any; company: any; official: boolean }) {
  const { locale } = useI18n();
  const e = p.employee;
  const cur = company?.baseCurrency ?? 'DJF';
  const n = (v: unknown) => num(v ?? 0, locale);
  const daysPerMonth = company?.payrollDaysPerMonth ?? 30;
  const paid = official ? p.net : p.netBonus;
  return (
    <article className="payslip">
      <h2>PAYSLIP / BULLETIN DE PAIE</h2>
      <p>Company: {company?.legalName ?? company?.displayName}{(p.branch?.name ?? e.branch?.name) ? ` — ${p.branch?.name ?? e.branch?.name}` : ''}</p>
      <p>Payment date: {monthName(p.run.period, locale)}</p>
      <table className="ps-grid">
        <thead><tr><th>Employee</th><th className="ps-dash" /><th>Payroll</th></tr></thead>
        <tbody>
          <tr><td>Name: {e.firstName} {e.lastName} ({e.code})</td><td className="ps-dash">—</td><td>Designation: {e.designation?.name ?? '—'}</td></tr>
          <tr><td>Branch: {p.branch?.name ?? e.branch?.name ?? '—'}</td><td className="ps-dash">—</td><td>Hire date: {e.hireDate ? String(e.hireDate).slice(0, 10) : '—'}</td></tr>
          <tr><td>Department: {e.department?.name ?? '—'}</td><td className="ps-dash">—</td><td>Base salary: {n(p.basic)}</td></tr>
          <tr><td>Gross: {n(p.gross)}</td><td className="ps-dash">—</td><td>Net: {n(paid)}</td></tr>
        </tbody>
      </table>
      <h3>Base &amp; Other deduction</h3>
      <table className="ps-grid">
        <thead><tr><th>Base</th><th className="num">Amount</th><th>Other deduction</th><th className="num">Amount</th></tr></thead>
        <tbody>
          <tr><td>Base salary</td><td className="num">{n(p.basic)}</td><td>CNSS</td><td className="num">{n(p.cnss)}</td></tr>
          <tr><td>Seniority ({serviceYears(e.hireDate, p.run.period)} years)</td><td className="num">{n(p.seniority)}</td><td>ITS</td><td className="num">{n(p.its)}</td></tr>
          <tr>{official ? <><td /><td /></> : <><td>Bonus</td><td className="num">{n(p.bonus)}</td></>}<td>Advance</td><td className="num">{n(p.advance)}</td></tr>
          <tr><td /><td /><td>Days worked ({Math.max(0, daysPerMonth - Number(p.absentDays))} d)</td><td /></tr>
          <tr><td /><td /><td>Absence ({num(p.absentDays, locale)} d)</td><td className="num">{n(p.absenceDeduction)}</td></tr>
          <tr><td /><td /><td>Late deduction{p.lateMinutes ? ` (${p.lateMinutes} min)` : ''}</td><td className="num">{n(p.lateDeduction)}</td></tr>
          {Number(p.otherDeduction) > 0 && <tr><td /><td /><td>Other deduction</td><td className="num">{n(p.otherDeduction)}</td></tr>}
        </tbody>
      </table>
      <h3>Summary</h3>
      <table className="ps-grid">
        <tbody>
          <tr><td>Gross</td><td className="num">{n(p.gross)} {cur}</td></tr>
          <tr><td>{official ? 'Net' : 'Net + bonus'}</td><td className="num"><strong>{n(paid)} {cur}</strong></td></tr>
        </tbody>
      </table>
      <p className="ps-words"><strong>Amount in words :</strong> {amountInWords(Number(paid), cur)}</p>
      <div className="ps-sign"><div>Employee Name<span /></div><div>Company Name<span /></div></div>
    </article>
  );
}

/** Salary envelope for cash pay: who, which month, how much. */
export function SalaryEnvelope({ p, company, official }: { p: any; company: any; official: boolean }) {
  const { locale } = useI18n();
  const cur = company?.baseCurrency ?? 'DJF';
  const paid = official ? p.net : p.netBonus;
  return (
    <article className="envelope">
      <div className="env-company">{company?.displayName}</div>
      <div className="env-name">{p.employee.firstName} {p.employee.lastName}</div>
      <div className="muted">{p.employee.code} · {p.branch?.name ?? p.employee.branch?.name ?? ''}</div>
      <div className="env-period">{monthName(p.run.period, locale)}</div>
      <div className="env-amount">{num(paid, locale)} {cur}</div>
      <div className="small">{amountInWords(Number(paid), cur)}</div>
      <div className="env-sign">Received by / Reçu par : ____________________</div>
    </article>
  );
}

const RUN_CSV_HEADERS = ['Code', 'Employee', 'Branch', 'Declaration', 'Base', 'Seniority', 'Absent days', 'Absence', 'CNSS', 'ITS', 'Gross', 'Advance', 'Late (min)', 'Late deduction', 'Other deduction', 'Net', 'Bonus', 'Net + bonus', 'Total cost'];
export function downloadRunCsv(reference: string, payslips: any[]) {
  downloadCsv(reference, RUN_CSV_HEADERS, payslips.map((p) => [
    p.employee.code, `${p.employee.firstName} ${p.employee.lastName}`, p.branch?.name ?? '', p.declaration, p.basic, p.seniority, p.absentDays, p.absenceDeduction,
    p.cnss, p.its, p.gross, p.advance, p.lateMinutes, p.lateDeduction, p.otherDeduction, p.net, p.bonus, p.netBonus, p.totalCost,
  ]));
}
// ───────── Monthly inputs as a spreadsheet ─────────

export interface InputRow { employeeId: string; code: string; name: string; branch: string | null; locked: boolean; input: any | null }
export interface InputBody { employeeId: string; absentDays: string; lateMinutes: number; advance: string; bonus: string; otherDeduction: string; notes: string | null }

const INPUT_HEADERS = ['code', 'name', 'branch', 'absent_days', 'late_minutes', 'advance', 'bonus', 'other_deduction', 'notes'];
export const inputBody = (r: InputRow): InputBody => ({
  employeeId: r.employeeId, absentDays: String(Number(r.input?.absentDays ?? 0)), lateMinutes: r.input?.lateMinutes ?? 0, advance: String(Number(r.input?.advance ?? 0)),
  bonus: String(Number(r.input?.bonus ?? 0)), otherDeduction: String(Number(r.input?.otherDeduction ?? 0)), notes: r.input?.notes ?? null,
});

export function downloadInputs(period: string, rows: InputRow[]) {
  downloadCsv(`payroll-inputs-${period}`, INPUT_HEADERS, rows.map((r) => {
    const b = inputBody(r);
    return [r.code, r.name, r.branch ?? '', b.absentDays, b.lateMinutes, b.advance, b.bonus, b.otherDeduction, b.notes ?? ''];
  }));
}

/** Reads a filled template; rows are matched by employee code. Unknown codes are reported, not guessed. */
export function inputsFromCsv(text: string, rows: InputRow[]) {
  const byCode = new Map(rows.map((r) => [r.code.toLowerCase(), r]));
  const body: InputBody[] = []; const unknown: string[] = []; const locked: string[] = [];
  for (const o of csvObjects(text)) {
    if (!o.code) continue;
    const r = byCode.get(o.code.toLowerCase());
    if (!r) { unknown.push(o.code); continue; }
    if (r.locked) { locked.push(o.code); continue; }
    body.push({
      employeeId: r.employeeId, absentDays: csvNumber(o.absent_days) || '0', lateMinutes: Number(csvNumber(o.late_minutes) || 0),
      advance: csvNumber(o.advance) || '0', bonus: csvNumber(o.bonus) || '0', otherDeduction: csvNumber(o.other_deduction) || '0', notes: o.notes || null,
    });
  }
  return { body, unknown, locked };
}