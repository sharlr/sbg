// Pure date logic for recurring entries, tasks and leave (no I/O; unit-tested in planning.test.ts).
import { contractLineText } from './accounting';

export const FREQUENCY_MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 };
const DAY = 86_400_000;

/** UTC midnight of a date. */
export const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The k-th due date after `start` (k = 0 is the start itself). Month-based steps keep the start's day, clamped to short months. */
export function nthDate(start: Date, frequency: string, k: number) {
  if (frequency === 'WEEKLY') return new Date(day(start).getTime() + k * 7 * DAY);
  const step = FREQUENCY_MONTHS[frequency];
  if (!step) throw new Error(`unknown frequency ${frequency}`);
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + k * step;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(start.getUTCDate(), last)));
}

/** All due dates from `start` up to `until` (inclusive), stopping at `end`; capped to keep a mistyped start date harmless. */
export function dueDates(start: Date, frequency: string, until: Date, end?: Date | null, max = 400) {
  const out: Date[] = [];
  const stop = end && end < until ? day(end) : day(until);
  for (let k = 0; k < max; k++) {
    const d = nthDate(start, frequency, k);
    if (d > stop) break;
    out.push(d);
  }
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "For January 2027", "For January – March 2027", "Week of 4 January 2027". */
export function periodLabel(due: Date, frequency: string) {
  if (frequency === 'WEEKLY') return `Week of ${due.getUTCDate()} ${MONTHS[due.getUTCMonth()]} ${due.getUTCFullYear()}`;
  return contractLineText('', null, due, FREQUENCY_MONTHS[frequency] ?? 1);
}

/** ISO weekday 1 (Monday) … 7 (Sunday). */
export const isoWeekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;

/**
 * Working days between two dates (inclusive), leaving out weekly rest days and public holidays.
 * A half day only applies to a single-day request.
 */
export function workingDays(start: Date, end: Date, weekendDays: number[], holidays: Date[], halfDay = false) {
  const a = day(start); const b = day(end);
  if (b < a) return 0;
  const off = new Set(holidays.map((h) => iso(h)));
  let n = 0;
  for (let t = a.getTime(); t <= b.getTime(); t += DAY) {
    const d = new Date(t);
    if (!weekendDays.includes(isoWeekday(d)) && !off.has(iso(d))) n++;
  }
  return halfDay && a.getTime() === b.getTime() && n === 1 ? 0.5 : n;
}

/** Entitlement for a year, pro-rated by whole months from the hire date (rounded to the half day). */
export function proratedEntitlement(annualDays: number, year: number, hireDate?: Date | null) {
  if (!hireDate || hireDate.getUTCFullYear() < year) return annualDays;
  if (hireDate.getUTCFullYear() > year) return 0;
  const months = 12 - hireDate.getUTCMonth() - (hireDate.getUTCDate() > 15 ? 1 : 0);
  return Math.round(((annualDays * months) / 12) * 2) / 2;
}

/** Next occurrence of a repeating task. */
export function nextRepeat(d: Date, repeat: string) {
  const n = new Date(d);
  if (repeat === 'DAILY') n.setUTCDate(n.getUTCDate() + 1);
  else if (repeat === 'WEEKLY') n.setUTCDate(n.getUTCDate() + 7);
  else if (repeat === 'MONTHLY') {
    const dd = n.getUTCDate();
    n.setUTCDate(1); n.setUTCMonth(n.getUTCMonth() + 1);
    n.setUTCDate(Math.min(dd, new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0)).getUTCDate()));
  }
  return n;
}

// ───────── Attendance overview (dashboard) ─────────

export interface OverviewInput {
  employees: { id: string; schedule: { startMinutes: number; standardMinutes: number; weekendDays: number[] }; onTaskOnly?: boolean }[]; // onTaskOnly: freelancers, present only when on a task
  days: { employeeId: string; day: string; minutes: number; late: boolean; firstIn: Date | null; overtimeMinutes: number }[];
  leaves: { employeeId: string; start: string; end: string }[]; // approved, YYYY-MM-DD inclusive
  holidays: string[];
  from: string; to: string; today: string; // YYYY-MM-DD in the company timezone
  nowMinutes: number; // minutes since local midnight
  punchedOut: Set<string>; // employees whose last punch today is PUNCH_OUT
}

const GRACE = 15;

/**
 * Per employee over [from, to] (future days ignored): scheduled days (their weekend and holidays excluded),
 * days present, leave days, absent days (today only counts once the shift has started + grace), hours.
 * Plus today's status: PRESENT | LEFT | NOT_PUNCHED | NOT_YET (shift not started) | ON_LEAVE | DAY_OFF.
 */
export function attendanceOverview(x: OverviewInput) {
  const holidays = new Set(x.holidays);
  const present = new Map(x.days.map((d) => [`${d.employeeId}|${d.day}`, d]));
  const onLeave = (emp: string, day: string) => x.leaves.some((l) => l.employeeId === emp && l.start <= day && day <= l.end);
  const end = x.to < x.today ? x.to : x.today;
  const range: string[] = [];
  for (let d = new Date(`${x.from}T00:00:00Z`); iso(d) <= end; d = new Date(d.getTime() + 86_400_000)) range.push(iso(d));

  const rows = x.employees.map((e) => {
    const s = e.schedule;
    let scheduled = 0; let daysPresent = 0; let leaveDays = 0; let absentDays = 0; let minutes = 0; let lateDays = 0; let overtime = 0;
    for (const day of range) {
      const off = s.weekendDays.includes(isoWeekday(new Date(`${day}T00:00:00Z`))) || holidays.has(day);
      const p = present.get(`${e.id}|${day}`);
      if (p) { daysPresent++; minutes += p.minutes; overtime += p.overtimeMinutes; if (p.late) lateDays++; }
      if (off || e.onTaskOnly) continue; // freelancers are never "absent"
      const started = day < x.today || x.nowMinutes > s.startMinutes + GRACE;
      if (!started && !p) continue; // today, shift not started yet
      scheduled++;
      if (p) continue;
      if (onLeave(e.id, day)) leaveDays++; else absentDays++;
    }
    return {
      employeeId: e.id, scheduledDays: scheduled, daysPresent, leaveDays, absentDays, lateDays,
      hours: Math.round(minutes / 6) / 10, expectedHours: Math.round((scheduled * s.standardMinutes) / 6) / 10, overtimeHours: Math.round(overtime / 6) / 10,
    };
  });

  const weekdayToday = isoWeekday(new Date(`${x.today}T00:00:00Z`));
  const todayList = x.employees.map((e) => {
    const p = present.get(`${e.id}|${x.today}`);
    const off = e.schedule.weekendDays.includes(weekdayToday) || holidays.has(x.today);
    const status = e.onTaskOnly ? (p ? 'ON_TASK' : 'NO_TASK') : p ? (x.punchedOut.has(e.id) ? 'LEFT' : 'PRESENT')
      : onLeave(e.id, x.today) ? 'ON_LEAVE'
        : off ? 'DAY_OFF'
          : x.nowMinutes > e.schedule.startMinutes + GRACE ? 'NOT_PUNCHED' : 'NOT_YET';
    return { employeeId: e.id, status, firstIn: p?.firstIn ?? null, late: p?.late ?? false, hours: p ? Math.round(p.minutes / 6) / 10 : 0 };
  });
  const count = (st: string) => todayList.filter((t) => t.status === st).length;
  return {
    rows, todayList,
    totals: {
      employees: x.employees.length, present: count('PRESENT') + count('LEFT') + count('ON_TASK'), onTask: count('ON_TASK'), notPunched: count('NOT_PUNCHED'), notYet: count('NOT_YET'),
      onLeave: count('ON_LEAVE'), dayOff: count('DAY_OFF'), lateToday: todayList.filter((t) => t.late).length,
      rangeHours: Math.round(rows.reduce((s, r) => s + r.hours * 10, 0)) / 10, rangeAbsentDays: rows.reduce((s, r) => s + r.absentDays, 0),
      rangePresentDays: rows.reduce((s, r) => s + r.daysPresent, 0),
    },
  };
}
