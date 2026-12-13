import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {readTb7000ScopedCoal,validateTb7000ScopedArchive} from './tb7000-scoped-rendered';
import {selectCompany7000CoalComponents,type AdapterSourceRow} from '../calculations/company-7000-source-adapter-desktop';
const sha=(x:Uint8Array|string)=>createHash('sha256').update(x).digest('hex');
const order=(x:unknown):unknown=>Array.isArray(x)?x.map(order):x&&typeof x==='object'?
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,order((x as Record<string,unknown>)[k])])):x;
const jobId='11223344-1122-3344-5566-778899001122';
const sourceSha256='a'.repeat(64),captureSha256='b'.repeat(64),profileSha256='c'.repeat(64);
const mats=['112-100-0009','112-100-0010'];
function fixture(y:number,m:number,label:string,rule='NO_GI_CORRECTION',omitted=false){
 const scope={companyCode:'7000' as const,fiscalYear:y,fiscalPeriod:m},period=y*100+m;
 const window={postingFrom:new Date(Date.UTC(y,m-1,1)).toISOString().slice(0,10),
  postingTo:new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)};
 const proof={protocol:1,jobId,scope,sourceSha256,collectorSha256:'1'.repeat(64),kob1Sha256:sourceSha256,m1Sha256:'2'.repeat(64),
  mb51Sha256:'3'.repeat(64),material:mats[1],plant:'1234',...window,movementSelection:'ALL',selectionVerified:true,exportComplete:true,
  kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:1,mb51NativeRows:1,
  rows:[{rowSha256:'4'.repeat(64),material:mats[1],plant:'1234',postingDate:window.postingFrom,movementType:'311'}]};
 const adjustments=[{adjustmentId:1,amount:'1.00'}];
 const body={protocol:1,jobId,scope,sourceSha256,masterRevision:3,submittedAt:42,baselineAdjustmentSha256:'d'.repeat(64),
  prices:mats.slice(0,omitted?1:2).map((material)=>({material,price:'5.0000',unit:'IDR/TON',reference:'Approved price'})),
  giCorrection:{rule,reference:'Approved GI rule'},adjustments,...(omitted?{dmoNoProductionGi:proof}:{})};
 const inputsSha256=sha(JSON.stringify(order(body))),form={...body,inputsSha256};
 const common={protocol:1,jobId,scope,captureSha256,profileSha256,sourceSha256,inputsSha256};
 const receipt={...common,window,omittedMaterial:omitted?'1121000010':null,...(omitted?{dmoNoProductionGiVerifiedSha256:inputsSha256}:{})};
 const rows=[8,18],anchors=[4,14],range='A1:I30';
 const coal:XLSX.WorkSheet={'!ref':range}, gh=XLSX.utils.aoa_to_sheet([[],[],[],[],[],['Batu Bara',0],['Batu Bara Inbound',0]]);
 const f=(s:XLSX.WorkSheet,k:string,expr:string,v:number)=>s[k]={t:'n',f:expr,v};
 const net=rule==='LOW_NET_OF_MEDIUM_GI',k=omitted?1:2;
 for(let i=0;i<2;i++){
   coal['A'+anchors[i]]={t:'s',v:mats[i]};
   coal['B'+rows[i]]={t:'s',v:label};
   coal['B'+(rows[i]-1)]={t:'s',v:'Unrelated old row'};
 }
 let coalSum=0,inboundSum=0;
 for(let i=0;i<k;i++){
   const n=i+2,row=rows[i],anchor=anchors[i],q=i===0?(net?8:10):2,a=i===0?(net?80:100):30;
   for(const [col,pointer,v] of [['C','D',q],['D','E',a],['G','F',5]] as const){
     const expr=`IF(AND(SUBSTITUTE('DMO Approved Inputs'!$A$${n},"-","")=SUBSTITUTE($A$${anchor},"-",""),'DMO Approved Inputs'!$B$${n}=B${row},'DMO Approved Inputs'!$C$${n}=${period}),'DMO Approved Inputs'!${pointer}${n},NA())`;
     f(coal,col+row,expr+(net&&i===0?(col==='C'?'-C18':col==='D'?'-D30':''):''),v);
   }
   f(coal,'H'+row,`ROUND(C${row}*G${row},2)`,q*5);f(coal,'I'+row,`D${row}-H${row}`,a-q*5);
   coalSum+=q*5;inboundSum+=a-q*5;
 }
 f(coal,'D29',"'DMO Approved Inputs'!E2/'DMO Approved Inputs'!D2",10);
 if(net){f(coal,'D30','ROUND(D29*C18,2)',20);f(gh,'L6',"-'Batu bara'!D30/1000",-.02);}
 f(gh,'D19',net?'L3+L6':'L3',net?-.02:0);
 f(gh,'B6',"=('Batu bara'!H8+'Batu bara'!H18)/1000".slice(1),coalSum/1000);
 f(gh,'B7',"=('Batu bara'!I8+'Batu bara'!I18)/1000".slice(1),inboundSum/1000);
 gh['!ref']='A1:L19';
 const sourceRef='KOB1 '+sourceSha256;
 const priced=mats.slice(0,k);
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,coal,'Batu bara');
 XLSX.utils.book_append_sheet(wb,gh,'GHoPO');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Header'],...priced.map((mat,i)=>[mat,label,period,i?2:10,i?30:100,5,'Approved price',sourceRef])]),'DMO Approved Inputs');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Header'],...priced.map((mat,i)=>['7000',y,m,mat,i?2:10,'TON',i?30:100,'IDR',sourceRef])]),'DMO_SAP_SOURCE');
 if(omitted)XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Header'],['No GI',period,mats[1],proof.plant,sourceSha256,proof.m1Sha256,proof.mb51Sha256,inputsSha256]]),'DMO Verified No GI');
 const bytes=XLSX.write(wb,{type:'buffer',bookType:'xlsx'}) as Buffer;
 const render={...common,workbookSha256:sha(bytes)};
 return {bytes,wb,scope,form,receipt,render,coal,gh,adjustments};
}

test('ordinary and authorized netting use scoped native IDR values for March/April/June/September and leap-February',()=>{
 for(const [y,m,label] of [[2026,3,'Maret'],[2026,4,'April'],[2026,6,'June'],[2026,9,'September.'],[2024,2,'Feb']] as const)
 for(const rule of ['NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI']){
  const x=fixture(y,m,label,rule);
  const c=validateTb7000ScopedArchive(x.bytes,x.scope,x.form,x.receipt,x.render,jobId,3,x.adjustments);
  const read=readTb7000ScopedCoal(XLSX.read(x.bytes,{type:'buffer',cellFormula:true,cellDates:true}),c);
  assert.equal(read.deducted.toString(),rule==='NO_GI_CORRECTION'?'0':'20');
  assert.deepEqual(read.active.map(r=>r.row),[8,18]);
  const input=[8,18].map(sourceRowNumber=>({sourceRowNumber,rawData:{FINAL_COAL_SELECTED:'GHOPO_FORMULA'}} as AdapterSourceRow));
  assert.equal(selectCompany7000CoalComponents(input,undefined,read).coal[0].amount.toString(),rule==='NO_GI_CORRECTION'?'50':'40');
 }
});

test('authenticated same-job omission preserves a blank material; stale source, proof or formula fails',()=>{
 const x=fixture(2026,9,'Sep','NO_GI_CORRECTION',true);
 const c=validateTb7000ScopedArchive(x.bytes,x.scope,x.form,x.receipt,x.render,jobId,3,x.adjustments);
 assert.equal(readTb7000ScopedCoal(x.wb,c).active.length,1);
 assert.throws(()=>validateTb7000ScopedArchive(Buffer.from('changed'),x.scope,x.form,x.receipt,x.render,jobId,3,x.adjustments));
 assert.throws(()=>validateTb7000ScopedArchive(x.bytes,x.scope,x.form,x.receipt,x.render,jobId,3,[]));
 assert.throws(()=>readTb7000ScopedCoal(x.wb,{...c,receipt:{...x.receipt,window:{...x.receipt.window,postingTo:'2026-08-31'}}}));
 x.coal.C18={t:'n',v:0};assert.throws(()=>readTb7000ScopedCoal(x.wb,c));delete x.coal.C18;
 x.gh.L6={t:'n',v:-.1,f:"-'Batu bara'!D30/1000"};assert.throws(()=>readTb7000ScopedCoal(x.wb,c));delete x.gh.L6;
 x.coal.B8={t:'s',v:'August'};assert.throws(()=>readTb7000ScopedCoal(x.wb,c));
});

test('adjusted source formulas and native totals must both match approved values',()=>{
 const x=fixture(2026,9,'Sep','LOW_NET_OF_MEDIUM_GI');
 const c=validateTb7000ScopedArchive(x.bytes,x.scope,x.form,x.receipt,x.render,jobId,3,x.adjustments);
 x.coal.C8.f=x.coal.C8.f.replace('202609','202608');
 assert.throws(()=>readTb7000ScopedCoal(x.wb,c));
 x.coal.C8.f=x.coal.C8.f.replace('202608','202609');
 x.gh.B6.v+=.01;
 assert.throws(()=>readTb7000ScopedCoal(x.wb,c));
});
