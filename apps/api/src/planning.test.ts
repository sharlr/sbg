import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceOverview, dueDates, iso, nextRepeat, nthDate, periodLabel, proratedEntitlement, workingDays } from './planning';

const D = (s: string) => new Date(`${s}T00:00:00Z`);

test('monthly due dates keep the day, clamped to short months', () => {
  assert.deepEqual(dueDates(D('2027-01-31'), 'MONTHLY', D('2027-04-30')).map(iso), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.equal(iso(nthDate(D('2028-01-31'), 'MONTHLY', 1)), '2028-02-29', 'leap year');
});

test('quarterly / yearly / weekly schedules and end dates', () => {
  assert.deepEqual(dueDates(D('2027-01-05'), 'QUARTERLY', D('2027-12-31')).map(iso), ['2027-01-05', '2027-04-05', '2027-07-05', '2027-10-05']);
  assert.deepEqual(dueDates(D('2026-03-01'), 'YEARLY', D('2029-01-01')).map(iso), ['2026-03-01', '2027-03-01', '2028-03-01']);
  assert.deepEqual(dueDates(D('2027-01-04'), 'WEEKLY', D('2027-01-25'), D('2027-01-18')).map(iso), ['2027-01-04', '2027-01-11', '2027-01-18']);
  assert.equal(dueDates(D('2020-01-01'), 'WEEKLY', D('2030-01-01')).length, 400, 'capped');
});

test('period labels', () => {
  assert.equal(periodLabel(D('2027-01-05'), 'MONTHLY'), 'For January 2027');
  assert.equal(periodLabel(D('2027-01-05'), 'QUARTERLY'), 'For January – March 2027');
  assert.equal(periodLabel(D('2027-01-04'), 'WEEKLY'), 'Week of 4 January 2027');
});

test('working days skip weekly rest days and public holidays', () => {
  // 2027-01-04 is a Monday; Friday (5) off.
  assert.equal(workingDays(D('2027-01-04'), D('2027-01-10'), [5], []), 6);
  assert.equal(workingDays(D('2027-01-04'), D('2027-01-10'), [5, 6], [D('2027-01-06')]), 4);
  assert.equal(workingDays(D('2027-01-04'), D('2027-01-04'), [5], [], true), 0.5);
  assert.equal(workingDays(D('2027-01-08'), D('2027-01-08'), [5], []), 0, 'a rest day costs nothing');
  assert.equal(workingDays(D('2027-01-10'), D('2027-01-04'), [5], []), 0);
});

test('entitlement pro-rated from hire date', () => {
  assert.equal(proratedEntitlement(30, 2027, D('2020-05-01')), 30);
  assert.equal(proratedEntitlement(30, 2027, D('2027-07-01')), 15);
  assert.equal(proratedEntitlement(30, 2027, D('2027-07-20')), 12.5);
  assert.equal(proratedEntitlement(30, 2027, D('2028-01-01')), 0);
  assert.equal(proratedEntitlement(30, 2027, null), 30);
});

test('repeating tasks', () => {
  assert.equal(nextRepeat(new Date('2027-01-31T09:00:00Z'), 'MONTHLY').toISOString(), '2027-02-28T09:00:00.000Z');
  assert.equal(nextRepeat(new Date('2027-01-31T09:00:00Z'), 'WEEKLY').toISOString(), '2027-02-07T09:00:00.000Z');
});

test('attendance overview: own weekend, leave, holidays, today before/after shift start', () => {
  // 2026-11-02 is a Monday. Ali: Fri off, 08:00 (8 h). Sara: Fri+Sat off, 13:00 (5 h).
  const ali = { id: 'ali', schedule: { startMinutes: 480, standardMinutes: 480, weekendDays: [5] } };
  const sara = { id: 'sara', schedule: { startMinutes: 780, standardMinutes: 300, weekendDays: [5, 6] } };
  const day = (employeeId: string, d: string, minutes: number, late = false) => ({ employeeId, day: d, minutes, late, firstIn: new Date(`${d}T08:00:00Z`), overtimeMinutes: Math.max(0, minutes - 480) });
  const r = attendanceOverview({
    employees: [ali, sara],
    // Ali: Mon 8 h, Tue 9 h late, Wed absent, Thu holiday, Sat 6 h (Fri is his day off). Sara: Mon on leave, Tue 5 h.
    days: [day('ali', '2026-11-02', 480), day('ali', '2026-11-03', 540, true), day('ali', '2026-11-07', 360), day('sara', '2026-11-03', 300)],
    leaves: [{ employeeId: 'sara', start: '2026-11-02', end: '2026-11-02' }],
    holidays: ['2026-11-05'],
    from: '2026-11-02', to: '2026-11-30', today: '2026-11-08', nowMinutes: 9 * 60, // Sunday 09:00
    punchedOut: new Set(),
  });
  const a = r.rows.find((x) => x.employeeId === 'ali')!;
  // Ali scheduled Mon, Tue, Wed, Sat, Sun (today, after 08:15) = 5; present 3; absent Wed + today = 2.
  assert.deepEqual([a.scheduledDays, a.daysPresent, a.absentDays, a.leaveDays, a.lateDays, a.hours, a.expectedHours, a.overtimeHours], [5, 3, 2, 0, 1, 23, 40, 1]);
  const s = r.rows.find((x) => x.employeeId === 'sara')!;
  // Sara scheduled Mon, Tue, Wed (Thu holiday, Fri+Sat off, today not started) = 3; leave Mon; absent Wed.
  assert.deepEqual([s.scheduledDays, s.daysPresent, s.leaveDays, s.absentDays, s.hours], [3, 1, 1, 1, 5]);
  assert.deepEqual(r.todayList.map((t) => t.status), ['NOT_PUNCHED', 'NOT_YET']);
  assert.deepEqual([r.totals.notPunched, r.totals.notYet, r.totals.rangeHours, r.totals.rangeAbsentDays], [1, 1, 28, 3]);
});

test('attendance overview: freelancer is present only on task days, never absent', () => {
  const r = attendanceOverview({
    employees: [{ id: 'f', schedule: { startMinutes: 480, standardMinutes: 480, weekendDays: [5] }, onTaskOnly: true }],
    days: [{ employeeId: 'f', day: '2026-11-03', minutes: 120, late: false, firstIn: null, overtimeMinutes: 0 }],
    leaves: [], holidays: [], from: '2026-11-02', to: '2026-11-08', today: '2026-11-08', nowMinutes: 600, punchedOut: new Set(),
  });
  assert.deepEqual([r.rows[0].daysPresent, r.rows[0].absentDays, r.rows[0].scheduledDays, r.rows[0].hours], [1, 0, 0, 2]);
  assert.equal(r.todayList[0].status, 'NO_TASK');
  assert.equal(r.totals.notPunched, 0);
});
