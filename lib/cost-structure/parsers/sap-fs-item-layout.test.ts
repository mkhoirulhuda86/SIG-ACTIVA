import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { parseWorkbook } from './workbook';

for (const [company, offset] of [['2000', 2], ['7000', 3]] as const) {
  test(`S_PL0: ${company} recognizes shifted SAP columns, disregards cached helpers`, async () => {
    const wb = XLSX.utils.book_new();
    const left = Array<null>(offset).fill(null);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      [...left, null, 'FY 2026 1 - 11', 'FY 2026 1 - 10', 'Variance', 'Description', 'Amount'],
      [...left, 'FS Item/Account', '1 IDR', '1 IDR', '1 IDR'],
      [...left, 'Calculated profit    SGG /*ERGEBNIS*', 10, 8, 2, 'Calculated profit', 2],
      [...left, 'Beban Uji   SGG /63110001', 1100, 1500, -400, 'wrong helper', 42],
      [...left, 'Subtotal    VC /63000000', 1100, 1500, -400, 'not a GL row', -400],
    ]), 'TB');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Cost Elements','Act. Costs',null,'COA','Amount'],
      ['63110001 Beban Uji',-400,null,'63110001',42],
      ['* Debit',-400],
    ]), 'cc_psr');
    const out = await parseWorkbook(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),company);
    const tb = out.rows.filter(r => r.logicalSourceCode === 'TB');
    assert.equal(tb.length,1);
    assert.equal(tb[0].coaCodeRaw,'63110001');
    assert.equal(tb[0].descriptionRaw,'Beban Uji');
    assert.equal(tb[0].amount,'-400');
    assert.equal(tb[0].sourceRowNumber,4);
    assert.equal(tb[0].rawDataJson['CURRENT YTD'],'1100');
    assert.equal(tb[0].rawDataJson['PREVIOUS YTD'],'1500');
    const psr = out.rows.filter(r => r.logicalSourceCode === 'CC_PASAR');
    assert.equal(psr[0]?.amount,'-400');
    assert.equal(psr[1]?.descriptionRaw,'* Debit');
  });
}

test('classic SAP header without verifiable G/L rows must not pass as zero activity', async () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    [null,null,null,'FY 2026 1 - 11','FY 2026 1 - 10','Variance'],
    ['Currency','Currency Type','FS Item/Account','1 IDR','1 IDR','1 IDR'],
    ['IDR','Company','Subtotal VC /63000000',1,2,-1],
  ]), 'TB');
  const result = await parseWorkbook(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}), '7000');
  assert.equal(result.issues.some(i => i.issueCode === 'SAP_TB_GL_MISSING' && i.severity === 'ERROR'), true);
});
