import test from 'node:test';
import assert from 'node:assert/strict';
import { handakPartnerPeriod, handakPeriodLabel, handakPeriodEnd, isHandakPartnerRow, parseHandakAmount, parseHandakDate } from './accrual-handak-import.ts';

test('only explicit HANDAK report name and exact month/year are recognized', () => {
  assert.deepEqual(handakPartnerPeriod(' Bon  Handak bulan Desember 2026 '), { year:2026, month:12, label:'Des 2026' });
  assert.deepEqual(handakPartnerPeriod('BON HANDAK BULAN JAN 2027'), { year:2027, month:1, label:'Jan 2027' });
  assert.equal(handakPartnerPeriod('BON HANDAK'), null);
  assert.equal(handakPartnerPeriod('BON HANDAK BULAN DESEMBER 2926'), null);
  assert.equal(handakPartnerPeriod('LAINNYA BON HANDAK BULAN DESEMBER 2026'), null);
  assert.deepEqual(handakPeriodLabel('Des 2026'), {year:2026,month:12,label:'Des 2026'});
});
test('global HANDAK route does not override real PO, other company or cost center', () => {
  const row = {poNumber:'',partnerOrder:'',companyCode:'7000',costCenter:'7203133901',partnerObject:'BON HANDAK BULAN DESEMBER 2026'};
  assert.equal(isHandakPartnerRow(row), true);
  assert.equal(isHandakPartnerRow({...row, partnerOrder:'SAP-REF'}), true);
  assert.equal(isHandakPartnerRow({...row, poNumber:'6600000001'}), false);
  assert.equal(isHandakPartnerRow({...row, companyCode:'2000'}), false);
  assert.equal(isHandakPartnerRow({...row, costCenter:'7203133902'}), false);
  assert.equal(isHandakPartnerRow({...row, partnerObject:'LAINNYA'}), false);
});
test('currency formatting does not truncate millions or partially parse invalid input', () => {
  assert.equal(parseHandakAmount('1.234.567'),1234567);
  assert.equal(parseHandakAmount('1,234,567'),1234567);
  assert.equal(parseHandakAmount('1.234.567,50'),1234567.5);
  assert.equal(parseHandakAmount('1,234,567.50'),1234567.5);
  assert.equal(parseHandakAmount('1234567'),1234567);
  assert.equal(parseHandakAmount('1.234,50-'),-1234.5);
  assert.equal(parseHandakAmount('1234bad'), null);
  assert.equal(parseHandakAmount('0'),null);
});
test('source date or explicit fallback must be valid and consistent with HANDAK month', () => {
  const period = handakPartnerPeriod('BON HANDAK BULAN DESEMBER 2026');
  assert.equal(parseHandakDate('2026-12-20',period).toISOString(),'2026-12-20T00:00:00.000Z');
  assert.equal(parseHandakDate('21.12.2026',period).toISOString(),'2026-12-21T00:00:00.000Z');
  assert.equal(parseHandakDate('12/21/26',period).toISOString(),'2026-12-21T00:00:00.000Z');
  assert.equal(parseHandakDate('12/1/26',period).toISOString(),'2026-12-01T00:00:00.000Z');
  assert.equal(parseHandakDate('2026-11-21',period),null);
  assert.equal(parseHandakDate('2026-12-32',period),null);
  assert.equal(parseHandakDate('2/3/26'),null);
  assert.equal(parseHandakDate('',period),null);
});

test('approved closing date fallback is month-end, including leap years', () => {
  assert.equal(handakPeriodEnd(handakPartnerPeriod('BON HANDAK BULAN DESEMBER 2026')), '2026-12-31');
  assert.equal(handakPeriodEnd(handakPartnerPeriod('BON HANDAK BULAN FEBRUARI 2028')), '2028-02-29');
  assert.equal(handakPeriodEnd(handakPartnerPeriod('BON HANDAK BULAN FEBRUARI 2027')), '2027-02-28');
});
