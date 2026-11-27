import { test } from 'node:test';
import assert from 'node:assert/strict';
import { D } from './accounting';
import { computePay, defaultBrackets, itsFor, lateDeduction, NO_INPUTS } from './payroll';

const brackets = defaultBrackets().map((b) => ({ lowerBound: D(b.lowerBound), upperBound: D(b.upperBound), taxAmount: D(b.taxAmount) }));
const rules = { daysPerMonth: 30, lateRatePerMinute: D(8), lateRounding: D(500) };
const emp = (base: number, seniority: number, cnss: number, declaration = 'DECLARED') => ({ base: D(base), seniority: D(seniority), cnss: D(cnss), declaration });
const inp = (x: Partial<{ absentDays: number; lateMinutes: number; advance: number; bonus: number; otherDeduction: number }>) => ({
  ...NO_INPUTS, ...(x.absentDays !== undefined && { absentDays: D(x.absentDays) }), lateMinutes: x.lateMinutes ?? 0,
  ...(x.advance !== undefined && { advance: D(x.advance) }), ...(x.bonus !== undefined && { bonus: D(x.bonus) }),
  ...(x.otherDeduction !== undefined && { otherDeduction: D(x.otherDeduction) }),
});

test('ITS brackets match the reference payroll', () => {
  assert.equal(itsFor(D(49_999), brackets).toNumber(), 0);
  assert.equal(itsFor(D(78_208), brackets).toNumber(), 7_400);
  assert.equal(itsFor(D(124_080), brackets).toNumber(), 14_150);
  assert.equal(itsFor(D(131_600.9), brackets).toNumber(), 15_650, 'matched in whole francs');
  assert.throws(() => itsFor(D(250_000), brackets), /No ITS bracket/);
});

test('declared employee: CNSS and ITS come off before gross (reference rows)', () => {
  const om = computePay(emp(80_000, 3_200, 4_992), NO_INPUTS, rules, brackets);
  assert.deepEqual([om.its.toNumber(), om.gross.toNumber()], [7_400, 70_808]);
  const h = computePay(emp(100_000, 32_000, 7_920), inp({ lateMinutes: 1_496, advance: 60_000, bonus: 19_290 }), rules, brackets);
  assert.deepEqual([h.its.toNumber(), h.gross.toNumber(), h.lateDeduction.toNumber()], [14_150, 109_930, 12_000]);
  assert.equal(h.net.toNumber(), 109_930 - 60_000 - 12_000);
  assert.equal(h.netBonus.toNumber(), h.net.toNumber() + 19_290);
  assert.equal(h.totalCost.toNumber(), 132_000 - 12_000 + 19_290, 'expense = earnings − late + bonus');
});

test('late minutes round to the nearest step', () => {
  assert.deepEqual([450, 635, 552, 802].map((m) => lateDeduction(m, rules).toNumber()), [3_500, 5_000, 4_500, 6_500]);
  assert.equal(lateDeduction(10, { ...rules, lateRounding: D(0) }).toNumber(), 80);
});

test('undeclared and fixed pay', () => {
  const u = computePay(emp(30_000, 13_800, 999, 'UNDECLARED'), inp({ lateMinutes: 635, advance: 35_000 }), rules, brackets);
  assert.deepEqual([u.cnss.toNumber(), u.its.toNumber(), u.gross.toNumber(), u.net.toNumber()], [0, 0, 43_800, 43_800 - 35_000 - 5_000]);
  const f = computePay(emp(350_000, 0, 0, 'FIXED'), inp({ absentDays: 3, lateMinutes: 100 }), rules, brackets);
  assert.deepEqual([f.gross.toNumber(), f.net.toNumber(), f.absenceDeduction.toNumber(), f.lateDeduction.toNumber()], [350_000, 350_000, 0, 0]);
});

test('absence = base / days per month × days, before tax', () => {
  const a = computePay(emp(60_000, 0, 0), inp({ absentDays: 2 }), rules, brackets);
  assert.deepEqual([a.absenceDeduction.toNumber(), a.its.toNumber(), a.gross.toNumber()], [4_000, 4_400, 51_600]);
});
