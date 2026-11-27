const DECIMALS: Record<string, number> = { DJF: 0, JPY: 0 };

export function money(v: unknown, currency?: string | null, locale = 'fr', showCode = true) {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  const d = currency ? DECIMALS[currency] ?? 2 : 2;
  const s = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
  return currency && showCode ? `${s} ${currency}` : s;
}

export function num(v: unknown, locale = 'fr') {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { maximumFractionDigits: 3 }).format(n) : String(v);
}

// ───────── Dates & times: always the workspace / branch settings (set by TenantShell from /context) ─────────

export interface DateConfig { dateFormat: string; timeFormat: string; timezone?: string }
let cfg: DateConfig = { dateFormat: 'DD/MM/YYYY', timeFormat: '24h' };
/** Called once the workspace context is known; every date()/time() call afterwards uses it. */
export function setDateConfig(c: Partial<DateConfig> | null | undefined) { if (c) cfg = { ...cfg, ...c }; }
export const dateConfig = () => cfg;

const MONTHS: Record<string, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
};
const WEEKDAYS: Record<string, string[]> = { en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], fr: ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'] };
const WD: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

/** A pure calendar date (YYYY-MM-DD or UTC midnight from a DATE column): shown as-is, never shifted by a timezone. */
const isCalendar = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T00:00:00(\.0+)?Z)?$/.test(v);

interface Parts { y: number; m: number; d: number; h: number; min: number; wd: number }
function parts(d: Date, tz: string | undefined): Parts {
  let p: Record<string, string>;
  try {
    p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(d).map((x) => [x.type, x.value]));
  } catch { return parts(d, undefined); } // unknown timezone: fall back to the device's
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, wd: WD[p.weekday] ?? 0 };
}
const pad = (n: number) => String(n).padStart(2, '0');
const lang = (locale: string) => (locale === 'fr' ? 'fr' : 'en');
function fmtDay(p: Parts, locale: string, format = cfg.dateFormat) {
  return format.replace(/YYYY|MMM|MM|DD/g, (t) => (t === 'YYYY' ? String(p.y) : t === 'MMM' ? MONTHS[lang(locale)][p.m - 1] : t === 'MM' ? pad(p.m) : pad(p.d)));
}
function fmtTime(p: Parts) {
  if (cfg.timeFormat === '12h') return `${p.h % 12 || 12}:${pad(p.min)} ${p.h < 12 ? 'AM' : 'PM'}`;
  return `${pad(p.h)}:${pad(p.min)}`;
}
function toParts(v: unknown): Parts | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(String(v).length === 10 ? `${v}T00:00:00Z` : String(v));
  if (Number.isNaN(d.getTime())) return null;
  return parts(d, isCalendar(v) ? 'UTC' : cfg.timezone);
}

/** Date in the workspace format; withTime adds the time in the workspace timezone and 12/24 h setting. */
export function date(v: unknown, locale = 'fr', withTime = false) {
  const p = toParts(v);
  if (!p) return v ? String(v) : '—';
  return withTime && !isCalendar(v) ? `${fmtDay(p, locale)} ${fmtTime(p)}` : fmtDay(p, locale);
}
/** Time only (workspace timezone, 12/24 h). */
export function time(v: unknown) {
  const p = toParts(v);
  return p ? fmtTime(p) : '';
}
/** Weekday + date (+ time), e.g. "Mon 03/11/2026 14:30". */
export function dateTime(v: unknown, locale = 'fr', withTime = true) {
  const p = toParts(v);
  if (!p) return '';
  return `${WEEKDAYS[lang(locale)][p.wd]} ${fmtDay(p, locale)}${withTime && !isCalendar(v) ? ` ${fmtTime(p)}` : ''}`;
}
/** Day and month only, in the workspace order (chart labels). */
export function dayMonth(v: unknown, locale = 'fr') {
  const p = toParts(v);
  if (!p) return '';
  const f = cfg.dateFormat.replace(/^YYYY[^DM]*/, '').replace(/[^DM]*YYYY$/, '');
  return fmtDay(p, locale, f || 'DD/MM');
}
/** Today in the workspace timezone, as YYYY-MM-DD (for date inputs and "today" checks). */
export function workspaceToday() {
  const p = parts(new Date(), cfg.timezone);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Today (workspace timezone) as YYYY-MM-DD. */
export const today = () => workspaceToday();
export const isoDay = (v: unknown) => (v ? String(v).slice(0, 10) : '');

/** Client-side CSV export of what the user is looking at (UTF-8 BOM for Excel). */
export function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const esc = (x: unknown) => {
    const s = x === null || x === undefined ? '' : String(x);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [headers, ...rows].map((r) => r.map(esc).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
