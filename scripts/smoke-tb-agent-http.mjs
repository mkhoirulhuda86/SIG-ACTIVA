import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import ts from 'typescript';
import * as XLSX from 'xlsx';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
import {makeWorkbookArchiveHandler} from '../supabase/functions/tb-preview-workbooks/handler.mjs';

const dynamicRequire=createRequire(import.meta.url);
process.env.TS_NODE_COMPILER_OPTIONS=JSON.stringify({module:'CommonJS',moduleResolution:'node'});
dynamicRequire('ts-node/register');
const desktopLocal=dynamicRequire('../lib/cost-structure/agent/desktop-workbook.ts');
const revisionWorkbook=dynamicRequire('../lib/cost-structure/agent/revised-workbook.ts');
const compactCandidate=dynamicRequire('../lib/cost-structure/agent/compact-candidate.ts');
const sha=x=>createHash('sha256').update(x).digest('hex');
const read=p=>readFileSync(new URL(p,new URL('../',import.meta.url)),'utf8');
function load(p, imports={}){
 const src=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const m={exports:{}};const req=k=>{assert.ok(k in imports,`missing mock: ${k}`);return imports[k];};
 new Function('require','module','exports',src)(req,m,m.exports);
 return m.exports;
}
const database=new PGlite();
await database.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE TABLE users(id integer primary key);
 CREATE TABLE desktop_agent_devices(id varchar(36) primary key,name text,"tokenHash" text,"revokedAt" timestamptz,"lastSeenAt" timestamptz,"runtimeState" text);
 CREATE TABLE cost_companies("companyCode" text primary key, active boolean not null);
 CREATE TABLE hpp_guard_fixture(id integer primary key,value text not null);
 INSERT INTO users VALUES(1);
 INSERT INTO cost_companies VALUES ('2000',true),('7000',true);
 INSERT INTO hpp_guard_fixture VALUES(1,'original');
`);
await database.exec(read('./prisma/migrations/20261211225900_tb_agent_preview/migration.sql'));
await database.exec(read('./prisma/migrations/20261212060300_tb_compact_candidate/migration.sql'));
let assignedMaster=null;
const deviceId=randomUUID(), otherDeviceId=randomUUID();
const token=randomBytes(32).toString('hex'), otherToken=randomBytes(32).toString('hex');
for(const [id,t] of [[deviceId,token],[otherDeviceId,otherToken]])await database.query(
 'insert into desktop_agent_devices(id,name,"tokenHash") values($1,$2,$3)',[id,'Fixture device',sha(t)]);
const parameters=scope=>[scope.companyCode,scope.fiscalYear,scope.fiscalPeriod];
const sql=(parts,params)=>parts.reduce((all,p,i)=>all+(i===0?'':`$${i}`)+p,'');
function adapter(db){
 const query=(statement,params=[])=>db.query(statement,params);
 return {
  desktopAgentDevice:{
   findUnique:async({where})=>(await query('select id,"revokedAt" from desktop_agent_devices where "tokenHash"=$1',[where.tokenHash])).rows[0]??null,
   findMany:async()=> (await query('select id,name,"runtimeState","lastSeenAt" from desktop_agent_devices where "revokedAt" is null')).rows,
   updateMany:async({where,data})=>({count:(await query('update desktop_agent_devices set "lastSeenAt"=now(),"runtimeState"=coalesce($2,"runtimeState") where id=$1 and "revokedAt" is null',[where.id,data.runtimeState??null])).affectedRows}),
   update:async({where,data})=>{
    // Prisma update() returns all model scalars by default. Preview can only select the granted columns.
    if(process.env.COST_TB_COMPACT_ENABLED==='true')throw new Error('permission denied for table desktop_agent_devices');
    return query('update desktop_agent_devices set "runtimeState"=$2 where id=$1',[where.id,data.runtimeState]);
   },
  },
  costPeriod:{findUnique:async()=>assignedMaster?{company:{companyCode:assignedMaster.scope.companyCode},fiscalYear:assignedMaster.scope.fiscalYear,fiscalPeriod:assignedMaster.scope.fiscalPeriod}:null},
  hppSyncJob:{updateMany:async()=>({count:0}),count:async()=>0,findFirst:async()=>null,findMany:async()=>[]},
  costTbAgentJob:{
   findFirst:async({where})=>(await query('select "compactPacket","resultHash" from cost_tb_agent_jobs where id=$1 and "requestedById"=$2 and status=$3',[where.id,where.requestedById,where.status])).rows[0]??null,
   findUnique:async({where})=>(await query('select "objectKey","companyCode","fiscalYear","fiscalPeriod","requestedById",status,summary from cost_tb_agent_jobs where id=$1',[where.id])).rows[0]??null},
  $queryRaw:async(parts,...params)=>(await query(sql(parts,params),params)).rows,
  $executeRaw:async(parts,...params)=>(await query(sql(parts,params),params)).affectedRows,
 };
}
const prisma={...adapter(database),$transaction:async(arg)=>typeof arg==='function'?database.transaction(tx=>arg(adapter(tx))):Promise.all(arg)};
class NextResponse extends Response {static next(){return new NextResponse(null,{status:200});} static json(body,init){return new Response(JSON.stringify(body),{...init,headers:{...init?.headers,'content-type':'application/json'}});}}
const agentServer=load('./lib/hpp/agent-server.ts',{
 'node:crypto':{createHash,randomBytes,timingSafeEqual},'next/server':{NextResponse},'@/lib/prisma':{prisma},
 '@/lib/session':{},'./access':{},
});
const model=load('./lib/hpp/agent-model.ts'), presence=load('./lib/hpp/agent-presence.ts');
const tbPreview=load('./lib/cost-structure/agent/tb-preview.ts');
const period=load('./lib/cost-structure/agent/tb-workbook-period.ts',{xlsx:XLSX});
const sources=load('./lib/cost-structure/parsers/source-registry.ts'), amount=load('./lib/cost-structure/parsers/amount.ts');
const parser=load('./lib/cost-structure/parsers/workbook.ts',{xlsx:XLSX,'./amount':amount,'./source-registry':sources,
 './company-7000-final-references':dynamicRequire('../lib/cost-structure/parsers/company-7000-final-references.ts'),
 './company-7000-cc-scope':dynamicRequire('../lib/cost-structure/parsers/company-7000-cc-scope.ts')});
const files=new Map();
const costStructureStorage={
 exists:async k=>files.has(k),
 upload:async(k,bytes)=>{assert(!files.has(k));files.set(k,Buffer.from(bytes));},
 download:async k=>{assert(files.has(k));return files.get(k);},
};
const archived=new Map(), storageOrigin='https://hrphqahroytajufkfkxg.supabase.co', originalFetch=globalThis.fetch;
const bucket='cost-tb-workbooks-preview';
const tokenStub='fixture-token';
const mockStorage=async (url,init)=>{
 if(typeof url!=='string'||!url.startsWith(storageOrigin+'/'))return originalFetch(url,init);
 const link=new URL(url);
 const entry=link.pathname.match(/^(?:\/storage\/v1)\/object\/(upload\/sign|authenticated|sign)\/([^/]+)\/(.+)$/);
 assert(entry&&entry[2]===bucket,'unexpected storage resource');
 const [,action,,path]=entry, key=archived.get(path);
 if(action==='upload/sign'&&init?.method==='PUT'){
  assert.equal(link.searchParams.get('token'),tokenStub);
  assert.equal(init.headers?.authorization,undefined);
  if(key)return Response.json({}, {status:409});
  archived.set(path,Buffer.from(init.body));
  return Response.json({});
 }
 if(action==='sign'&&init?.method!=='POST'){
  assert.equal(link.searchParams.get('token'),tokenStub);
  return new Response(key??null,{status:key?200:404});
 }
 assert.equal(init.redirect,'error');assert.equal(init.headers.apikey,'fixture-only-secret');
 if(action==='upload/sign'){
  if(key)return Response.json({}, {status:409});
  return Response.json({url:'/object/upload/sign/'+bucket+'/'+path+'?token='+tokenStub});
 }
 if(action==='sign'){
  assert.equal(JSON.parse(init.body).expiresIn,60);
  return key?Response.json({signedURL:'/object/sign/'+bucket+'/'+path+'?token='+tokenStub}):Response.json({},{status:404});
 }
 return new Response(init?.method==='HEAD'?null:key??null, {status:key?200:404});
};
const mockAccess='1'.repeat(64);
const edge=makeWorkbookArchiveHandler({accessDigest:sha(mockAccess),storageKey:'fixture-only-secret',request:mockStorage});
globalThis.fetch=(url,init)=>typeof url==='string'&&url===storageOrigin+'/functions/v1/tb-preview-workbooks'
 ?edge(new Request(url,init)):mockStorage(url,init);
const archive=load('./lib/cost-structure/agent/tb-archive.ts',{'server-only':{},'@/lib/hpp/agent-server':agentServer});
const tbQueue=load('./lib/cost-structure/agent/tb-queue.ts',{
 'node:crypto':{createHash,randomUUID},'./tb-workbook-period':period,'@/lib/prisma':{prisma},
 '@/lib/hpp/agent-server':agentServer,'@/lib/cost-structure/parsers':parser,
 '@/lib/cost-structure/storage/supabase-storage':{costStructureStorage},'./tb-preview':tbPreview,'./desktop-master':{loadDesktopMaster:async()=>assignedMaster},'./desktop-workbook':desktopLocal,'./compact-candidate':compactCandidate,'./tb-archive':archive,
});
const {middleware}=load('./middleware.ts',{
 'next/server':{NextResponse},
 '@/lib/session':{getSessionCookieName:()=> 'finance',verifySessionToken:async token=>token==='fixture-only'?{role:'STAFF_ACCOUNTING'}:null},
 '@/lib/hpp/access':{canReadHpp:()=>true,isHppPath:()=>false,canManageHpp:()=>true,HPP_MANAGE_ROUTE:'/hpp-cost-intelligence/sap-sync'},
});
const common={
 '@/lib/prisma':{prisma},'@/lib/hpp/agent-server':agentServer,
 '@/lib/cost-structure/agent/tb-queue':tbQueue,'@/lib/cost-structure/agent/tb-archive':archive,'@/lib/cost-structure/agent/tb-preview':tbPreview,
 '@/lib/cost-structure/auth':{requireCostStructurePrepare:async req=>req.headers.get('x-smoke-finance')==='fixture-only'?{user:{uid:1}}:{error:new Response(null,{status:401})}},
 '@/lib/cost-structure/storage/supabase-storage':{costStructureStorage},
};
let testRecalculated=0;
const adjustmentRoute=load('./app/api/cost-structure/periods/[id]/adjustments/route.ts',{
 'next/server':{NextResponse},
 '@/lib/cost-structure/auth':{requireCostStructureRead:async req=>req.headers.get('x-smoke-finance')==='fixture-only'?{user:{uid:1,role:'STAFF_ACCOUNTING'}}:{error:new Response(null,{status:401})}},
 '@/lib/cost-structure/role-authorization':{isCostStructureAuthorized:()=>true},
 '@/lib/cost-structure/adjustments/service':{createPeriodAdjustment:async()=>{
   assignedMaster.adjustments=[{adjustmentId:42,impactKind:'NATURE',costGroupId:1,groupCode:'ADUM',natureId:11,natureCode:'N01',coaId:1,
   amount:'0.75',reason:'Fixture authorized adjustment',reference:'ABC',targetActive:true,natureCalculationType:'MAPPED'}];
   return {id:42,status:'APPROVED',shouldRecalculate:true};
 }},
 '@/lib/cost-structure/calculations/run-service':{runCostStructureCalculation:async()=>{testRecalculated++;return {runId:9};}},
 '@/lib/cost-structure/adjustments/input':{parseAdjustmentDraft:()=>({})},
 '@/lib/cost-structure/agent/tb-queue':tbQueue,
});
const human=load('./app/api/cost-structure/tb-sync/route.ts',common);
const compactDownload=load('./app/api/cost-structure/tb-sync/[id]/compact/route.ts',{...common,'node:crypto':{createHash}});
const workbook=load('./app/api/cost-structure/tb-sync/[id]/workbook/route.ts',common);
const machine=load('./app/api/desktop-agent/route.ts',{...common,
 '@/lib/hpp/agent-model':model,'@/lib/hpp/agent-presence':presence,'@/lib/hpp/access':{},'@/lib/hpp/agent-publish':{},
 '@/lib/hpp/agent-publish-policy':{},'@/lib/hpp/agent-history':{},'@/lib/settlement/actual-queue':{actualConfig:()=>null},
});
const ref='stagingstagingstagin';
Object.assign(process.env,{VERCEL_ENV:'preview',NEXT_PUBLIC_HPP_AGENT_ENABLED:'true',COST_TB_AGENT_PREVIEW_ENABLED:'true',COST_TB_AGENT_STAGING_PROJECT:ref,
 SUPABASE_URL:`https://${ref}.supabase.co`,DATABASE_URL:`postgresql://postgres.${ref}:fixture@aws-0-test.pooler.supabase.com:6543/postgres`,COST_STRUCTURE_STORAGE_BUCKET:'cost-structure-stage'});
const server=createServer(async (req,res)=>{
 try{
  const chunks=[]; for await(const c of req)chunks.push(c);
  const url=new URL(req.url,`http://127.0.0.1:${server.address().port}`);
  const q=new Request(url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined});q.nextUrl=url;
  const m=url.pathname.match(/^\/api\/cost-structure\/tb-sync\/([^/]+)\/workbook$/);
  const k=url.pathname.match(/\/tb-sync\/([^/]+)\/compact$/);
  const adjust=url.pathname==='/api/cost-structure/periods/5/adjustments';
  const response=adjust?await adjustmentRoute.POST(q,{params:Promise.resolve({id:'5'})}):k?await compactDownload.GET(q,{params:Promise.resolve({id:k[1]})}):m?await workbook.GET(q,{params:Promise.resolve({id:m[1]})}):url.pathname==='/api/desktop-agent'?await machine.POST(q):await human[req.method](q);
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
 }catch(e){res.writeHead(500);res.end(e.message);}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base=`http://127.0.0.1:${server.address().port}`, humanPath='/api/cost-structure/tb-sync';
const fin={'x-smoke-finance':'fixture-only',origin:base};
const scope={companyCode:'2000',fiscalYear:2026,fiscalPeriod:11};
async function post(path,body,headers){const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});const raw=await r.text();let data=null;try{if(raw)data=JSON.parse(raw);}catch{data={text:raw};}return {status:r.status,data};}
const ask=(action,args={},t=token)=>post('/api/desktop-agent',{protocol:1,action,tbCapable:true,...args},{authorization:`Bearer ${t}`});
function fixture(scope){
 const w=XLSX.utils.book_new(), app=(name,rows)=>XLSX.utils.book_append_sheet(w,XLSX.utils.aoa_to_sheet(rows),name);
 app('TB',[[null,null,null,`FY ${scope.fiscalYear} 1 - ${scope.fiscalPeriod}`,'FY 2026 1 - 10','Variance'],['Currency','Currency Type','FS Item/Account','1 IDR','1 IDR','1 IDR'],['IDR','CoCd','Example SGG /61110001',3,2,1]]);
 for(const s of ['cc_adm','cc_psr'])app(s,[['Cost Elements','Act. Costs'],['61110001 Example',1],['* Debit',1]]);
 app('Rincian Biaya',[['G/L acc','ADM','PSR'],['61110001',1,0]]);
 return XLSX.write(w,{type:'buffer',bookType:'xlsx'});
}
async function gate(path,method='GET',session){
 const url=new URL(base+path);
 return middleware({url:url.href,nextUrl:url,method,headers:new Headers(),cookies:{get:()=>session?{value:session}:undefined}});
}
async function run(){
 assert.equal((await post(humanPath,{deviceId,scope},{})).status,401);
 assert.equal((await post(humanPath,{deviceId,scope},{...fin,origin:'http://invalid.example'})).status,403);
 const created=await post(humanPath,{deviceId,scope},fin);assert.equal(created.status,201,JSON.stringify(created));
 const duplicate=await post(humanPath,{deviceId,scope},fin);assert.equal(duplicate.status,409);
 assert.equal((await ask('heartbeat',{state:'READY'})).data.nextKind,'COST_TB_EXTRACT');
 assert.equal((await ask('poll',{},otherToken)).data.job,null);
 const picked=await ask('poll');assert.equal(picked.status,200,JSON.stringify(picked));const job=picked.data.job;assert.equal(job.id,created.data.job.id);
 assert.deepEqual(parameters(job.parameters),parameters(scope));
 assert.equal((await ask('poll')).data.job,null);
 const bytes=fixture(scope), result={kind:'COST_TB_EXTRACT',jobId:job.id,lease:job.lease,mode:'LOCAL_FIXTURE',scope,sha256:sha(bytes),workbook:bytes.toString('base64')};
 assert.equal((await ask('complete',result,otherToken)).status,409);
 const done=await ask('complete',result);assert.equal(done.data.status,'REVIEW',JSON.stringify(done));
 assert.equal((await ask('complete',result)).data.status,'REVIEW');assert.equal(files.size,1);
 const history=await (await fetch(base+humanPath+'?deviceId='+deviceId,{headers:fin})).json();assert.equal(history.items[0].summary.sourceMode,'LOCAL_FIXTURE');
 const got=await fetch(`${base}${humanPath}/${job.id}/workbook`,{headers:fin});assert.equal(got.status,200);assert.equal(sha(Buffer.from(await got.arrayBuffer())),sha(bytes));
 assert.equal((await fetch(`${base}${humanPath}/${job.id}/workbook`)).status,401);
 assert.equal((await database.query('select value from hpp_guard_fixture where id=1')).rows[0].value,'original');
 const compactScope={...scope,fiscalPeriod:10};
 assignedMaster={scope:compactScope,revision:5,adjustments:[],coaDirectory:[{id:1,code:'61110001'}],natures:[],
  mappings:['ADUM','PASAR'].map((g,i)=>({id:i+1,sourceLogicalCode:'CC_'+g,coaId:1,mappingAction:'INCLUDE',
    costGroupId:i+1,natureId:i+11,groupCode:g,natureCode:'N01',targetActive:true,natureCalculationType:'MAPPED'}))};
 Object.assign(process.env,{COST_TB_PREVIEW:'true',COST_TB_COMPACT_ENABLED:'true',COST_TB_PREVIEW_DB_CA:'fixture only',
  COST_TB_PREVIEW_DATABASE_URL:'postgresql://sigactiva_tb_preview.hrphqahroytajufkfkxg:fixture@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'});
 assert.equal((await gate('/api/auth/me')).status,401,'stage session status still requires authentication');
 assert.equal((await gate('/api/auth/me','GET','fixture-only')).status,200,'client guard can verify a signed-in stage session');
 assert.equal((await gate('/api/auth/me','POST','fixture-only')).status,404,'read-only allowlist must not allow POST');
 assert.equal((await gate('/api/auth/register','POST','fixture-only')).status,404,'stage signup remains unavailable');
 const compact=await post(humanPath,{deviceId,scope:compactScope},fin);
 assert.equal(compact.status,201,JSON.stringify(compact));
 assert.equal((await ask('poll')).data.job,null);
 const claimed=await ask('poll',{tbCompactCapable:true});
 assert.equal(claimed.status,200,JSON.stringify(claimed));const cj=claimed.data.job;
 assert.equal(cj.id,compact.data.job.id);
 const compactBook=XLSX.read(fixture(compactScope),{type:'buffer'});
 compactBook.Sheets['Rincian Biaya']=XLSX.utils.aoa_to_sheet([['G/L acc','ADM','PSR'],['61110001',1,1]]);
 XLSX.utils.book_append_sheet(compactBook,XLSX.utils.aoa_to_sheet([
   ['Umum & Administrasi'],['Bahan Penolong','0.001'],['Total Adum','0.001'],
   ['Pemasaran'],['Perniagaan','0.001'],['Total Perniagaan','0.001'],
 ]),'SI');
 const formulaSheet=XLSX.utils.aoa_to_sheet([['Adjustment trace',12],['Subtotal',0]]);
 formulaSheet.B2={t:'n',v:24,f:'B1*2',z:'#,##0.00'};
 XLSX.utils.book_append_sheet(compactBook,formulaSheet,'Kontrol Formula');
 const raw=XLSX.write(compactBook,{type:'buffer',bookType:'xlsx'});
 const packet=await desktopLocal.calculateLocalTbWorkbook(raw,cj.parameters.compactPlan);
 assert.equal(packet.body.companyTotal,'2.00');
 assert.equal((await fetch(base+humanPath+'/'+cj.id+'/workbook',{headers:fin})).status,404);
 const cb={kind:'COST_TB_EXTRACT',jobId:cj.id,lease:cj.lease,mode:'LOCAL_FIXTURE',
   compactJson:packet.packageJson,sha256:packet.packageSha256,sourceSha256:sha(raw)};
 assert.equal((await ask('complete',cb,otherToken)).status,409);
 assignedMaster.adjustments=[{adjustmentId:1,amount:'1.00'}];
 assert.equal((await ask('complete',cb)).status,409);
 assignedMaster.adjustments=[];
 const saved=await ask('complete',cb);
 assert.equal(saved.status,200,JSON.stringify(saved));
 assert.deepEqual(saved.data,{id:cj.id,status:'REVIEW',duplicate:false});
 assert.deepEqual((await ask('complete',cb)).data,{id:cj.id,status:'REVIEW',duplicate:true});
 const dl=await fetch(base+humanPath+'/'+cj.id+'/compact',{headers:fin});
 assert.equal(dl.status,200);assert.equal(await dl.text(),packet.packageJson);
 assert.equal(files.size,1,'compact job must not write to workbook storage');
 assert.equal((await database.query('select count(*) as n from cost_tb_agent_jobs where "compactPacket" is not null')).rows[0].n,1);
 Object.assign(process.env,{COST_TB_ARCHIVE_ENABLED:'true',COST_TB_PREVIEW_ARCHIVE_ACCESS:mockAccess});
 const edgeUrl=storageOrigin+'/functions/v1/tb-preview-workbooks';
 assert.equal((await fetch(edgeUrl,{method:'POST',body:'{}'})).status,401);
 assert.equal((await fetch(edgeUrl,{method:'POST',headers:{'x-tb-archive-access':mockAccess},body:JSON.stringify({action:'download',path:'../other.xlsx'})})).status,400);
 const goodPath=humanPath+'/'+cj.id+'/workbook';
 const good=await gate(goodPath,'GET','fixture-only'); assert.equal(good.status,200);
 assert.equal((await gate(goodPath)).status,401);
 assert.equal((await gate(goodPath,'PUT','fixture-only')).status,404);
 assert.equal((await gate(goodPath+'/other','GET','fixture-only')).status,404);
 assert.equal((await gate('/api/cost-structure/production-only','GET','fixture-only')).status,404);
 for(const id of [1,2]){
  assert.equal((await gate('/cost-structure/monthly/'+id+'/adjustments','GET','fixture-only')).status,200);
  assert.equal((await gate('/api/cost-structure/periods/'+id+'/adjustments','GET','fixture-only')).status,200);
  assert.equal((await gate('/api/cost-structure/periods/'+id+'/adjustments')).status,401);
 }
 assert.equal((await gate('/api/cost-structure/periods/3/adjustments','GET','fixture-only')).status,404);
 process.env.COST_TB_ARCHIVE_ENABLED='false';
 assert.equal((await gate(goodPath,'GET','fixture-only')).status,404);
 process.env.COST_TB_ARCHIVE_ENABLED='true';
 const originalWorkbookMissing=await fetch(base+humanPath+'/'+cj.id+'/workbook',{headers:fin});
 assert.equal(originalWorkbookMissing.status,404,'old compact jobs must not appear to contain a workbook');
 await post(humanPath,{deviceId,scope:compactScope},fin);
 assert.equal((await ask('poll',{tbCompactCapable:true})).data.job,null,'old agent must not claim archive job');
 const newJob=(await ask('poll',{tbCompactCapable:true,tbArchiveCapable:true})).data.job;
 assert.equal(newJob.parameters.archiveRequired,true);
 const next={...cb,jobId:newJob.id,lease:newJob.lease};
 assert.equal((await ask('complete',next)).status,409);
 assert.equal((await ask('prepareWorkbook',next,otherToken)).status,409);
 const slot=await ask('prepareWorkbook',next);
 assert.equal(slot.status,200,JSON.stringify(slot));
 assert.equal((await ask('prepareWorkbook',{...next,sourceSha256:'b'.repeat(64)})).status,409);
 assert.equal((await ask('complete',next)).status,409);
 const path=new URL(slot.data.uploadUrl).pathname.split(bucket+'/')[1];
 const wrong=Buffer.from(raw);wrong[wrong.byteLength-1]^=1;
 archived.set(path,wrong);
 assert.equal((await ask('complete',next)).status,409,'storage bytes must match the packet source digest');
 archived.delete(path);
 assert.equal((await fetch(slot.data.uploadUrl,{method:'PUT',body:raw})).status,200);
 assert.equal((await ask('prepareWorkbook',next)).data.alreadyUploaded,true);
 assert.equal((await ask('complete',next)).status,200);
 assert.equal((await ask('complete',next)).data.duplicate,true);
 assert.equal(archived.size,1);
 const link=base+humanPath+'/'+newJob.id+'/workbook';
 assert.equal((await fetch(link,{redirect:'manual'})).status,401);
 const redirect=await fetch(link,{headers:fin,redirect:'manual'});
 assert.equal(redirect.status,303);
 assert.equal(new URL(redirect.headers.get('location')).searchParams.get('download'),'TB-2000-2026-10.xlsx');
 const downloaded=await fetch(redirect.headers.get('location'));
 const downloadBytes=Buffer.from(await downloaded.arrayBuffer());
 assert(downloadBytes.equals(raw));
 const reopened=XLSX.read(downloadBytes,{type:'buffer',cellNF:true});
 assert.equal(reopened.Sheets['Kontrol Formula'].B2.f,'B1*2');
 assert.equal(reopened.Sheets['Kontrol Formula'].B2.z,'#,##0.00');
 assert.equal((await database.query('select count(*) as n from cost_tb_agent_jobs where "compactPacket" is not null')).rows[0].n,2);
 process.env.COST_TB_REVISION_ENABLED='true';
 const adjustPath='/api/cost-structure/periods/5/adjustments';
 const save=await post(adjustPath,{action:'save',draft:{}},fin);
 assert.equal(save.status,201,JSON.stringify(save));assert.equal(save.data.recalculation,'COMPLETED');
 assert.equal(save.data.revision.status,'QUEUED');assert.equal(testRecalculated,1);
 const again=await post(adjustPath,{action:'save',draft:{}},fin);
 assert.equal(again.data.revision.jobId,save.data.revision.jobId,'same adjustment composes one job');
 assert.equal((await ask('poll',{tbCompactCapable:true,tbArchiveCapable:true})).data.job,null);
 const revFlags={tbCompactCapable:true,tbArchiveCapable:true,tbRevisionCapable:true};
 const ping=await ask('heartbeat',{...revFlags,state:'WAITING_LOGIN'});assert.equal(ping.data.hasRevision,true);
 const claimRev=await ask('poll',{...revFlags,revisionOnly:true});
 assert.equal(claimRev.status,200,JSON.stringify(claimRev));
 const j=claimRev.data.job;assert.equal(j.id,save.data.revision.jobId);
 assert.equal(j.parameters.compactPlan.workbookRevision.baseId,newJob.id);
 const revBody={kind:'COST_TB_EXTRACT',jobId:j.id,lease:j.lease,mode:'LOCAL_FIXTURE',sourceSha256:sha(raw)};
 assert.equal((await ask('revisionSource',revBody,otherToken)).status,409);
 const input=await ask('revisionSource',revBody);
 assert.equal(input.status,200,JSON.stringify(input));
 const originalBytes=Buffer.from(await (await fetch(input.data.sourceUrl)).arrayBuffer());
 assert(originalBytes.equals(raw));
 const withAdjustment=await desktopLocal.calculateLocalTbWorkbook(originalBytes,j.parameters.compactPlan);
 assert.equal(withAdjustment.body.companyTotal,'2.75');
 const revisedBytes=revisionWorkbook.buildRevisedWorkbook(originalBytes,j.parameters.compactPlan,packet.body,withAdjustment.body);
 const forbidden=await ask('prepareWorkbook',{...revBody,workbookSha256:sha(raw)});
 assert.equal(forbidden.status,400);
 const revPayload={...revBody,workbookSha256:sha(revisedBytes),compactJson:withAdjustment.packageJson,sha256:withAdjustment.packageSha256};
 const revSlot=await ask('prepareWorkbook',revPayload);
 assert.equal(revSlot.status,200,JSON.stringify(revSlot));
 assert.equal((await fetch(revSlot.data.uploadUrl,{method:'PUT',body:revisedBytes})).status,200);
 const revComplete=await ask('complete',revPayload);assert.equal(revComplete.status,200,JSON.stringify(revComplete));
 assert.equal((await ask('complete',revPayload)).data.duplicate,true);
 const revisedLink=await fetch(base+humanPath+'/'+j.id+'/workbook',{headers:fin,redirect:'manual'});
 assert.equal(revisedLink.status,303);
 assert.match(new URL(revisedLink.headers.get('location')).searchParams.get('download'),/revisi/);
 const fromRevised=Buffer.from(await (await fetch(revisedLink.headers.get('location'))).arrayBuffer());
 assert(fromRevised.equals(revisedBytes));assert(!fromRevised.equals(raw));
 const originalAfter=await fetch(link,{headers:fin,redirect:'manual'});
 assert(Buffer.from(await (await fetch(originalAfter.headers.get('location'))).arrayBuffer()).equals(raw));
 assert.equal(archived.size,2,'old archive not overwritten');
 assignedMaster.adjustments[0].amount='0.85';
 const newer=await tbQueue.enqueueTbRevision(compactScope,1);
 const newerClaim=(await ask('poll',{...revFlags,revisionOnly:true})).data.job;
 assert.equal(newerClaim.id,newer.jobId);
 assignedMaster.adjustments[0].amount='0.95';
 assert.equal((await tbQueue.enqueueTbRevision(compactScope,1)).status,'WAITING_AGENT');
 const superseded=(await ask('complete',{...revPayload,jobId:newerClaim.id,lease:newerClaim.lease})).data;
 assert.equal(superseded.status,'FAILED');
 assert.equal(superseded.revision,'QUEUED');
 const replacement=(await ask('poll',{...revFlags,revisionOnly:true})).data.job;
 assert.equal(replacement.parameters.compactPlan.adjustments[0].amount,'0.95');
 assert.equal(archived.size,2,'stale result did not replace either stored workbook');
 process.env.VERCEL_ENV='production';
 assert.equal((await fetch(link,{headers:fin,redirect:'manual'})).status,404);
 assert.equal((await post(humanPath,{deviceId,scope},fin)).status,404);
 assert.equal((await ask('complete',result)).status,404);
 console.log('HTTP_SMOKE_PASS: request → queue → device poll → workbook → review → byte-identical download; compact: local workbook → packet + original private archive; signed download byte-identical; stale revisions, foreign devices, missing files and wrong bytes rejected; adjustment save → recalc + queue → offline worker → revised Excel; no activation');
}
try{await run();}finally{await new Promise(r=>server.close(r));await database.close();}
