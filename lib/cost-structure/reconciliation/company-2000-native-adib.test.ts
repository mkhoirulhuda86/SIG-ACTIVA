import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {parseWorkbook} from '../parsers/workbook-desktop';
import {nativeAdib2000CostControl} from './company-2000-native-adib';

function fixture(options:{debit?:number|null;stat?:string;inRincian?:boolean;inTb?:boolean}={}){
 const w=XLSX.utils.book_new();
 const tables:Record<string,unknown[][]>={
  'TB':[['Account','Amount'],['61230000',100],['61231111',10],...(options.inTb===false?[]:[[options.stat??'71430002',25]])],
  'Rincian Biaya':[['61230000',100],...(options.inRincian?[[options.stat??'71430002',25]]:[])],
  'cc_adm':[['Cost Elements','Act. Costs'],['61230000 Financial',100],[`${options.stat??'71430002'} Stat`,25],['* Debit',options.debit===undefined?100:options.debit]],
  'cc_psr':[['Cost Elements','Act. Costs'],['61231111 Financial',10],['* Debit',10]],
  'cc_drv':[['Native audit']],
  'CS SIG':[['Summary audit']],
 };
 for(const [name,data] of Object.entries(tables))XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet(data),name);
 return XLSX.write(w,{type:'buffer',bookType:'xlsx'}) as Buffer;
}
const parse=(options?:Parameters<typeof fixture>[0])=>parseWorkbook(fixture(options),'2000',{profile:'NATIVE_ADIB_2000'});

test('only native same-job profile loads exact Adib aliases without unrelated production CC',async()=>{
 const w=fixture(), native=await parse();
 assert.deepEqual(native.issues,[]);
 assert.deepEqual(native.sources.map(x=>x.code).sort(),['AUDIT_CC_DRV','AUDIT_RINCIAN','AUDIT_SI','CC_ADUM','CC_PASAR','TB']);
 const legacy=await parseWorkbook(w,'2000');
 assert.equal(legacy.issues.filter(x=>x.issueCode==='REQUIRED_SOURCE_MISSING').length,2);
});
test('native independent Debit reconciles exact costs while keeping known TB statistical rows in the source audit',async()=>{
 const {rows}=await parse(), n=rows.length, exclusion=nativeAdib2000CostControl(rows);
 assert.deepEqual([...exclusion].map(x=>x.coaCodeRaw),['71430002']);
 assert.equal(rows.length,n);
 for(const option of [{debit:99},{debit:100.001},{debit:null},{stat:'71430003'},{inRincian:true},{inTb:false}]){
  const invalid=await parse(option);
  assert.throws(()=>nativeAdib2000CostControl(invalid.rows),/Debit/);
 }
});
