import { test } from 'node:test';
import assert from 'node:assert/strict';
import { date, dateTime, dayMonth, setDateConfig, time } from './format.ts';

test('dates follow the workspace format; timestamps use its timezone, calendar dates never shift', () => {
  setDateConfig({ dateFormat: 'DD/MM/YYYY', timeFormat: '24h', timezone: 'Africa/Djibouti' });
  assert.equal(date('2026-11-27'), '27/11/2026');
  assert.equal(date('2026-11-27T00:00:00.000Z'), '27/11/2026', 'DATE column value');
  assert.equal(date('2026-11-27T22:30:00.000Z', 'en', true), '28/11/2026 01:30', 'UTC+3: next day');
  assert.equal(time('2026-11-27T11:05:00.000Z'), '14:05');

  setDateConfig({ dateFormat: 'MM/DD/YYYY', timeFormat: '12h', timezone: 'Asia/Kolkata' });
  assert.equal(date('2026-11-27T08:00:00.000Z', 'en', true), '11/27/2026 1:30 PM', 'UTC+5:30, 12-hour');
  assert.equal(time('2026-11-27T18:40:00.000Z'), '12:10 AM');

  setDateConfig({ dateFormat: 'DD MMM YYYY', timeFormat: '24h', timezone: 'UTC' });
  assert.equal(date('2026-03-05', 'fr'), '05 mars 2026');
  assert.equal(dayMonth('2026-03-05', 'en'), '05 Mar');
  assert.equal(dateTime('2026-11-02T09:00:00.000Z', 'en'), 'Mon 02 Nov 2026 09:00');

  setDateConfig({ dateFormat: 'YYYY-MM-DD' });
  assert.equal(date('2026-03-05'), '2026-03-05');
  assert.equal(dayMonth('2026-03-05'), '03-05');
  setDateConfig({ dateFormat: 'MMM DD, YYYY' });
  assert.equal(dayMonth('2026-03-05', 'en'), 'Mar 05');
  assert.equal(date(null), '—');
});
