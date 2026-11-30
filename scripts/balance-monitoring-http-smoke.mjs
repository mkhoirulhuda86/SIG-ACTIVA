// Disposable integration test only. Never run against production or a remote database.
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {RAW_FIELDS,rawRow} from '../lib/balance-monitoring/import-model.mjs';
import {scanRaw,openXlsx,streamRaw} from '../lib/balance-monitoring/stream-import.mjs';
import {openAsBlob} from 'node:fs';
const base=new URL(process.env.BALANCE_TEST_URL??'http://localhost:3000');
const db=new URL(process.env.DATABASE_URL??'postgresql://invalid@invalid/invalid');
assert.equal(process.env.BALANCE_DISPOSABLE_TEST,'true','Explicit disposable test gate required');
assert.ok(['localhost','127.0.0.1'].includes(base.hostname)&&['localhost','127.0.0.1'].includes(db.hostname)&&db.pathname==='/balance_test','Use loopback app and database balance_test only');
const secret=process.env.AUTH_SECRET;assert.ok(secret&&secret.length>=24,'Test auth secret required');
function cookie(uid,role){const data=Buffer.from(JSON.stringify({uid,role,name:'Synthetic validation',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');return 'sigactiva_session='+data+'.'+createHmac('sha256',secret).update(data).digest('base64url');}
const owner=cookie(9000001,'STAFF_ACCOUNTING'),other=cookie(9000002,'STAFF_ACCOUNTING'),readOnly=cookie(9000003,'AUDITOR_INTERNAL');
async function call(path,body,who=owner,expected=200,origin=base.origin){
 const headers={...(who?{cookie:who}:{}),...(body?{'content-type':'application/json','sec-fetch-site':origin===base.origin?'same-origin':'cross-site',...(origin===null?{}:{origin})}:{})};
 const r=await fetch(new URL('/api/balance-monitoring'+path,base),{headers,redirect:'manual',...(body?{method:'POST',body:JSON.stringify(body)}:{})});
 const raw=await r.text();let d;
 try{d=JSON.parse(raw);}catch{throw new Error(JSON.stringify({path,status:r.status,contentType:r.headers.get('content-type'),error:'Non-JSON response'}));}
 assert.equal(r.status,expected,JSON.stringify({path,action:body?.action,kind:body?.kind,status:r.status,error:d.error,requestOrigin:origin,expectedOrigin:base.origin}));return d;
}
const values=['2000','00001234','','KR','2025-09-29','2025-09-29','-100.25','IDR','-0.123456789012345678','USD','','','','','','Synthetic data','21212001','','987654321','','TEST',''];
const row=(n,amount='-100.25')=>rawRow(values.map((v,i)=>({v:i===6?amount:v})),RAW_FIELDS.map((_,i)=>i),'AP',n);
const start=(id,totals=[{sheet:'AP',currency:'IDR',count:2,signed:'-90.25',gross:'110.25'}])=>({action:'start',requestId:id,baseline:'2026-09-30',movement:'2026-11-20',sourceName:'synthetic.xlsx',expected:{AP:2},expectedTotals:totals});
await call('/import',undefined,null,401);await call('/import',undefined,readOnly,403);
const id=randomUUID(),manifest=start(id),a=row(3),b=row(4,'10');
assert.equal((await call('/import',manifest,owner,403,'https://example.invalid')).error,'Invalid origin');
assert.equal((await call('/import',manifest,owner,403,null)).error,'Invalid origin');
await call('/import',{...manifest,expectedTotals:[]},owner,400);
assert.equal((await call('/import',manifest)).id,id);assert.equal((await call('/import',manifest)).id,id);await call('/import',manifest,other,404);
await call('/import',{...manifest,sourceName:'other.xlsx'},owner,409);
await call('/import',{action:'finish',id},owner,409);await call('/import',{action:'batch',id,batchNo:0,rows:[a]},other,404);
const batch={action:'batch',id,batchNo:0,rows:[a]};assert.equal((await call('/import',batch)).accepted,1);assert.equal((await call('/import',batch)).retry,true);
await call('/import',{...batch,rows:[b]},owner,409);await call('/import',{action:'batch',id,batchNo:1,rows:[a]},owner,409);
await call('/import',{action:'batch',id,batchNo:1,rows:[b]});assert.equal((await call('/import',{action:'finish',id})).state,'READY');assert.equal((await call('/import',{action:'finish',id})).state,'READY');
await call('/import',{action:'batch',id,batchNo:2,rows:[row(5)]},owner,409);
const wrong=randomUUID();await call('/import',start(wrong,[{sheet:'AP',currency:'IDR',count:2,signed:'-90.24',gross:'110.25'}]));await call('/import',{action:'batch',id:wrong,batchNo:0,rows:[a,b]});await call('/import',{action:'finish',id:wrong},owner,409);assert.equal((await call('/import',{action:'cancel',id:wrong})).state,'CANCELLED');
const unmapped=await call('/masters?kind=unmapped&id='+id);assert.ok(unmapped.rows.some(r=>r.code==='987654321'));
const party={code:'987654321',name:'Synthetic vendor',category:'Third Party',revision:null};
assert.equal((await call('/masters',{action:'preview',kind:'party',rows:[party]})).fresh.length,1);
await call('/masters',{kind:'party',rows:[party]});assert.equal((await call('/masters',{action:'preview',kind:'party',rows:[party]})).identical,1);await call('/masters',{kind:'party',rows:[party]},owner,409);
const different={...party,name:'Updated vendor'};assert.equal((await call('/masters',{action:'preview',kind:'party',rows:[different]})).existing.length,1);await call('/masters',{kind:'party',rows:[{...different,revision:1}]});
await call('/masters',{kind:'party',rows:[{...different,revision:1}]},owner,409);
const account={gl:'21212001',group:'Synthetic AP',normalSide:'C',revision:null};await call('/masters',{kind:'account',rows:[account]});
assert.ok(!(await call('/masters?kind=unmapped&id='+id)).rows.some(r=>['987654321','21212001'].includes(r.code)));
// Optional full source run stays inside disposable loopback DB; never CI or remote unless local source explicitly supplied.
if(process.argv[2]){const wb=await openXlsx(await openAsBlob(process.argv[2]));const m=await scanRaw(wb);const upload=randomUUID(),t=performance.now();await call('/import',{action:'start',requestId:upload,baseline:'2026-09-30',movement:'2026-11-20',sourceName:'local-validation.xlsx',expected:m.counts,expectedTotals:m.totals});let rows=[],bytes=2,n=0,batchNo=0;async function flush(){if(!rows.length)return;assert.equal((await call('/import',{action:'batch',id:upload,batchNo:batchNo++,rows})).accepted,rows.length);n+=rows.length;rows=[];bytes=2;if(batchNo%100===0)console.log('Rows',n);}
for await(const r of streamRaw(wb)){const size=Buffer.byteLength(JSON.stringify(r))+1;if(rows.length&&(rows.length>=500||bytes+size>1500000))await flush();rows.push(r);bytes+=size;}await flush();assert.equal(n,m.total);assert.equal((await call('/import',{action:'finish',id:upload})).state,'READY');console.log('Full workbook DB import',n,'rows',((performance.now()-t)/1000).toFixed(1),'seconds');}
console.log('PASS: authenticated HTTP import, manifest reconciliation, duplicate/retry, master preview/revision, unmapped refresh');


// Full-size synthetic throughput exercise. Never copies actual SAP lines to CI.
if(process.env.BALANCE_SYNTHETIC_VOLUME==='true'){
 const counts={AR:112826,OR:1782,AP:141895,Advance:2662,'OP ThirdPar':28902,'OP RelPar':1317,GRIR:40792,Accrual:64483};
 const total=Object.values(counts).reduce((a,b)=>a+b,0);assert.equal(total,394659);
 const totals=Object.entries(counts).map(([sheet,count])=>({sheet,currency:'IDR',count,signed:String(count*1.25),gross:String(count*1.25)}));
 const upload=randomUUID(),started=performance.now();
 await call('/import',{action:'start',requestId:upload,baseline:'2026-09-30',movement:'2026-11-20',sourceName:'synthetic-volume.xlsx',expected:counts,expectedTotals:totals});
 let accepted=0,batchNo=0;
 for(const [sheet,count] of Object.entries(counts)){
  for(let i=0;i<count;i+=500){
   const rows=Array.from({length:Math.min(500,count-i)},(_,j)=>rawRow(values.map((v,k)=>({v:k===6?'1.25':k===1?String(i+j+1).padStart(10,'0'):k===15?'Synthetic volume validation only':v})),RAW_FIELDS.map((_,k)=>k),sheet,i+j+3));
   assert.equal((await call('/import',{action:'batch',id:upload,batchNo:batchNo++,rows})).accepted,rows.length);
   accepted+=rows.length;
   if(batchNo%100===0)console.log('Synthetic volume accepted',accepted,'elapsed seconds',((performance.now()-started)/1000).toFixed(1));
  }
 }
 const finish=await call('/import',{action:'finish',id:upload});assert.equal(finish.state,'READY');assert.equal(finish.partial,false);assert.equal(accepted,total);
 for(const [sheet,count] of Object.entries(counts))assert.equal(finish.counts[sheet],count);
 console.log('PASS: synthetic full-volume DB import',accepted,'rows',batchNo,'batches',((performance.now()-started)/1000).toFixed(1),'seconds');
}
