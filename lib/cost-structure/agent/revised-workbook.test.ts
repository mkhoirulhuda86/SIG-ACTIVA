import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { buildRevisedWorkbook, REVISION_SHEET } from './revised-workbook';
import type { DesktopMaster } from './desktop-workbook';
import type { computeDesktopCostPackage } from './compact-engine';
type Packet=ReturnType<typeof computeDesktopCostPackage>['body'];

for(const companyCode of ['2000','7000'] as const)test(`revises TB ${companyCode}, retains original sheets and live formulas, reconciles exact group totals`,()=>{
  const scope={companyCode,fiscalYear:2026,fiscalPeriod:11};
  const group: 'HPP'|'ADUM'=companyCode==='7000'?'HPP':'ADUM';
  const baseline=companyCode==='7000'?'478417358778.00':'900.00';
  const first=companyCode==='7000'?'478417358178.00':'300.00';
  const deltaA=companyCode==='7000'?'-479581536.00':'-20.00';
  const deltaB=companyCode==='7000'?'1638471985.00':'40.00';
  const resultA=companyCode==='7000'?'477937776642.00':'280.00';
  const resultB=companyCode==='7000'?'1638472585.00':'640.00';
  const final=companyCode==='7000'?'479576249227.00':'920.00';
  const item=(natureId:number,natureCode:string,amount:string):Packet['natureTotals'][number]=>({costGroupId:1,natureId,groupCode:group,natureCode,amount});
  const digest='a'.repeat(64);
  const base={scope,sourceSha256:digest,mappingSha256:digest,adjustmentSha256:'b'.repeat(64),engine:'fixture',
    natureTotals:[item(11,'COGS_BUILDING',first),item(12,'BAHAN_BAKU','600.00')],groupTotals:[{group,amount:baseline}],companyTotal:baseline} as Packet;
  const corrected={...base,adjustmentSha256:'c'.repeat(64),companyTotal:final,groupTotals:[{group,amount:final}],
    natureTotals:[item(11,'COGS_BUILDING',resultA),item(12,'BAHAN_BAKU',resultB)]};
  const adjustment=(adjustmentId:number,natureId:number,natureCode:string,amount:string):DesktopMaster['adjustments'][number]=>({
    adjustmentId,impactKind:companyCode==='7000'?'HPP_BASIS_AND_NATURE':'NATURE',costGroupId:1,
    groupCode:group,natureId,natureCode,coaId:null,amount,reason:'=Lembar audit asli',reference:'Draf & koreksi',targetActive:true,natureCalculationType:'MAPPED'});
  const master={scope,revision:1,coaDirectory:[],mappings:[],natures:[],adjustments:[
    adjustment(1,11,'COGS_BUILDING',deltaA),adjustment(2,12,'BAHAN_BAKU',deltaB),
  ]};
  const old=XLSX.utils.book_new();const originalSheet=XLSX.utils.aoa_to_sheet([[1,2]]);
  originalSheet.B1={v:2,t:'n',f:'A1*2',z:'#,##0.00'};XLSX.utils.book_append_sheet(old,originalSheet,'Asli');
  const raw=XLSX.write(old,{type:'buffer',bookType:'xlsx'});
  const next=buildRevisedWorkbook(raw,master,base,corrected);
  const read=XLSX.read(next,{type:'buffer',cellNF:true});
  assert.deepEqual(read.SheetNames,['Asli',REVISION_SHEET]);
  assert.equal(read.Sheets.Asli.B1.f,'A1*2');assert.equal(read.Sheets.Asli.B1.z,'#,##0.00');
  assert.equal(read.Sheets[REVISION_SHEET].D6.f,'ROUND(SUM(E16)-0,2)');
  assert.equal(read.Sheets[REVISION_SHEET].E6.f,'ROUND(C6+D6,2)');
  assert.equal(read.Sheets[REVISION_SHEET].E11.f,'SUM(E6:E7)');
  assert.equal(read.Sheets[REVISION_SHEET].E11.v,Number(final));
  assert.equal(read.Sheets[REVISION_SHEET].G15.v,'=Lembar audit asli');
  assert.equal(read.Sheets[REVISION_SHEET].G15.f,undefined);
  assert.throws(()=>buildRevisedWorkbook(raw,master,base,{...corrected,companyTotal:'2.00'}),/tidak cocok/);
  assert.throws(()=>buildRevisedWorkbook(next,master,base,corrected),/tidak cocok/);
});
