import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import * as XLSX from 'xlsx';
import ts from 'typescript';
import * as interop from './tb-preview.ts';
import {matchesNativeTbFiscalScope} from './tb-workbook-period.ts';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const id='dede4f54-315e-418d-9e59-c9d23dff507d', device='d001';
const lease='a'.repeat(64);
const scope={companyCode:'2000',fiscalYear:2026,fiscalPeriod:11};
class AgentError extends Error {constructor(message,status){super(message);this.status=status;}}
function nativeWorkbook(period) {
 const wb=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([[null,null,null,`FY 2026 1 - ${period}`,'FY 2026 1 - 10','Variance'],['Currency','Currency Type','FS Item/Account','1 IDR','1 IDR','1 IDR'],['IDR','CoCd','Example SGG /61110001',3,2,1]]),'TB');
 return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
}
function load(file,imports){
 const src=readFileSync(new URL(file,import.meta.url),'utf8');
 const code=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const module={exports:{}};
 new Function('require','module','exports',code)(n=>{assert.ok(n in imports,n);return imports[n]},module,module.exports);
 return module.exports;
}
function mock({parsed={sources:[{code:'TB'}],rows:[{logicalSourceCode:'TB',coaCodeRaw:'61110001'}],issues:[]},compact=false}={}){
 const row={id,...scope,status:'RUNNING',leaseHash:hash(lease),leaseUntil:new Date(Date.now()+100000),resultHash:null,compactPlan:compact?{scope}:null,summary:null};
 const writes=[],files=new Map();
 const tx={
  desktopAgentDevice:{updateMany:async()=>({count:1})},
  $queryRaw:async(_sql,_job,dev)=>dev===device?[row]:[],
  $executeRaw:async(strings,...params)=>{
   const sql=strings.join('?'); writes.push(sql);
   assert.match(sql,/UPDATE public\.cost_tb_agent_jobs/);
   if(sql.includes("status='REVIEW'")){row.status='REVIEW';row.resultHash=params[0];}
   if(sql.includes("status='FAILED'"))row.status='FAILED';
   if(sql.includes("status='QUEUED'"))row.status='QUEUED';
   if(sql.includes('SET summary='))row.summary=JSON.parse(params[0]);
   return 1;
  },
 };
 const storage={exists:async k=>files.has(k), upload:async(k,bytes)=>files.set(k,bytes)};
 const server={AgentError,sha:hash,equalHash:(a,b)=>a===b,secret:()=>lease};
 const archive={archiveTbEnabled:()=>compact,
  tbArchivePath:({companyCode,fiscalYear,fiscalPeriod},jobId,digest)=>`${companyCode}/${fiscalYear}/${fiscalPeriod}/${jobId}/${digest}.xlsx`,
  signTbWorkbookUpload:async path=>({uploadUrl:'https://archive.invalid/'+path})};
 const api=load('./tb-queue.ts',{'node:crypto':{createHash},'@/lib/prisma':{prisma:{$transaction:async fn=>fn(tx)}},'@/lib/hpp/agent-server':server,
  '@/lib/cost-structure/parsers':{parseWorkbook:async()=>parsed},'@/lib/cost-structure/storage/supabase-storage':{costStructureStorage:storage},
  './tb-archive':archive,'./tb-preview':{...interop,tbCompactReady:()=>compact},'./tb-workbook-period':{matchesNativeTbFiscalScope}});
 const submit=(period=11,overrides={})=>{
  const bytes=nativeWorkbook(period);
  return api.handleTbAgent(device,{jobId:id,lease,action:'complete',mode:'LOCAL_FIXTURE',scope,workbook:bytes.toString('base64'),sha256:hash(bytes),...overrides});
 };
 return {row,api,submit,writes,files};
}
test('actual TB handler stores private candidate once, never writes a financial table',async()=>{
 const m=mock();
 assert.equal((await m.submit()).status,'REVIEW');
 assert.equal((await m.submit()).status,'REVIEW');
 assert.equal(m.files.size,1);
 assert.equal(m.writes.length,1);
 assert.match([...m.files.keys()][0],/^tb-agent-candidates\/2000\/2026\/11\//);
});
test('wrong worksheet period and missing source are failed without storage writes',async()=>{
 const badMonth=mock();assert.equal((await badMonth.submit(10)).status,'FAILED');assert.equal(badMonth.files.size,0);
 const missing=mock({parsed:{sources:[],rows:[],issues:[{severity:'ERROR',issueCode:'REQUIRED_SOURCE_MISSING'}]}});
 assert.equal((await missing.submit()).status,'FAILED');assert.equal(missing.files.size,0);
});
test('TB handler refuses a wrong lease, digest and an expired job',async()=>{
 const m=mock();
 await assert.rejects(m.submit(11,{lease:'b'.repeat(64)}),/Invalid TB job or lease/);
 await assert.rejects(m.submit(11,{sha256:'z'.repeat(64)}),/Invalid TB workbook evidence/);
 m.row.leaseUntil=new Date(0);await assert.rejects(m.submit(),/TB lease expired/);
 assert.equal(m.files.size,0);assert.equal(m.writes.length,0);
});
test('TB returns to queue if SAP needs login',async()=>{
 const m=mock();
 assert.equal((await m.api.handleTbAgent(device,{jobId:id,lease,action:'defer',state:'WAITING_LOGIN'})).status,'QUEUED');
 assert.equal(m.files.size,0);
});
test('compact staging cannot replace a pinned workbook or sign one for an expired lease',async()=>{
 const m=mock({compact:true});
 const request={jobId:id,lease,action:'prepareWorkbook',sourceSha256:'c'.repeat(64)};
 const first=await m.api.handleTbAgent(device,request);
 assert.equal(first.uploadUrl,`https://archive.invalid/2000/2026/11/${id}/${request.sourceSha256}.xlsx`);
 assert.deepEqual(await m.api.handleTbAgent(device,request),first);
 assert.equal(m.writes.length,1);
 await assert.rejects(m.api.handleTbAgent(device,{...request,sourceSha256:'d'.repeat(64)}),/Sudah ada workbook berbeda/);
 m.row.leaseUntil=new Date(0);
 await assert.rejects(m.api.handleTbAgent(device,request),/lease tidak aktif/);
 assert.equal(m.writes.length,1);
 assert.equal(m.files.size,0);
});
test('scoped pilot filters read, revision readiness and claim to company 2000',async()=>{
 const m=mock({compact:true});
 const queries=[];
 const tx={$queryRaw:async(parts,...args)=>{queries.push({sql:parts.join('?'),args});return [];},
  $executeRaw:async()=>0};
 await m.api.tbState(tx,device,true,true,false,'2000');
 await m.api.claimTb(tx,device,true,true,false,'2000');
 assert.ok(queries[0].sql.includes('AS "revisionQueued"'));
 assert.equal((queries[0].sql.match(/"companyCode"=\?/g)??[]).length,2);
 assert.equal(queries[0].args.filter(v=>v==='2000').length,4);
 assert.match(queries[1].sql,/"companyCode"=\?/);
 assert.equal(queries[1].args.filter(v=>v==='2000').length,2);
 assert.equal(queries.some(q=>q.args.includes('7000')),false);
});
