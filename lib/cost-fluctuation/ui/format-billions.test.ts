import assert from 'node:assert/strict';
import test from 'node:test';
import { formatIdr, formatIdrBillions } from '../../../components/cost-fluctuation/analysis/formatting';

test('dashboard uses Indonesian billions with exactly two decimals', () => {
  assert.equal(formatIdrBillions('506478693855.00'), 'Rp\u00a0506,48 miliar');
  assert.equal(formatIdrBillions('-7454421357.00', true), '-Rp\u00a07,45 miliar');
  assert.equal(formatIdrBillions('1404980021', true), '+Rp\u00a01,40 miliar');
  assert.equal(formatIdrBillions('4999999.99'), 'Rp\u00a00,00 miliar');
  assert.equal(formatIdrBillions('5000000.00'), 'Rp\u00a00,01 miliar');
  assert.equal(formatIdrBillions('1111995000000'), 'Rp\u00a01.112,00 miliar');
  assert.equal(formatIdrBillions(null), '—');
});

test('detail tables show full rupiah rounded to a whole unit without changing the source', () => {
  assert.equal(formatIdr('506478693855.40'), 'Rp\u00a0506.478.693.855');
  assert.equal(formatIdr('-1404980021.50'), '-Rp\u00a01.404.980.022');
  assert.equal(formatIdr('0'), 'Rp\u00a00');
  assert.equal(formatIdr(null), '—');
});

test('abbreviated M is available for trend details without changing the default label',()=>{
  assert.equal(formatIdrBillions('1250000000.00',true,'M'),'+Rp\u00a01,25 M');
  assert.equal(formatIdrBillions('-1250000000.00',true,'M'),'-Rp\u00a01,25 M');
  assert.equal(formatIdrBillions('1250000000.00'),'Rp\u00a01,25 miliar');
});
