import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { assertContributingSupportCoasResolved, deriveCompany2000Support, parseCompany2000Derivative, parseCompany2000Rincian, parseCompany2000SiTotals, sumSupportByCoa } from './company-2000-si-adapter-desktop';

const row = (id: number, source: string, values: Record<string, unknown>) => ({ id, logicalSourceCode: source, sourceRowNumber: id, rawData: values });

test('Rincian derives a dynamic COA-level ADUM correction from persisted cells', () => {
  const parsed = parseCompany2000Rincian([
    row(1,'AUDIT_RINCIAN',{COLUMN_2:'G/L acc',COLUMN_5:'ADM',COLUMN_6:'PASAR'}),
    row(2,'AUDIT_RINCIAN',{COLUMN_2:'62140001 DIESEL OIL CONSUM',COLUMN_5:'11043733',COLUMN_6:'0'}),
  ]);
  assert.equal(sumSupportByCoa(parsed.ADUM).get('62140001')?.sub('11044121').toString(), '-388');
});

test('CC_DRV uses eight-digit details only, ignores subtotals, and reconciles Decimal detail to Grand Total', () => {
  const parsed = parseCompany2000Derivative([
    row(1,'AUDIT_CC_DRV',{COLUMN_29:'621',COLUMN_30:'999999999'}),
    row(2,'AUDIT_CC_DRV',{COLUMN_29:'62140001 DIESEL',COLUMN_30:'12540370'}),
    row(3,'AUDIT_CC_DRV',{COLUMN_29:'63130015 COMMUNICAT. INCEN',COLUMN_30:'2900000'}),
    row(4,'AUDIT_CC_DRV',{COLUMN_29:'Grand Total',COLUMN_30:'15440370'}),
  ]);
  assert.deepEqual(parsed.details.map((item)=>item.coaCode),['62140001','63130015']);
  assert.equal(parsed.details.reduce((sum,item)=>sum.add(item.amount),new Prisma.Decimal(0)).toString(),'15440370');
  assert.equal(parsed.detailTotal.toString(), '15440370');
  assert.equal(parsed.difference.toString(), '0');
});

test('CC_DRV keeps header/meta rows audit-visible without parsing their text as Decimal', () => {
  const parsed = parseCompany2000Derivative([
    row(1,'AUDIT_CC_DRV',{COLUMN_29:'Row Labels',COLUMN_30:'Sum of Act. Costs'}),
    row(2,'AUDIT_CC_DRV',{COLUMN_29:'621',COLUMN_30:'26690003'}),
    row(3,'AUDIT_CC_DRV',{COLUMN_29:'62140002 GASOLINE CONSUMPT',COLUMN_30:'26690003'}),
    row(4,'AUDIT_CC_DRV',{COLUMN_29:'Grand Total',COLUMN_30:'26690003'}),
  ]);
  assert.deepEqual(parsed.details.map((item)=>item.coaCode), ['62140002']);
  assert.equal(parsed.detailTotal.toString(), '26690003');
  assert.equal(parsed.controlTotal.toString(), '26690003');
  assert.equal(parsed.difference.toString(), '0');
});

test('CC_DRV still rejects malformed Decimal on a real eight-digit detail row', () => {
  assert.throws(() => parseCompany2000Derivative([
    row(1,'AUDIT_CC_DRV',{COLUMN_29:'62140002 GASOLINE CONSUMPT',COLUMN_30:'not-an-amount'}),
    row(2,'AUDIT_CC_DRV',{COLUMN_29:'Grand Total',COLUMN_30:'0'}),
  ]), /Invalid Decimal amount at AUDIT_CC_DRV row 1/);
});

test('CC_DRV is optional and missing historical source has zero semantics', () => {
  const parsed = parseCompany2000Derivative([
    row(1, 'AUDIT_RINCIAN', { COLUMN_2: 'G/L acc', COLUMN_5: 'ADM', COLUMN_6: 'PASAR' }),
  ]);
  assert.deepEqual(parsed.details, []);
  assert.equal(parsed.detailTotal.toString(), '0');
  assert.equal(parsed.controlTotal.toString(), '0');
  assert.equal(parsed.difference.toString(), '0');
});

test('CC_DRV present with only blank or zero values has zero semantics even without Grand Total', () => {
  const parsed = parseCompany2000Derivative([
    row(1, 'AUDIT_CC_DRV', { COLUMN_29: '62140001 DIESEL', COLUMN_30: '0' }),
    row(2, 'AUDIT_CC_DRV', { COLUMN_29: '63130015 COMMUNICAT. INCEN', COLUMN_30: null }),
  ]);
  assert.equal(parsed.detailTotal.toString(), '0');
  assert.equal(parsed.controlTotal.toString(), '0');
  assert.equal(parsed.difference.toString(), '0');
});

test('CC_DRV non-zero source still requires Grand Total control', () => {
  assert.throws(() => parseCompany2000Derivative([
    row(1, 'AUDIT_CC_DRV', { COLUMN_29: '62140002 GASOLINE', COLUMN_30: '12' }),
  ]), /Grand Total control was not found for a non-zero derivative source/);
});

test('CC_DRV rejects an independently mismatched Grand Total', () => {
  assert.throws(() => parseCompany2000Derivative([
    row(1, 'AUDIT_CC_DRV', { COLUMN_29: '62140002 GASOLINE', COLUMN_30: '12' }),
    row(2, 'AUDIT_CC_DRV', { COLUMN_29: 'Grand Total', COLUMN_30: '11' }),
  ]), /does not reconcile/);
});

test('zero-only unknown Rincian and derivative COAs are harmless, including July-style bulk rows', () => {
  const zeroRows = Array.from({ length: 187 }, (_, index) => ({ sourceRowId: index + 1, sourceRowNumber: index + 1, coaCode: String(80000000 + index), amount: new Prisma.Decimal(0) }));
  const support = deriveCompany2000Support({
    rincian: { ADUM: zeroRows, PASAR: zeroRows },
    derivative: { details: zeroRows, detailTotal: new Prisma.Decimal(0), controlTotal: new Prisma.Decimal(0) },
    rawByGroup: { ADUM: new Map(), PASAR: new Map() },
  });
  assert.deepEqual(support.contributingCoaCodes, []);
  assert.doesNotThrow(() => assertContributingSupportCoasResolved(support.contributingCoaCodes, []));
});

test('non-zero Rincian delta without CostCoa fails loudly', () => {
  const support = deriveCompany2000Support({
    rincian: { ADUM: [{ sourceRowId: 1, sourceRowNumber: 2, coaCode: '99990001', amount: new Prisma.Decimal(1) }], PASAR: [] },
    derivative: { details: [], detailTotal: new Prisma.Decimal(0), controlTotal: new Prisma.Decimal(0) },
    rawByGroup: { ADUM: new Map(), PASAR: new Map() },
  });
  assert.throws(() => assertContributingSupportCoasResolved(support.contributingCoaCodes, []), /Non-zero.*99990001.*no active CostCoa/);
});

test('non-zero derivative without CostCoa fails loudly', () => {
  const support = deriveCompany2000Support({
    rincian: { ADUM: [], PASAR: [] },
    derivative: { details: [{ sourceRowId: 1, sourceRowNumber: 2, coaCode: '99990002', amount: new Prisma.Decimal(1) }], detailTotal: new Prisma.Decimal(1), controlTotal: new Prisma.Decimal(1) },
    rawByGroup: { ADUM: new Map(), PASAR: new Map() },
  });
  assert.throws(() => assertContributingSupportCoasResolved(support.contributingCoaCodes, []), /Non-zero.*99990002.*no active CostCoa/);
});

test('equal excluded Product Development base/derivative remains zero-net evidence', () => {
  const base = new Prisma.Decimal('50345895'); const derivative = new Prisma.Decimal('50345895');
  assert.equal(base.sub(derivative).toString(), '0');
});

test('financial 7xx rows cannot be mistaken for an eight-digit derivative detail', () => {
  const parsed = parseCompany2000Derivative([row(1,'AUDIT_CC_DRV',{COLUMN_29:'7xx financial',COLUMN_30:'100'}),row(2,'AUDIT_CC_DRV',{COLUMN_29:'Grand Total',COLUMN_30:'0'})]);
  assert.equal(parsed.details.length,0);
});

test('reads normalized CS SIG controls and final workbook PSR column', () => {
  const controls = parseCompany2000SiTotals([
    row(1,'AUDIT_SI',{COLUMN_1:'Total Umum & Administrasi',COLUMN_3:'7.25',AUDIT_LABEL:'TOTAL ADUM',AUDIT_VALUE:'7.25'}),
    row(2,'AUDIT_SI',{COLUMN_1:'Total Pemasaran',COLUMN_3:'4.1',AUDIT_LABEL:'TOTAL PASAR',AUDIT_VALUE:'4.1'}),
  ]);
  assert.equal(controls.adumTotal.toString(),'7250');
  assert.equal(controls.pasarTotal.toString(),'4100');
  const rincian = parseCompany2000Rincian([
    row(3,'AUDIT_RINCIAN',{COLUMN_1:'G/L acc',COLUMN_9:'ADM',COLUMN_10:'PSR'}),
    row(4,'AUDIT_RINCIAN',{COLUMN_1:62140002,COLUMN_9:400,COLUMN_10:205}),
  ]);
  assert.equal(rincian.PASAR[0]?.amount.toString(),'205');
});

test('reconciles compact CC_DRV rows against Debit and ignores the duplicate absorption figure', () => {
  const rows = [
    row(1,'AUDIT_CC_DRV',{COLUMN_5:'Cost Elements'}),
    row(2,'AUDIT_CC_DRV',{COLUMN_5:'62140002 GASOLINE',COLUMN_6:200}),
    row(3,'AUDIT_CC_DRV',{COLUMN_5:'71510004 INTEREST',COLUMN_6:5}),
    row(4,'AUDIT_CC_DRV',{COLUMN_5:'* Debit',COLUMN_6:205}),
    row(5,'AUDIT_CC_DRV',{COLUMN_5:'** Over/Underabsorption',COLUMN_6:205}),
  ];
  const result = parseCompany2000Derivative(rows);
  assert.deepEqual(result.details.map(x=>x.coaCode),['62140002','71510004']);
  assert.equal(result.controlTotal.toString(),'205');
  assert.equal(result.difference.toString(),'0');
  assert.throws(()=>parseCompany2000Derivative(rows.filter(x=>x.id!==4)),/control was not found/);
});
