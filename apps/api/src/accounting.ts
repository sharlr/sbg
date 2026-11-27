// Pure business rules (no DB). Heavily unit-tested in accounting.test.ts.
import { Prisma } from '../generated/tenant';

export type Dec = Prisma.Decimal;
export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const ZERO = D(0);
export const round2 = (d: Dec) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export const round4 = (d: Dec) => d.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
/** Transaction amount -> base currency, rounded to 2 dp. */
export const toBase = (fx: Dec, rate: Dec) => round2(fx.mul(rate));

export class BusinessError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

// ───────── Journal balancing ─────────

export interface PostingLine {
  accountId: string;
  debit?: Dec;
  credit?: Dec;
  currencyCode: string;
  fxAmount: Dec;
  rate: Dec;
  clientId?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  description?: string | null;
}

/** Rounds, drops zero lines, and enforces double-entry: every line one-sided, Σdebit = Σcredit, ≥ 2 lines. */
export function normalizeLines(lines: PostingLine[]): PostingLine[] {
  const out = lines
    .map((l) => ({ ...l, debit: round2(l.debit ?? ZERO), credit: round2(l.credit ?? ZERO) }))
    .filter((l) => !l.debit.isZero() || !l.credit.isZero());
  for (const l of out) {
    if (l.debit.isNegative() || l.credit.isNegative()) throw new BusinessError('NEGATIVE_AMOUNT', 'Journal amounts must be positive');
    if (!l.debit.isZero() && !l.credit.isZero()) throw new BusinessError('TWO_SIDED_LINE', 'A journal line is either debit or credit');
  }
  const debit = out.reduce((s, l) => s.add(l.debit!), ZERO);
  const credit = out.reduce((s, l) => s.add(l.credit!), ZERO);
  if (out.length < 2 || !debit.equals(credit)) {
    throw new BusinessError('UNBALANCED', `Journal entry is unbalanced (debit ${debit}, credit ${credit})`);
  }
  return out;
}

// ───────── Document lines ─────────

export interface LineInput { qty: Dec; unitPrice: Dec; taxRate: Dec; discountPct?: Dec }
export interface DocDiscount { type: 'PERCENT' | 'AMOUNT'; value: Dec }

/**
 * lineTotal = qty × price − line discount %. The document discount (before tax) is spread over the
 * lines in proportion to their totals (the last line absorbs rounding) → netAmount, which is taxed
 * and posted. total = subtotal − discountAmount + taxTotal.
 */
export function documentTotals(lines: LineInput[], discount?: DocDiscount | null) {
  const lineTotals = lines.map((l) => {
    const pct = l.discountPct ?? ZERO;
    if (pct.lessThan(0) || pct.greaterThan(100)) throw new BusinessError('INVALID_DISCOUNT', 'Line discount must be between 0 and 100%');
    return round2(l.qty.mul(l.unitPrice).mul(D(100).sub(pct)).div(100));
  });
  const subtotal = lineTotals.reduce((s, x) => s.add(x), ZERO);
  let discountAmount = ZERO;
  if (discount && discount.value.greaterThan(0)) {
    if (discount.type === 'PERCENT' && discount.value.greaterThan(100)) throw new BusinessError('INVALID_DISCOUNT', 'Discount cannot exceed 100%');
    discountAmount = round2(discount.type === 'PERCENT' ? subtotal.mul(discount.value).div(100) : discount.value);
    if (discountAmount.greaterThan(subtotal)) throw new BusinessError('INVALID_DISCOUNT', 'Discount cannot exceed the subtotal');
  }
  let lastPositive = -1;
  lineTotals.forEach((x, i) => { if (x.greaterThan(0)) lastPositive = i; });
  let remaining = discountAmount;
  const computed = lineTotals.map((lineTotal, i) => {
    let share = ZERO;
    if (discountAmount.greaterThan(0) && lineTotal.greaterThan(0)) {
      share = i === lastPositive ? remaining : round2(discountAmount.mul(lineTotal).div(subtotal));
      remaining = remaining.sub(share);
    }
    const netAmount = lineTotal.sub(share);
    return { lineTotal, netAmount, taxAmount: round2(netAmount.mul(lines[i].taxRate).div(100)) };
  });
  const taxTotal = computed.reduce((s, l) => s.add(l.taxAmount), ZERO);
  return { computed, subtotal, discountAmount, taxTotal, total: subtotal.sub(discountAmount).add(taxTotal) };
}

// ───────── Moving weighted-average inventory ─────────

export interface Balance { qty: Dec; value: Dec }

export function receiveStock(b: Balance, qty: Dec, unitCost: Dec): { next: Balance; value: Dec } {
  if (!qty.greaterThan(0)) throw new BusinessError('INVALID_QTY', 'Quantity must be positive');
  const value = round4(qty.mul(unitCost));
  return { next: { qty: b.qty.add(qty), value: b.value.add(value) }, value };
}

export function issueStock(b: Balance, qty: Dec): { next: Balance; value: Dec; unitCost: Dec } {
  if (!qty.greaterThan(0)) throw new BusinessError('INVALID_QTY', 'Quantity must be positive');
  if (qty.greaterThan(b.qty)) throw new BusinessError('INSUFFICIENT_STOCK', `Insufficient stock (available ${b.qty}, requested ${qty})`);
  const unitCost = b.qty.isZero() ? ZERO : round4(b.value.div(b.qty));
  // Issuing the full quantity takes the full value, so rounding never leaves residue.
  const value = qty.equals(b.qty) ? b.value : round4(qty.mul(unitCost));
  return { next: { qty: b.qty.sub(qty), value: b.value.sub(value) }, value, unitCost };
}

// ───────── Settlement with realized FX gain/loss ─────────

/**
 * Allocations are in the payment currency (same as the documents). Documents were booked at their own rate;
 * the bank moves at the payment rate. Any difference is a realized FX gain/loss.
 * fxDiff > 0 means the bank side is larger than the receivable/payable relieved.
 */
export function settlement(paymentFx: Dec, paymentRate: Dec, allocations: { fx: Dec; docRate: Dec }[]) {
  const allocatedFx = allocations.reduce((s, a) => s.add(a.fx), ZERO);
  if (allocatedFx.greaterThan(paymentFx)) throw new BusinessError('OVER_ALLOCATED', 'Allocations exceed the payment amount');
  const bankBase = toBase(paymentFx, paymentRate);
  const allocatedBase = allocations.reduce((s, a) => s.add(toBase(a.fx, a.docRate)), ZERO);
  const unallocatedBase = toBase(paymentFx.sub(allocatedFx), paymentRate);
  return { bankBase, allocatedBase, unallocatedBase, fxDiff: bankBase.sub(allocatedBase).sub(unallocatedBase) };
}

// ───────── GPS & geofencing ─────────

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export type LocationStatus =
  | 'WITHIN_GEOFENCE' | 'OUTSIDE_GEOFENCE' | 'LOCATION_UNAVAILABLE' | 'ACCURACY_INSUFFICIENT' | 'SUSPICIOUS' | 'RECORDED';

export interface Fix { lat?: number | null; lng?: number | null; accuracy?: number | null }

/** GPS is not proof of presence: flag missing/poor fixes and physically impossible movement. */
export function classifyLocation(
  fix: Fix,
  target: { lat: number; lng: number; radius: number } | null,
  prev: { lat: number; lng: number; at: Date } | null,
  now: Date,
  maxAccuracyMeters = 100,
): { status: LocationStatus; distance: number | null } {
  if (fix.lat == null || fix.lng == null) return { status: 'LOCATION_UNAVAILABLE', distance: null };
  const distance = target ? haversineMeters(fix.lat, fix.lng, target.lat, target.lng) : null;
  if (fix.accuracy != null && fix.accuracy <= 0) return { status: 'SUSPICIOUS', distance };
  if (prev) {
    const hours = Math.max((now.getTime() - prev.at.getTime()) / 3_600_000, 1 / 3600);
    const kmh = haversineMeters(prev.lat, prev.lng, fix.lat, fix.lng) / 1000 / hours;
    if (kmh > 250) return { status: 'SUSPICIOUS', distance };
  }
  if (fix.accuracy == null || fix.accuracy > Math.max(maxAccuracyMeters, target?.radius ?? 0)) {
    return { status: 'ACCURACY_INSUFFICIENT', distance };
  }
  if (!target) return { status: 'RECORDED', distance };
  return { status: distance! <= target.radius ? 'WITHIN_GEOFENCE' : 'OUTSIDE_GEOFENCE', distance };
}

// ───────── Attendance ─────────

export type PunchType = 'PUNCH_IN' | 'PUNCH_OUT' | 'BREAK_START' | 'BREAK_END';

export function allowedNext(last: PunchType | null): PunchType[] {
  switch (last) {
    case 'PUNCH_IN':
    case 'BREAK_END':
      return ['BREAK_START', 'PUNCH_OUT'];
    case 'BREAK_START':
      return ['BREAK_END'];
    default:
      return ['PUNCH_IN'];
  }
}

/** Net worked minutes (breaks excluded) from an ordered event list. Open sessions count up to `until`. */
export function workedMinutes(events: { eventType: string; at: Date }[], until?: Date): number {
  let total = 0;
  let since: Date | null = null;
  for (const e of events) {
    if ((e.eventType === 'PUNCH_IN' || e.eventType === 'BREAK_END') && !since) since = e.at;
    else if ((e.eventType === 'PUNCH_OUT' || e.eventType === 'BREAK_START') && since) {
      total += e.at.getTime() - since.getTime();
      since = null;
    }
  }
  if (since && until) total += Math.max(0, until.getTime() - since.getTime());
  return Math.round(total / 60_000);
}

// ───────── Periods ─────────

export function periodBounds(period: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new BusinessError('INVALID_PERIOD', 'Period must be YYYY-MM');
  const [y, m] = period.split('-').map(Number);
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 0)) };
}

// ───────── Document naming series ─────────
// Tokens: {YYYY} {YY} {MM} {DD} (document date, UTC) and one counter {#…} (1–9 #, zero-padded).

const COUNTER = /\{(#{1,9})\}/g;
const DATE_TOKENS = ['{YYYY}', '{YY}', '{MM}', '{DD}'];

export function periodKey(reset: string, d: Date): string | null {
  const y = String(d.getUTCFullYear());
  if (reset === 'YEARLY') return y;
  if (reset === 'MONTHLY') return `${y}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return null;
}

export function formatNumber(pattern: string, n: number, d: Date): string {
  const y = String(d.getUTCFullYear());
  return pattern
    .replace(/\{YYYY\}/g, y).replace(/\{YY\}/g, y.slice(2))
    .replace(/\{MM\}/g, String(d.getUTCMonth() + 1).padStart(2, '0'))
    .replace(/\{DD\}/g, String(d.getUTCDate()).padStart(2, '0'))
    .replace(COUNTER, (_m, hashes: string) => String(n).padStart(hashes.length, '0'));
}

/** Rejects patterns that could produce invalid or duplicate numbers. */
export function validatePattern(pattern: string, reset: string) {
  const fail = (msg: string) => { throw new BusinessError('INVALID_PATTERN', msg); };
  if ((pattern.match(COUNTER) ?? []).length !== 1) fail('The pattern needs exactly one counter, e.g. {#####}');
  const rest = DATE_TOKENS.reduce((s, t) => s.split(t).join(''), pattern.replace(COUNTER, ''));
  if (/[{}]/.test(rest)) fail('Unknown token. Use {YYYY}, {YY}, {MM}, {DD} and one {###…} counter');
  if (!/^[A-Za-z0-9/_.\- ]*$/.test(rest)) fail('Only letters, digits, spaces and / _ . - are allowed besides tokens');
  const hasYear = pattern.includes('{YYYY}') || pattern.includes('{YY}');
  if (reset === 'YEARLY' && !hasYear) fail('A yearly reset needs {YYYY} or {YY} in the pattern, otherwise numbers would repeat');
  if (reset === 'MONTHLY' && !(hasYear && pattern.includes('{MM}'))) fail('A monthly reset needs the year and {MM} in the pattern');
  if (formatNumber(pattern, 999_999_999, new Date()).length > 40) fail('The resulting number is too long (max 40 characters)');
}
// ───────── Contract invoicing ─────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Invoice line for a contract period: title, "For January 2027" (or "For January – March 2027" for a
 * quarter / year), then the contract description.
 */
export function contractLineText(title: string, description: string | null, start: Date, months: number) {
  const m = start.getUTCMonth();
  const y = start.getUTCFullYear();
  const endIndex = m + months - 1;
  const endMonth = MONTHS[endIndex % 12];
  const endYear = y + Math.floor(endIndex / 12);
  const period = months <= 1 ? `${MONTHS[m]} ${y}`
    : endYear === y ? `${MONTHS[m]} – ${endMonth} ${y}` : `${MONTHS[m]} ${y} – ${endMonth} ${endYear}`;
  return [title, `For ${period}`, description?.trim()].filter(Boolean).join('\n');
}


// ───────── Exchange rates ─────────

/**
 * Rates quoted against one currency ("1 USD = 178 DJF, 92 INR") → rates to the base currency (8 decimals).
 * values[c] = units of c per 1 quote. Returns { currency: rateToBase } for every currency except the base.
 */
export function crossToBase(quote: string, base: string, values: Record<string, string>): Record<string, string> {
  const per = (c: string) => (c === quote ? D(1) : values[c] ? D(values[c]) : null);
  const baseUnits = per(base);
  if (!baseUnits || !baseUnits.greaterThan(0)) throw new BusinessError('BASE_RATE_REQUIRED', `Enter how many ${base} equal 1 ${quote}`);
  const out: Record<string, string> = {};
  for (const c of new Set([quote, ...Object.keys(values)])) {
    if (c === base) continue;
    const u = per(c)!;
    if (!u.greaterThan(0)) throw new BusinessError('INVALID_RATE', `Rate for ${c} must be positive`);
    out[c] = baseUnits.div(u).toDecimalPlaces(8, Prisma.Decimal.ROUND_HALF_UP).toString();
  }
  return out;
}
