import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import ts from 'typescript';
import * as XLSX from 'xlsx';
import {PGlite} from '@electric-sql/pglite';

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
   update:async({where,data})=>query('update desktop_agent_devices set "runtimeState"=$2 where id=$1',[where.id,data.runtimeState]),
  },
  hppSyncJob:{updateMany:async()=>({count:0}),count:async()=>0,findFirst:async()=>null,findMany:async()=>[]},
  costTbAgentJob:{findUnique:async({where})=>(await query('select "objectKey","companyCode","fiscalYear","fiscalPeriod",status from cost_tb_agent_jobs where id=$1',[where.id])).rows[0]??null},
  $queryRaw:async(parts,...params)=>(await query(sql(parts,params),params)).rows,
  $executeRaw:async(parts,...params)=>(await query(sql(parts,params),params)).affectedRows,
 };
}
const prisma={...adapter(database),$transaction:async(arg)=>typeof arg==='function'?database.transaction(tx=>arg(adapter(tx))):Promise.all(arg)};
class NextResponse extends Response {static json(body,init){return new Response(JSON.stringify(body),{...init,headers:{...init?.headers,'content-type':'application/json'}});}}
const agentServer=load('./lib/hpp/agent-server.ts',{
 'node:crypto':{createHash,randomBytes,timingSafeEqual},'next/server':{NextResponse},'@/lib/prisma':{prisma},
 '@/lib/session':{},'./access':{},
});
const model=load('./lib/hpp/agent-model.ts'), presence=load('./lib/hpp/agent-presence.ts');
const tbPreview=load('./lib/cost-structure/agent/tb-preview.ts');
const period=load('./lib/cost-structure/agent/tb-workbook-period.ts',{xlsx:XLSX});
const sources=load('./lib/cost-structure/parsers/source-registry.ts'), amount=load('./lib/cost-structure/parsers/amount.ts');
const parser=load('./lib/cost-structure/parsers/workbook.ts',{xlsx:XLSX,'./amount':amount,'./source-registry':sources});
const files=new Map();
const costStructureStorage={
 exists:async k=>files.has(k),
 upload:async(k,bytes)=>{assert(!files.has(k));files.set(k,Buffer.from(bytes));},
 download:async k=>{assert(files.has(k));return files.get(k);},
};
const tbQueue=load('./lib/cost-structure/agent/tb-queue.ts',{
 'node:crypto':{createHash,randomUUID},'./tb-workbook-period':period,'@/lib/prisma':{prisma},
 '@/lib/hpp/agent-server':agentServer,'@/lib/cost-structure/parsers':parser,
 '@/lib/cost-structure/storage/supabase-storage':{costStructureStorage},'./tb-preview':tbPreview,
});
const common={
 '@/lib/prisma':{prisma},'@/lib/hpp/agent-server':agentServer,
 '@/lib/cost-structure/agent/tb-queue':tbQueue,'@/lib/cost-structure/agent/tb-preview':tbPreview,
 '@/lib/cost-structure/auth':{requireCostStructurePrepare:async req=>req.headers.get('x-smoke-finance')==='fixture-only'?{user:{uid:1}}:{error:new Response(null,{status:401})}},
 '@/lib/cost-structure/storage/supabase-storage':{costStructureStorage},
};
const human=load('./app/api/cost-structure/tb-sync/route.ts',common);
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
  const response=m?await workbook.GET(q,{params:Promise.resolve({id:m[1]})}):url.pathname==='/api/desktop-agent'?await machine.POST(q):await human[req.method](q);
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
 process.env.VERCEL_ENV='production';
 assert.equal((await post(humanPath,{deviceId,scope},fin)).status,404);
 assert.equal((await ask('complete',result)).status,404);
 console.log('HTTP_SMOKE_PASS: request → queue → device poll → workbook → review → byte-identical download; no activation; retries and isolation enforced');
}
try{await run();}finally{await new Promise(r=>server.close(r));await database.close();}
