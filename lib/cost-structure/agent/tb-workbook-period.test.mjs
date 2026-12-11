import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { matchesNativeTbFiscalScope } from './tb-workbook-period.ts';

function make(ytd,offset=2) {
 const wb=XLSX.utils.book_new(), cells=Array(offset).fill(null);
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
  [...cells,null,ytd,'FY 2026 1 - 10','Variance','Amount'],
  [...cells,'FS Item/Account','1 IDR','1 IDR','1 IDR'],
  [...cells,'Example SGG /61110001',3,2,1],
 ]),'TB');
 return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
}
test('fiscal header must pin the same period rather than a helper month or stale workbook',()=>{
 const scope={companyCode:'2000',fiscalYear:2026,fiscalPeriod:11};
 assert.equal(matchesNativeTbFiscalScope(make('FY 2026    1 -  11'),scope),true);
 assert.equal(matchesNativeTbFiscalScope(make('FY 2026 01 - 11',3),{...scope,companyCode:'7000'}),true);
 assert.equal(matchesNativeTbFiscalScope(make('FY 2026 1 - 10'),scope),false);
 assert.equal(matchesNativeTbFiscalScope(make('FY 2025 1 - 11'),scope),false);
 assert.equal(matchesNativeTbFiscalScope(Buffer.from('not an workbook'),scope),false);
});
