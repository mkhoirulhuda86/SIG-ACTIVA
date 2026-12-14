import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { matchesNativeTbFiscalScope } from './tb-workbook-period';

const jan={companyCode:'2000',fiscalYear:2026,fiscalPeriod:1} as const;
function workbook(d='FY 2026  1 -  1',e='FY 2026  1 -  1',unit='1 IDR',column='FS Item/Account'){
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
   ['', '', '', d,e,'Variance'],
   ['', '', column,'1 IDR',unit,'1 IDR'],
 ]),'tb');
 return Uint8Array.from(XLSX.write(wb,{bookType:'xlsx',type:'buffer'}));
}
test('January 2026 native headers require the exact C account, repeated D/E period and IDR units',()=>{
 assert.equal(matchesNativeTbFiscalScope(workbook(),jan),true);
 for(const bytes of [workbook(undefined,'FY 2025 1 - 1'),workbook(undefined,'FY 2026 1 - 0'),
  workbook(undefined,'FY 2026 1 - 2'),workbook(undefined,undefined,'USD'),
  workbook(undefined,undefined,undefined,'GL')])
  assert.equal(matchesNativeTbFiscalScope(bytes,jan),false);
 assert.equal(matchesNativeTbFiscalScope(workbook(),{...jan,companyCode:'7000'}),false);
 assert.equal(matchesNativeTbFiscalScope(workbook('FY 2025 1 - 1','FY 2025 1 - 1'),{...jan,fiscalYear:2025}),false);
 assert.equal(matchesNativeTbFiscalScope(workbook('FY 2026 1 - 2','FY 2026 1 - 1'),{...jan,fiscalPeriod:2}),true);
});
