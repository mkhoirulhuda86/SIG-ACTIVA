import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const modulePath=process.env.SIG_PGLITE_MODULE;
if(!modulePath)throw Error('Set SIG_PGLITE_MODULE to an installed PGlite ES module.');
const {PGlite}=await import(modulePath);
const route=await readFile(new URL('../../app/api/cost-structure/tb-sync/[id]/retry-failed-2000/route.ts',import.meta.url),'utf8');
const id='a0000000-0000-0000-0000-000000000000', device='b0000000-0000-0000-0000-000000000000', actor=1;
const scope={companyCode:'2000',fiscalYear:2026,fiscalPeriod:10};
const sha='a'.repeat(64), inputs='b'.repeat(64), previousMappingSha256='c'.repeat(64), mappingSha256='d'.repeat(64);
const compactPlan={scope,needsForm:true};
const summary={reason:'INVALID_OUTPUT',formCapture:{sourceSha256:sha},formResume:{inputsSha256:inputs}};
const migration=await readFile(new URL('../../prisma/migrations/20261212145000_cost_tb_agent_review/migration.sql',import.meta.url),'utf8');
const pilot=await readFile(new URL('../tb7000-form-pilot/form-checkpoint.sql',import.meta.url),'utf8');

test('actual staging route: absent permission, wrong owner, prior result and duplicate blocked; same job atomically queues once',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
   CREATE TABLE public.desktop_agent_devices(id varchar(36) PRIMARY KEY,"revokedAt" timestamptz);
   CREATE TABLE public.users(id integer PRIMARY KEY);
   CREATE TABLE public.cost_adjustments("periodId" integer NOT NULL);
   CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public bool,file_size_limit int,allowed_mime_types text[])`);
  await db.exec(migration); await db.exec(pilot);
  await db.query('INSERT INTO public.desktop_agent_devices(id) VALUES($1)',[device]);
  await db.query('INSERT INTO public.users VALUES($1),($2)',[actor,actor+1]);
  await db.query(`INSERT INTO public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",
    status,"completedAt","compactPlan",summary) VALUES($1,$2,$3,'2000',2026,10,'FAILED',now(),$4::jsonb,$5::jsonb)`,
    [id,device,actor,JSON.stringify(compactPlan),JSON.stringify(summary)]);
  let actorNow=actor, enabled=true, rejectGuard=false;
  const privateLogs=[];
  class GuardError extends Error {constructor(guard){super('must not be returned');this.guard=guard;}}
  const query=(tx,parts,params)=>tx.query(parts.reduce((sql,s,i)=>sql+(i?'$'+i:'')+s,''),params);
  class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
  const reply=(body,status=200)=>({status,body});
  const mocks={
   '@/lib/cost-structure/auth':{requireCostStructurePrepare:async()=>({user:{uid:actorNow}})},
   '@/lib/cost-structure/agent/desktop-master':{loadDesktopMaster:async()=>({scope})},
   '@/lib/cost-structure/agent/tb2000-form-pilot':{tb2000FormPilot:()=>enabled?{deviceId:device,scope}:null},
   '@/lib/cost-structure/agent/tb2000-form-retry':{
     tb2000RetryPin:()=>({jobId:id,repair:null}),Tb2000RetryGuardError:GuardError,buildTb2000RetryPlan:()=>{
       if(rejectGuard)throw new GuardError('CURRENT_MAPPING_PIN');
       return {plan:compactPlan,sourceSha256:sha,inputsSha256:inputs,previousMappingSha256,mappingSha256};
     }},
   '@/lib/hpp/agent-server':{AgentError,fail:e=>{if(!e.status)throw e;return reply({error:e.message},e.status);},reply},
   '@/lib/prisma':{prisma:{$transaction:cb=>db.transaction(tx=>cb({
    $queryRaw:async(parts,...args)=>(await query(tx,parts,args)).rows,
    $executeRaw:async(parts,...args)=>(await query(tx,parts,args)).affectedRows,
   }))}},
  };
  const js=ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exported={};
  new Function('require','exports','console',js)(name=>{assert.ok(name in mocks,name);return mocks[name];},exported,{warn:(...args)=>privateLogs.push(args)});
  const origin='https://preview.example.invalid';
  const invoke=(header=origin,body=null,headers={})=>exported.POST({headers:new Headers({origin:header,...headers}),nextUrl:{origin},body},{params:Promise.resolve({id})});
  enabled=false;assert.equal((await invoke()).status,404);enabled=true;
  assert.equal((await invoke('https://other.example.invalid')).status,403);
  const stream=(...chunks)=>new ReadableStream({start(c){for(const chunk of chunks)c.enqueue(chunk);c.close();}});
  assert.equal((await invoke(origin,stream(new Uint8Array([1])))).status,400);
  assert.equal((await invoke(origin,null,{'content-length':'1'})).status,400);
  assert.equal((await invoke(origin,stream(new Uint8Array([1])),{'content-length':'0'})).status,400);
  rejectGuard=true;
  assert.deepEqual(await invoke(origin,null),{status:409,body:{error:'Bukti atau master job tidak memenuhi izin pemulihan.'}});
  assert.deepEqual(privateLogs,[['TB2000_FORM_RETRY_REJECTED','CURRENT_MAPPING_PIN']]);
  rejectGuard=false;
  assert.equal((await invoke(origin,null)).status,200);
  // Reset this synthetic job only to separately verify the Vercel empty stream shape.
  await db.query(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"completedAt"=now(),summary=$1::jsonb WHERE id=$2`,
    [JSON.stringify(summary),id]);
  actorNow++;assert.equal((await invoke()).status,409);actorNow--;
  await db.query('UPDATE public.cost_tb_agent_jobs SET "resultHash"=$1 WHERE id=$2',[sha,id]);
  assert.equal((await invoke()).status,409);
  await db.query('UPDATE public.cost_tb_agent_jobs SET "resultHash"=NULL WHERE id=$1',[id]);
  const done=await invoke(origin,stream(new Uint8Array(0)),{'content-length':'0'});assert.deepEqual(done,{status:200,body:{id,status:'QUEUED',phase:'FORM_RESUME'}});
  const [{status,summary:s}]=(await db.query('SELECT status,summary FROM public.cost_tb_agent_jobs WHERE id=$1',[id])).rows;
  assert.equal(status,'QUEUED');assert.deepEqual(s.formCapture,summary.formCapture);assert.deepEqual(s.formResume,summary.formResume);
  assert.equal(s.formRetry.actorId,actor);assert.equal(s.formRetry.reason,'INVALID_OUTPUT');assert.ok(s.formRetry.previousFailureAt);
  await db.query(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"completedAt"=now(),
    summary=summary||'{"reason":"INVALID_OUTPUT"}'::jsonb WHERE id=$1`,[id]);
  assert.equal((await invoke()).status,409);
 }finally{await db.close();}
});
