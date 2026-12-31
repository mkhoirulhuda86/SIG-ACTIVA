import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { detectSource, sourceDefinitions } from './source-registry';
import { parseWorkbook } from './workbook';
import { parseWorkbook as parseDesktopWorkbook } from './workbook-desktop';
import { parseCompany2000SiTotals, parseCompany2000Rincian } from '../calculations/company-2000-si-adapter';
import { calculateLocalTbWorkbook, type DesktopMaster } from '../agent/desktop-workbook';
import { evaluateCompany2000HistoricalSupport } from '../reconciliation/company-2000-source-control-policy';
import type { ParsedWorkbook } from './types';

function fixture(native: boolean, derivative: boolean) {
  const book = XLSX.utils.book_new();
  const append = (name:string, rows:unknown[][]) => XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
  // Synthetic values, never a real workbook. Exact verified sheet layout only.
  append('CS SIG', [['Total Umum & Administrasi',null,1.25],['Total Pemasaran',null,derivative?1.5:2]]);
  append('Rincian Biaya',[['G/L acc','ADM','PSR'],['60000001',1250,null],['60000002',null,2000]]);
  append('TB',native?[[null,'FY 2026 1 - 11','FY 2026 1 - 10','Variance'],
    ['FS Item/Account','1 IDR','1 IDR','1 IDR'],['Test ADUM SGG /60000001',1250,0,1250],
    ['Test PASAR SGG /60000002',2000,0,2000]]:
    [['Account','Description','Amount'],['60000001','Test ADUM',1250],['60000002','Test PASAR',2000]]);
  append('cc_adm',[['Cost Elements','Act. Costs'],['60000001 Test ADUM',1250],['* Debit',1250]]);
  append('cc_psr',[['Cost Elements','Act. Costs'],['60000002 Test PASAR',2000],['* Debit',2000]]);
  if(derivative) append('cc_drv',[['Test report',null,null,null,'Cost Elements','Act. Costs'],
    [null,null,null,null,'60000002 Test PASAR',500],[null,null,null,null,'* Debit',500]]);
  append('Control',[['Test control']]);
  return book;
}
const bytes=(w:XLSX.WorkBook):Uint8Array=>XLSX.write(w,{type:'buffer',bookType:'xlsx'});
const support=(parsed:ParsedWorkbook)=>parsed.rows.map((r,i)=>({
  id:i+1,logicalSourceCode:r.logicalSourceCode,sourceRowNumber:r.sourceRowNumber,rawData:r.rawDataJson
}));

test('2000 native aliases are exact and do not weaken required production source for 7000',()=>{
  assert.equal(sourceDefinitions('2000').find(x=>x.code==='CC_PROD')?.required,false);
  assert.equal(sourceDefinitions('7000').find(x=>x.code==='CC_PROD')?.required,true);
  assert.deepEqual(sourceDefinitions('2000').filter(x=>x.required).map(x=>x.code).sort(),
    ['AUDIT_RINCIAN','CC_ADUM','CC_PASAR','TB']);
  assert.equal(detectSource('cc_psr','2000')?.code,'CC_PASAR');
  assert.equal(detectSource('CC PSR archive','2000'),undefined);
  assert.equal(detectSource('CS SIG','2000')?.code,'AUDIT_SI');
  assert.equal(detectSource('CS SIG archive','2000'),undefined);
  assert.equal(detectSource('cc_psr','7000'),undefined);
  assert.equal(detectSource('CS SIG','7000'),undefined);
  assert.equal(detectSource('cc pasar','7000')?.code,'CC_PASAR');
  assert.equal(detectSource('SI','7000')?.code,'AUDIT_GHOPO');
});

for(const [name,parse] of [['upload',parseWorkbook],['desktop',parseDesktopWorkbook]] as const){
  test(name+' recognizes native 2000 sheet aliases and retained normalized SI lineage',async()=>{
    const result=await parse(bytes(fixture(false,false)),'2000');
    assert.deepEqual(result.issues.filter(x=>x.severity==='ERROR'),[]);
    assert.equal(result.sources.some(x=>x.code==='CC_PROD'),false);
    assert.equal(result.sources.find(x=>x.code==='CC_PASAR')?.sheetName,'cc_psr');
    assert.equal(result.sources.find(x=>x.code==='AUDIT_SI')?.sheetName,'CS SIG');
    const parsed=support(result);
    const totals=parseCompany2000SiTotals(parsed);
    assert.equal(totals.adumTotal.toFixed(2),'1250.00');
    assert.equal(totals.pasarTotal.toFixed(2),'2000.00');
    assert.equal(parseCompany2000Rincian(parsed).PASAR[0]?.amount.toFixed(2),'2000.00');
    assert.deepEqual(evaluateCompany2000HistoricalSupport(parsed).readyByGroup,{ADUM:true,PASAR:true});
    assert.equal(result.rows.find(x=>x.logicalSourceCode==='AUDIT_SI')?.rawDataJson.COLUMN_1,'Total Umum & Administrasi');
  });
  test(name+' rejects ambiguous aliases and missing required sources',async()=>{
    const w=fixture(false,false);
    XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet([['Cost Elements','Act. Costs']]),'CC PASAR');
    XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet([['TOTAL ADUM',1.25]]),'SI');
    const duplicate=await parse(bytes(w),'2000');
    assert.equal(duplicate.issues.filter(x=>x.issueCode==='SOURCE_AMBIGUOUS').length,2);
    const missing=fixture(false,false);
    missing.SheetNames=missing.SheetNames.filter(x=>x!=='cc_psr');
    delete missing.Sheets.cc_psr;
    const result=await parse(bytes(missing),'2000');
    assert.ok(result.issues.some(x=>x.issueCode==='REQUIRED_SOURCE_MISSING'&&x.message.includes('CC_PASAR')));
    const other=await parse(bytes(fixture(false,false)),'7000');
    assert.ok(other.issues.some(x=>x.issueCode==='REQUIRED_SOURCE_MISSING'&&x.message.includes('CC_PROD')));
    assert.ok(other.issues.some(x=>x.issueCode==='REQUIRED_SOURCE_MISSING'&&x.message.includes('CC_PASAR')));
  });
}

test('Company 2000 native SAP workbook builds the compact package without missing CC_PROD or fabricated values',async()=>{
  const master:DesktopMaster={
    scope:{companyCode:'2000',fiscalYear:2026,fiscalPeriod:11},revision:1,
    coaDirectory:[{id:1,code:'60000001'},{id:2,code:'60000002'}],
    mappings:[
      {id:1,sourceLogicalCode:'CC_ADUM',coaId:1,mappingAction:'INCLUDE',costGroupId:1,natureId:11,
        groupCode:'ADUM',natureCode:'STAFF',targetActive:true,natureCalculationType:'MAPPED'},
      {id:2,sourceLogicalCode:'CC_PASAR',coaId:2,mappingAction:'INCLUDE',costGroupId:2,natureId:21,
        groupCode:'PASAR',natureCode:'MARKETING',targetActive:true,natureCalculationType:'MAPPED'}
    ],
    natures:[],adjustments:[],
  };
  const packet=await calculateLocalTbWorkbook(bytes(fixture(true,true)),master);
  assert.equal(packet.body.companyTotal,'2750.00');
  assert.equal(packet.body.groupTotals.find(x=>x.group==='ADUM')?.amount,'1250.00');
  assert.equal(packet.body.groupTotals.find(x=>x.group==='PASAR')?.amount,'1500.00');
  assert.equal(packet.body.detail.find(x=>x.source==='AUDIT_CC_DRV')?.finalAmount,'-500.00');
  assert.ok(packet.body.controls.every(x=>x.difference==='0.00'));
  assert.deepEqual(packet.body.auditRows.map(x=>[x.source,x.label,x.value]),
    [['AUDIT_SI','TOTAL ADUM','1.25'],['AUDIT_SI','TOTAL PASAR','1.5']]);
});
