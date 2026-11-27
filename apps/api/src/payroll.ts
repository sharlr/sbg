// Pure payroll arithmetic (no database), unit-tested in payroll.test.ts.
import { Prisma } from '../generated/tenant';
import { BusinessError, D, Dec, round2, ZERO } from './accounting';

export type Declaration = 'DECLARED' | 'UNDECLARED' | 'FIXED';
export interface PayEmployee { base: Dec; seniority: Dec; cnss: Dec; declaration: string }
export interface PayInputs { absentDays: Dec; lateMinutes: number; advance: Dec; bonus: Dec; otherDeduction: Dec }
export interface PayRules { daysPerMonth: number; lateRatePerMinute: Dec; lateRounding: Dec }
export interface Bracket { lowerBound: Dec; upperBound: Dec; taxAmount: Dec }

export const NO_INPUTS: PayInputs = { absentDays: ZERO, lateMinutes: 0, advance: ZERO, bonus: ZERO, otherDeduction: ZERO };

/** ITS is a fixed amount per income bracket; the taxable amount is matched in whole francs. */
export function itsFor(taxable: Dec, brackets: Bracket[]): Dec {
  if (!taxable.greaterThan(0)) return ZERO;
  const t = taxable.floor();
  const b = brackets.find((x) => t.greaterThanOrEqualTo(x.lowerBound) && t.lessThanOrEqualTo(x.upperBound));
  if (!b) throw new BusinessError('ITS_BRACKET_MISSING', `No ITS bracket covers ${t.toString()} — add one in ITS Brackets`);
  return D(b.taxAmount);
}

/** minutes × rate, rounded to the nearest step (e.g. 500) when a step is set. */
export function lateDeduction(minutes: number, rules: PayRules): Dec {
  const raw = D(minutes).mul(rules.lateRatePerMinute);
  if (!rules.lateRounding.greaterThan(0)) return round2(raw);
  return raw.div(rules.lateRounding).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).mul(rules.lateRounding);
}

/**
 * One employee's month.
 *  earnings = base + seniority − absence          (absence = base / days per month × absent days)
 *  ITS      = bracket(earnings − CNSS)            (DECLARED only; UNDECLARED and FIXED pay neither CNSS nor ITS)
 *  gross    = earnings − CNSS − ITS
 *  net      = gross − advance − late − other       (FIXED pay ignores absence and lateness)
 *  netBonus = net + bonus                          (what the employee receives)
 *  cost     = earnings − late − other + bonus      (the salary expense)
 */
export function computePay(e: PayEmployee, i: PayInputs, rules: PayRules, brackets: Bracket[]) {
  const fixed = e.declaration === 'FIXED';
  const declared = e.declaration === 'DECLARED';
  const absenceDeduction = fixed ? ZERO : round2(e.base.div(rules.daysPerMonth).mul(i.absentDays));
  const late = fixed ? ZERO : lateDeduction(i.lateMinutes, rules);
  const earnings = e.base.add(e.seniority).sub(absenceDeduction);
  const cnss = declared ? e.cnss : ZERO;
  const its = declared ? itsFor(earnings.sub(cnss), brackets) : ZERO;
  const gross = round2(earnings.sub(cnss).sub(its));
  const net = round2(gross.sub(i.advance).sub(late).sub(i.otherDeduction));
  return {
    seniority: e.seniority, absentDays: fixed ? ZERO : i.absentDays, absenceDeduction, cnss, its, gross,
    lateMinutes: fixed ? 0 : i.lateMinutes, lateDeduction: late, advance: i.advance, otherDeduction: i.otherDeduction, bonus: i.bonus,
    net, netBonus: round2(net.add(i.bonus)), totalCost: round2(earnings.sub(late).sub(i.otherDeduction).add(i.bonus)),
  };
}

/** Default brackets: nothing below 50 000, then 3 650 rising by 750 every 5 000 (the table the business already uses). */
export function defaultBrackets(): { lowerBound: number; upperBound: number; taxAmount: number }[] {
  const rows = [];
  for (let lo = 0; lo < 50_000; lo += 5_000) rows.push({ lowerBound: lo, upperBound: lo + 4_999, taxAmount: 0 });
  // shortcut: seeded to 199 999 only; incomes above need brackets added by hand (a clear error says so).
  for (let lo = 50_000, tax = 3_650; lo < 200_000; lo += 5_000, tax += 750) rows.push({ lowerBound: lo, upperBound: lo + 4_999, taxAmount: tax });
  return rows;
}
