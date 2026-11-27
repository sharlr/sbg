// Run: node --test apps/web/lib/csv.test.ts   (Node ≥ 23 strips the types)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvNumber, csvObjects, parseCsv } from './csv.ts';
import { amountInWords } from './words.ts';

test('Excel CSV: semicolons, quotes, BOM, blank lines', () => {
  assert.deepEqual(parseCsv('﻿code;name\r\nE1;"Doe; ""JD"""\r\n\r\nE2;Ali\n'), [['code', 'name'], ['E1', 'Doe; "JD"'], ['E2', 'Ali']]);
  assert.deepEqual(parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(csvObjects('Employee Code;Late (min)\nE1;30'), [{ employee_code: 'E1', late_min: '30' }]);
});

test('numbers as Excel writes them', () => {
  assert.deepEqual(['50 000', '1,234', '12,5', '1.234,50', '', '300000'].map(csvNumber), ['50000', '1234', '12.5', '1234.50', '', '300000']);
});

test('amount in words', () => {
  assert.equal(amountInWords(350000), 'Three Hundred And Fifty Thousand Djibouti Francs Only');
  assert.equal(amountInWords(1_068_900), 'One Million Sixty Eight Thousand Nine Hundred Djibouti Francs Only');
  assert.equal(amountInWords(15), 'Fifteen Djibouti Francs Only');
});
