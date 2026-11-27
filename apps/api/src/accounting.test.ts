import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  crossToBase,
  allowedNext, classifyLocation, D, documentTotals, contractLineText, formatNumber, haversineMeters, issueStock, normalizeLines, periodBounds, periodKey, validatePattern,
  receiveStock, settlement, workedMinutes,
} from './accounting';

const L = (accountId: string, debit: number, credit: number) =>
  ({ accountId, debit: D(debit), credit: D(credit), currencyCode: 'DJF', fxAmount: D(debit || credit), rate: D(1) });

test('spec §9.9 reference postings balance', () => {
  normalizeLines([L('AR', 100000, 0), L('SALES', 0, 100000)]);                  // customer invoice
  normalizeLines([L('BCI', 100000, 0), L('AR', 0, 100000)]);                    // customer payment
  normalizeLines([L('RENT', 50000, 0), L('BANK', 0, 50000)]);                   // rent
  normalizeLines([L('CAC', 50000, 0), L('BCI', 0, 50000)]);                     // transfer
  normalizeLines([L('INV', 30000, 0), L('AP', 0, 30000)]);                      // purchase
});

test('unbalanced, one-line, negative and two-sided entries are rejected', () => {
  assert.throws(() => normalizeLines([L('A', 100, 0), L('B', 0, 99)]), /unbalanced/);
  assert.throws(() => normalizeLines([L('A', 0, 0), L('B', 0, 0)]), /unbalanced/);
  assert.throws(() => normalizeLines([L('A', -5, 0), L('B', -5, 0)]), /positive/);
  assert.throws(() => normalizeLines([L('A', 5, 5), L('B', 0, 0)]), /either debit or credit/);
});

test('document totals with tax', () => {
  const t = documentTotals([
    { qty: D(3), unitPrice: D('1000.005'), taxRate: D(10) },
    { qty: D(1), unitPrice: D(500), taxRate: D(0) },
  ]);
  assert.equal(t.subtotal.toString(), '3500.02');
  assert.equal(t.taxTotal.toString(), '300');
  assert.equal(t.total.toString(), '3800.02');
});

test('moving weighted average cost', () => {
  let b = { qty: D(0), value: D(0) };
  b = receiveStock(b, D(10), D(100)).next;   // 10 @ 100
  b = receiveStock(b, D(10), D(130)).next;   // 10 @ 130 -> avg 115
  const out = issueStock(b, D(5));
  assert.equal(out.unitCost.toString(), '115');
  assert.equal(out.value.toString(), '575');
  const all = issueStock(out.next, D(15));
  assert.equal(all.next.qty.toString(), '0');
  assert.equal(all.next.value.toString(), '0', 'full issue leaves no residue');
  assert.throws(() => issueStock(all.next, D(1)), /Insufficient stock/);
});

test('realized FX gain/loss on settlement', () => {
  // Invoice USD 100 booked at 177; paid at 178 -> gain 100 DJF
  const gain = settlement(D(100), D(178), [{ fx: D(100), docRate: D(177) }]);
  assert.equal(gain.bankBase.toString(), '17800');
  assert.equal(gain.allocatedBase.toString(), '17700');
  assert.equal(gain.fxDiff.toString(), '100');
  // Paid 150 against a 100 invoice: 50 unallocated at payment rate, no FX on it
  const adv = settlement(D(150), D(176), [{ fx: D(100), docRate: D(177) }]);
  assert.equal(adv.unallocatedBase.toString(), '8800');
  assert.equal(adv.fxDiff.toString(), '-100');
  assert.throws(() => settlement(D(10), D(1), [{ fx: D(11), docRate: D(1) }]), /exceed/);
});

test('geofence classification', () => {
  const site = { lat: 11.5886, lng: 43.1456, radius: 150 };
  const now = new Date('2026-11-25T08:00:00Z');
  assert.ok(Math.abs(haversineMeters(11.5886, 43.1456, 11.5895, 43.1456) - 100) < 2);
  assert.equal(classifyLocation({ lat: 11.5895, lng: 43.1456, accuracy: 20 }, site, null, now).status, 'WITHIN_GEOFENCE');
  assert.equal(classifyLocation({ lat: 11.6, lng: 43.1456, accuracy: 20 }, site, null, now).status, 'OUTSIDE_GEOFENCE');
  assert.equal(classifyLocation({}, site, null, now).status, 'LOCATION_UNAVAILABLE');
  assert.equal(classifyLocation({ lat: 11.5886, lng: 43.1456, accuracy: 900 }, site, null, now).status, 'ACCURACY_INSUFFICIENT');
  assert.equal(classifyLocation({ lat: 11.5886, lng: 43.1456, accuracy: 0 }, site, null, now).status, 'SUSPICIOUS');
  // 500 km in 10 minutes
  const prev = { lat: 15.5, lng: 43.1, at: new Date(now.getTime() - 600_000) };
  assert.equal(classifyLocation({ lat: 11.5886, lng: 43.1456, accuracy: 10 }, site, prev, now).status, 'SUSPICIOUS');
});

test('attendance sequencing and worked minutes', () => {
  assert.deepEqual(allowedNext(null), ['PUNCH_IN']);
  assert.deepEqual(allowedNext('BREAK_START'), ['BREAK_END']);
  const t = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 25, h, m));
  const ev = [
    { eventType: 'PUNCH_IN', at: t(8) }, { eventType: 'BREAK_START', at: t(12) },
    { eventType: 'BREAK_END', at: t(13) }, { eventType: 'PUNCH_OUT', at: t(17, 30) },
  ];
  assert.equal(workedMinutes(ev), 8 * 60 + 30);
  assert.equal(workedMinutes(ev.slice(0, 1), t(9)), 60, 'open session counts up to now');
});

test('period bounds', () => {
  const { start, end } = periodBounds('2026-02');
  assert.equal(start.toISOString().slice(0, 10), '2026-02-01');
  assert.equal(end.toISOString().slice(0, 10), '2026-02-28');
  assert.throws(() => periodBounds('2026-13'));
});

test('zero is not positive (regression: decimal.js isPositive() is true for 0)', () => {
  assert.throws(() => receiveStock({ qty: D(0), value: D(0) }, D(0), D(1)), /positive/);
  assert.throws(() => issueStock({ qty: D(5), value: D(50) }, D(0)), /positive/);
});

test('discounts: line %, document % and amount, spread before tax', () => {
  const lines = [
    { qty: D(2), unitPrice: D(10000), taxRate: D(10), discountPct: D(10) }, // 20,000 − 10% = 18,000
    { qty: D(1), unitPrice: D(12000), taxRate: D(0) },                     // 12,000
  ];
  const pct = documentTotals(lines, { type: 'PERCENT', value: D(10) });   // −3,000 on 30,000
  assert.equal(pct.subtotal.toString(), '30000');
  assert.equal(pct.discountAmount.toString(), '3000');
  assert.deepEqual(pct.computed.map((l) => l.netAmount.toString()), ['16200', '10800']);
  assert.equal(pct.taxTotal.toString(), '1620');
  assert.equal(pct.total.toString(), '28620');
  const amt = documentTotals([{ qty: D(3), unitPrice: D(1), taxRate: D(0) }, { qty: D(3), unitPrice: D(1), taxRate: D(0) }, { qty: D(3), unitPrice: D(1), taxRate: D(0) }], { type: 'AMOUNT', value: D(1) });
  assert.equal(amt.computed.reduce((s, l) => s.add(l.netAmount), D(0)).toString(), '8', 'rounding absorbed: shares sum exactly to the discount');
  assert.throws(() => documentTotals(lines, { type: 'AMOUNT', value: D(999999) }), /exceed/);
  assert.throws(() => documentTotals([{ qty: D(1), unitPrice: D(1), taxRate: D(0), discountPct: D(101) }]), /between 0 and 100/);
  assert.equal(documentTotals(lines).total.toString(), '31800', 'no document discount: 30,000 + 10% tax on 18,000');
});

test('naming series: tokens, padding, reset keys and validation', () => {
  const d = new Date(Date.UTC(2026, 9, 28));
  assert.equal(formatNumber('INV-{#####}', 358, d), 'INV-00358');
  assert.equal(formatNumber('FAC/{YY}{MM}/{####}', 7, d), 'FAC/2610/0007');
  assert.equal(formatNumber('QT-{YYYY}-{DD}-{###}', 12345, d), 'QT-2026-28-12345', 'counter grows past its padding');
  assert.equal(periodKey('YEARLY', d), '2026');
  assert.equal(periodKey('MONTHLY', d), '2026-10');
  assert.equal(periodKey('NEVER', d), null);
  validatePattern('INV-{YYYY}-{####}', 'YEARLY');
  validatePattern('{#####}', 'NEVER');
  assert.throws(() => validatePattern('INV-', 'NEVER'), /exactly one counter/);
  assert.throws(() => validatePattern('INV-{##}-{##}', 'NEVER'), /exactly one counter/);
  assert.throws(() => validatePattern('INV-{####}', 'YEARLY'), /yearly reset/);
  assert.throws(() => validatePattern('INV-{YYYY}-{####}', 'MONTHLY'), /monthly reset/);
  assert.throws(() => validatePattern('INV-{ABC}-{####}', 'NEVER'), /Unknown token/);
  assert.throws(() => validatePattern('INV<script>{####}', 'NEVER'), /Only letters/);
});
test('contract invoice line: title, "For <period>", description', () => {
  assert.equal(contractLineText('Monthly IT Support', 'Remote + on-site support', new Date(Date.UTC(2027, 0, 1)), 1),
    'Monthly IT Support\nFor January 2027\nRemote + on-site support');
  assert.equal(contractLineText('Support', null, new Date(Date.UTC(2027, 0, 1)), 3), 'Support\nFor January – March 2027');
  assert.equal(contractLineText('Support', '', new Date(Date.UTC(2026, 10, 1)), 3), 'Support\nFor November 2026 – January 2027');
  assert.equal(contractLineText('Support', null, new Date(Date.UTC(2027, 0, 1)), 12), 'Support\nFor January – December 2027');
});
test('cross rates: 1 USD = 178 DJF = 92 INR = 3.6725 AED → rates to DJF', () => {
  const r = crossToBase('USD', 'DJF', { DJF: '178', INR: '92', AED: '3.6725' });
  assert.deepEqual(r, { USD: '178', INR: '1.93478261', AED: '48.46834581' });
  assert.deepEqual(crossToBase('DJF', 'DJF', { USD: '0.0056179775' }), { USD: '178.00000089' }, 'quoted in base: 1 DJF = x USD');
  assert.throws(() => crossToBase('USD', 'DJF', { INR: '92' }), /DJF equal 1 USD/);
});
