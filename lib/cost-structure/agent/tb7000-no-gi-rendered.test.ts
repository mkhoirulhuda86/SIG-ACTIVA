import {buildRevisedWorkbook,REVISION_SHEET} from './revised-workbook';
import type {DesktopMaster} from './desktop-workbook';
import type {computeDesktopCostPackage} from './compact-engine';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {readTb7000VerifiedNoGiCoal} from './tb7000-no-gi-rendered';
import {selectCompany7000CoalComponents,type AdapterSourceRow} from '../calculations/company-7000-source-adapter-desktop';
const low='112-100-0009',medium='112-100-0010';
const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:10};
const jobId='12345678-abcd-1234-abcd-1234567890ab';
const sort=(x:unknown):unknown=>Array.isArray(x)?x.map(sort):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort((x as Record<string,unknown>)[k])])):x;
function fixture(){
 const source='1'.repeat(64),m1='2'.repeat(64),mb='3'.repeat(64);
 const proof={jobId,scope,sourceSha256:source,kob1Sha256:source,m1Sha256:m1,mb51Sha256:mb,material:medium,
  plant:'7702',kob1DetailRows:0,m1NonzeroRows:0};
 const unsigned={jobId,scope,sourceSha256:source,dmoNoProductionGi:proof,giCorrection:{rule:'NO_GI_CORRECTION'},
  prices:[{material:low,price:'10.0000',unit:'IDR/TON'}]};
 const h=createHash('sha256').update(JSON.stringify(sort(unsigned))).digest('hex');
 const form={...unsigned,inputsSha256:h};
 const receipt={sourceSha256:source,inputsSha256:h,dmoNoProductionGiVerifiedSha256:h};
 const w=XLSX.utils.book_new(),s=XLSX.utils.aoa_to_sheet([]);
 XLSX.utils.sheet_add_aoa(s,[[low]],{origin:'A4'});
 XLSX.utils.sheet_add_aoa(s,[['Okt',10,200,null,null,10,100,100]],{origin:'B13'});
 XLSX.utils.sheet_add_aoa(s,[[medium]],{origin:'A17'});
 XLSX.utils.sheet_add_aoa(s,[['Feb',999,999,null,null,999,999,999]],{origin:'B18'});
 XLSX.utils.sheet_add_aoa(s,[['Oktober']],{origin:'B23'});
 XLSX.utils.book_append_sheet(w,s,'Batu bara');
 const gh=XLSX.utils.aoa_to_sheet([]);
 XLSX.utils.sheet_add_aoa(gh,[['Batu bara',0.1],['Batu bara inbound',0.1]],{origin:'A6'});
 gh.B6.f="('Batu bara'!H13+'Batu bara'!H23)/1000"; gh.B7.f="('Batu bara'!I13+'Batu bara'!I23)/1000";
 XLSX.utils.book_append_sheet(w,gh,'GHoPO');
 const append=(name:string,row:(string|number)[])=>XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet([['header'],row]),name);
 append('DMO Approved Inputs',[low,'Okt',202610,10,200,10]);
 append('DMO Verified No GI',['native',202610,medium,'7702',source,m1,mb,h,17,23]);
 append('DMO_SAP_SOURCE',['7000',2026,10,low,'10.000','TON','200.00','IDR','KOB1 '+source]);
 return {w,form,receipt};
}
test('verified October source uses Low agreed IDR and leaves Medium unposted',()=>{
 const {w,form,receipt}=fixture(), v=readTb7000VerifiedNoGiCoal(w,scope,form,receipt);
 assert.equal(v.lowRow,13);assert.equal(v.mediumRow,23);
 const rows=[13,23].map((sourceRowNumber):AdapterSourceRow=>({sourceRowNumber,id:sourceRowNumber,
  uploadId:1,uploadVersion:1,logicalSourceCode:'COAL',coaId:null,coaCode:null,description:null,amount:null,
  rawData:{FINAL_COAL_SELECTED:'GHOPO_FORMULA'}}));
 assert.throws(()=>selectCompany7000CoalComponents(rows),/COAL/);
 const resolved=selectCompany7000CoalComponents(rows,v);
 assert.deepEqual(resolved.coal.map(x=>x.amount.toString()),['100']);
 assert.deepEqual(resolved.inbound.map(x=>x.amount.toString()),['100']);
});
test('refuses tampered proof, stale source row, and fictitious Medium zero',()=>{
 for(const invalid of ['hash','stale','numericZero','cache'] as const){
  const {w,form,receipt}=fixture();
  if(invalid==='hash')receipt.dmoNoProductionGiVerifiedSha256='b'.repeat(64);
  if(invalid==='stale')w.Sheets.GHoPO.B6.f="('Batu bara'!H13+'Batu bara'!H18)/1000";
  if(invalid==='numericZero')w.Sheets['Batu bara'].C23={t:'n',v:0};
  if(invalid==='cache')w.Sheets['Batu bara'].H13.v=0;
  assert.throws(()=>readTb7000VerifiedNoGiCoal(w,scope,form,receipt),/bukti no-GI/);
 }
});

test('job-local signed Bahan Baku adjustment changes the live GHoPO and revision totals without touching coal source cells',()=>{
 for(const delta of [-125,125]){
  const {w,form,receipt}=fixture();
  const gh=w.Sheets.GHoPO;
  XLSX.utils.sheet_add_aoa(gh,[['Bahan Baku',10]],{origin:'A3'});gh.B3.f='L3';
  XLSX.utils.sheet_add_aoa(gh,[['Total HPP',10,null,10,null,null,null,null,10]],{origin:'A19'});
  gh.B19.f='SUM(B3:B18)';gh.D19.f='L3+L6';gh.I19.f='SUM(D19:H19)';
  XLSX.utils.sheet_add_aoa(gh,[[10]],{origin:'D21'});gh.D21.f='SUM(D3:D17)';
  XLSX.utils.sheet_add_aoa(gh,[['Total Adum',0]],{origin:'A32'});gh.B32.f='SUM(B23:B31)';
  XLSX.utils.sheet_add_aoa(gh,[['Total Perniagaan',0]],{origin:'A44'});gh.B44.f='SUM(B35:B43)';
  const verified=readTb7000VerifiedNoGiCoal(w,scope,form,receipt);
  assert.equal(verified.lowRow,13);
  const master={scope,revision:1,coaDirectory:[],mappings:[],
   natures:[{natureId:1,costGroupId:1,groupCode:'HPP',natureCode:'H01',natureLabel:'Bahan Baku',active:true,calculationType:'MAPPED'}],
   adjustments:[{adjustmentId:1,impactKind:'HPP_BASIS_AND_NATURE',costGroupId:1,natureId:1,groupCode:'HPP',natureCode:'H01',
    coaId:null,amount:delta.toFixed(2),reason:'Synthetic adjustment only',reference:'Synthetic proof',targetActive:true,natureCalculationType:'MAPPED'}]} as DesktopMaster;
  const packet=(diff:number)=>({scope,sourceSha256:'1'.repeat(64),mappingSha256:'2'.repeat(64),
    adjustmentSha256:(diff?'6':'5').repeat(64),engine:'synthetic',
    companyTotal:(10000+diff).toFixed(2),groupTotals:[{group:'HPP',amount:(10000+diff).toFixed(2)}],
    natureTotals:[{costGroupId:1,natureId:1,groupCode:'HPP',natureCode:'H01',amount:(10000+diff).toFixed(2)}],
   }) as ReturnType<typeof computeDesktopCostPackage>['body'];
  const base=XLSX.write(w,{type:'buffer',bookType:'xlsx'}) as Buffer;
  const revised=XLSX.read(buildRevisedWorkbook(base,master,packet(0),packet(delta)),{type:'buffer',cellFormula:true});
  const result=revised.Sheets.GHoPO;
  assert.equal(result.B3.v,10+delta/1000);
  assert.equal(result.B19.v,10+delta/1000);
  assert.match(result.B3.f,/\(L3\)\+\('TB Revisi SIG Activa'!D6\/1000\)/);
  assert.equal(result.B19.f,'SUM(B3:B18)');
  assert.equal(result.B6.f,gh.B6.f);
  assert.equal(revised.Sheets[REVISION_SHEET].D6.v,delta);
  assert.equal(revised.Sheets[REVISION_SHEET].E6.v,10000+delta);
  assert.match(revised.Sheets[REVISION_SHEET].E6.f,/ROUND\(C6\+D6,2\)/);
  assert.ok(!revised.Sheets['Batu bara'].C23&&!revised.Sheets['Batu bara'].G23);
 }
});
