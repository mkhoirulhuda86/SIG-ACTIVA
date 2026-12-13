import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const registration=require('ts-node').register({transpileOnly:true,compilerOptions:{module:'CommonJS',moduleResolution:'node'}});
const agent=(name)=>require('../../lib/cost-structure/agent/'+name+'.ts');
const retry=agent('tb2000-form-retry');
const {desktopMasterHashes}=agent('desktop-workbook');
const {buildTb2000ResumeSnapshot}=agent('tb2000-form-resume');
const {TB_STAGING_ORIGIN,TB_STAGING_PROJECT}=agent('tb-staging-database');
registration.enabled(false);
const modulePath=process.env.SIG_PGLITE_MODULE;
if(!modulePath)throw Error('Set SIG_PGLITE_MODULE to an installed PGlite ES module.');
const {PGlite}=await import(modulePath);
const route=await readFile(new URL('../../app/api/cost-structure/tb-sync/[id]/retry-failed-2000/route.ts',import.meta.url),'utf8');
const id='a0000000-0000-0000-0000-000000000000', device='b0000000-0000-0000-0000-000000000000', actor=1;
const scope={companyCode:'2000',fiscalYear:2025,fiscalPeriod:10};
const sha='a'.repeat(64);
const prior={scope,revision:1,mappings:[],natures:[],adjustments:[],coaDirectory:[{id:1,code:'10000000'}]};
const next={...prior,coaDirectory:[...prior.coaDirectory,{id:2,code:'10000001'}]};
const compactPlan={...prior,needsForm:true};
const capture={jobId:id,scope,sourceSha256:sha,capturedAt:1000};
const formResume=buildTb2000ResumeSnapshot(capture,prior,{},1001,desktopMasterHashes(prior).adjustmentSha256);
const summary={reason:'INVALID_OUTPUT',formCapture:{sourceSha256:sha,capturedAt:capture.capturedAt},formResume};
const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_MULTIPERIOD_ENABLED:'true',
 COST_TB_2000_PRODUCTION_ENABLED:'true',COST_TB2000_FORM_PILOT_ENABLED:'true',COST_TB_STAGING_PILOT_PERIOD:'2025-10',
 SUPABASE_URL:TB_STAGING_ORIGIN,DATABASE_URL:`postgres://sigactiva_tb_preview:never-connect@db.${TB_STAGING_PROJECT}.supabase.co/postgres`,
 COST_TB_STAGING_DEVICE_ID:device,COST_TB_STAGING_ARCHIVE_ACCESS:'f'.repeat(64),COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-staging',
 COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED:'true',COST_TB2000_FORM_RETRY_JOB:id,
 COST_TB2000_FORM_RETRY_SOURCE_SHA256:sha,COST_TB2000_FORM_RETRY_INPUTS_SHA256:formResume.inputsSha256,
 COST_TB2000_FORM_RETRY_PRIOR_MAPPING:desktopMasterHashes(prior).mappingSha256,COST_TB2000_FORM_RETRY_APPROVED_MAPPING:desktopMasterHashes(next).mappingSha256};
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
  await db.exec(`CREATE ROLE stage_retry;
   GRANT USAGE ON SCHEMA public TO stage_retry;
   GRANT SELECT (id,"revokedAt"), UPDATE ("revokedAt") ON public.desktop_agent_devices TO stage_retry;
   GRANT SELECT ON public.cost_tb_agent_jobs TO stage_retry;
   GRANT UPDATE (status,"leaseHash","completedAt",summary) ON public.cost_tb_agent_jobs TO stage_retry;
   CREATE POLICY stage_retry_read ON public.cost_tb_agent_jobs FOR SELECT TO stage_retry
     USING ("deviceId"='${device}' AND "companyCode"='2000' AND "fiscalYear"=2025 AND "fiscalPeriod"=10);
   CREATE POLICY stage_retry_update ON public.cost_tb_agent_jobs FOR UPDATE TO stage_retry
     USING ("deviceId"='${device}' AND "companyCode"='2000' AND "fiscalYear"=2025 AND "fiscalPeriod"=10)
     WITH CHECK ("deviceId"='${device}' AND "companyCode"='2000' AND "fiscalYear"=2025 AND "fiscalPeriod"=10)`);
  assert.equal((await db.query(`SELECT has_column_privilege('stage_retry','public.cost_tb_agent_jobs','compactPlan','UPDATE') AS allowed`)).rows[0].allowed,false);
  await db.query('INSERT INTO public.desktop_agent_devices(id) VALUES($1)',[device]);
  await db.query('INSERT INTO public.users VALUES($1),($2)',[actor,actor+1]);
  await db.query(`INSERT INTO public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",
    status,"completedAt","compactPlan",summary) VALUES($1,$2,$3,'2000',2025,10,'FAILED',now(),$4::jsonb,$5::jsonb)`,
    [id,device,actor,JSON.stringify(compactPlan),JSON.stringify(summary)]);
  let actorNow=actor, rejectGuard=false;
  const privateLogs=[];
  const query=(tx,parts,params)=>tx.query(parts.reduce((sql,s,i)=>sql+(i?'$'+i:'')+s,''),params);
  class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
  const reply=(body,status=200)=>({status,body});
  const mocks={
   '@/lib/cost-structure/auth':{requireCostStructurePrepare:async()=>({user:{uid:actorNow}})},
   '@/lib/cost-structure/agent/desktop-master':{loadDesktopMaster:async()=>rejectGuard?prior:next},
   '@/lib/cost-structure/agent/tb2000-form-retry':{...retry,tb2000AdditiveRetryPin:()=>retry.tb2000AdditiveRetryPin(env)},
   '@/lib/hpp/agent-server':{AgentError,fail:e=>{if(!e.status)throw e;return reply({error:e.message},e.status);},reply},
   '@/lib/prisma':{prisma:{$transaction:cb=>db.transaction(async tx=>{
    await tx.exec('SET LOCAL ROLE stage_retry');
    return cb({
     $queryRaw:async(parts,...args)=>(await query(tx,parts,args)).rows,
     $executeRaw:async(parts,...args)=>(await query(tx,parts,args)).affectedRows,
    });
   })}},
  };
  const js=ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exported={};
  new Function('require','exports','console','process',js)(name=>{assert.ok(name in mocks,name);return mocks[name];},exported,{warn:(...args)=>privateLogs.push(args)},{env});
  const origin='https://preview.example.invalid';
  const invoke=(header=origin,body=null,headers={})=>exported.POST({headers:new Headers({origin:header,...headers}),nextUrl:{origin},body},{params:Promise.resolve({id})});
  assert.ok(retry.tb2000AdditiveRetryPin(env),'synthetic Preview must meet the actual route gate');
  env.COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED='false';assert.equal((await invoke()).status,404);env.COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED='true';
  env.VERCEL_ENV='production';assert.equal((await invoke()).status,404);env.VERCEL_ENV='preview';
  await db.query(`UPDATE public.cost_tb_agent_jobs SET "completedAt"=now()-interval '121 minutes' WHERE id=$1`,[id]);
  assert.equal((await invoke()).status,409);
  await db.query(`UPDATE public.cost_tb_agent_jobs SET "completedAt"=now() WHERE id=$1`,[id]);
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
  const [{status,summary:s,compactPlan:storedPlan}]=(await db.query('SELECT status,summary,"compactPlan" FROM public.cost_tb_agent_jobs WHERE id=$1',[id])).rows;
  assert.equal(status,'QUEUED');assert.deepEqual(storedPlan,compactPlan);assert.deepEqual(s.formCapture,summary.formCapture);assert.deepEqual(s.formResume,summary.formResume);
  assert.equal(s.formRetry.protocol,retry.TB2000_ADDITIVE_RETRY);assert.equal(s.formRetry.actorId,actor);assert.equal(s.formRetry.reason,'INVALID_OUTPUT');assert.ok(s.formRetry.previousFailureAt);
  await db.query(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"completedAt"=now(),
    summary=summary||'{"reason":"INVALID_OUTPUT"}'::jsonb WHERE id=$1`,[id]);
  assert.equal((await invoke()).status,409);
 }finally{await db.close();}
});
