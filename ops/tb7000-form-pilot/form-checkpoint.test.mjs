import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const PGLITE = process.env.SIG_PGLITE_MODULE;
if (!PGLITE) throw new Error('Set SIG_PGLITE_MODULE to an installed PGlite ES module.');
const { PGlite }=await import(PGLITE);
const recovery=await readFile(new URL('./capture-recovery.sql', import.meta.url),'utf8');
const checkpoint=await readFile(new URL('./form-checkpoint.sql', import.meta.url),'utf8');
const review=await readFile(new URL('../../prisma/migrations/20261212145000_cost_tb_agent_review/migration.sql',import.meta.url),'utf8');
const ids={job:'aaabbbbb-1234-1234-1234-123456789abc',device:'abbbbbbb-1234-1234-1234-123456789abc',actor:27};
const lease='a'.repeat(64), source='b'.repeat(64);
const values={protocol:1,jobId:ids.job,sourceSha256:source,inputsSha256:'c'.repeat(64),
  scope:{companyCode:'7000',fiscalYear:2026,fiscalPeriod:10},adjustments:[],prices:[{price:'51.0000'}]};
const get=(db)=>db.query('select id,status,"leaseUntil",summary from public.cost_tb_agent_jobs order by id');
async function seed(fiscalPeriod=10){
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create role sigactiva_tb_preview;
    create table public.desktop_agent_devices(id varchar(36) primary key, "revokedAt" timestamptz);
    create table public.users(id integer primary key);
    create table public.cost_adjustments("periodId" integer not null);
    create schema storage; create table storage.buckets(id text primary key,name text,public bool,file_size_limit int,allowed_mime_types text[]);`);
  await db.exec(review);
  await db.exec(checkpoint);
  await db.exec(recovery);
  await db.query('insert into public.desktop_agent_devices(id) values ($1)',[ids.device]);
  await db.query('insert into public.users(id) values ($1)',[ids.actor]);
  await db.query(`insert into public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",
    status,"leaseUntil","leaseHash","compactPlan") values ($1,$2,$3,'7000',2026,$5,'RUNNING',now()+interval '60 seconds',$4,$6::jsonb)`,
  [ids.job,ids.device,ids.actor,lease,fiscalPeriod,JSON.stringify({needsForm:true,scope:{...values.scope,fiscalPeriod}})]);
  return db;
}
const hold=async(db, proposed=lease)=> (await db.query('select public.tb7000_hold_for_form($1,$2,$3,$4) as ok',
  [ids.job,ids.device,proposed,source])).rows[0].ok;
const resume=async(db,input=values,actor=ids.actor)=> (await db.query('select public.tb7000_resume_form($1,$2,$3,$4,$5) as ok',
  [ids.job,ids.device,actor,source,JSON.stringify(input)])).rows[0].ok;

test('same original job pauses, frees SAP lease, reserves scope and resumes once',async()=>{
  const db=await seed();
  try {
    assert.equal(await hold(db,'d'.repeat(64)),false);
    assert.equal(await hold(db),true);
    assert.equal(await hold(db),false);
    const [waiting]=(await get(db)).rows;
    assert.equal(waiting.status,'WAITING_FORM');
    assert.equal(waiting.leaseUntil,null);
    assert.equal(waiting.summary.formCapture.sourceSha256,source);
    await assert.rejects(db.query(`insert into public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod")
      values ('faabbbbb-1234-1234-1234-123456789abc',$1,$2,'7000',2026,10)`,[ids.device,ids.actor]),/duplicate key/);
    assert.equal(await resume(db,values,90),false);
    assert.equal(await resume(db,{...values,sourceSha256:'e'.repeat(64)}),false);
    assert.equal(await resume(db,{...values,scope:{...values.scope,fiscalPeriod:11}}),false);
    assert.equal(await resume(db),true);
    assert.equal(await resume(db),false);
    const [queued]=(await get(db)).rows;
    assert.equal(queued.id,waiting.id);
    assert.equal(queued.status,'QUEUED');
    assert.deepEqual(queued.summary.formResume,values);
  } finally { await db.close(); }
});
test('client roles cannot call either checkpoint routine',async()=>{
  const db=await seed();
  try{
    const cap=await db.query(`select
     has_function_privilege('anon','public.tb7000_hold_for_form(uuid,character varying,text,text)','EXECUTE') as hold,
     has_function_privilege('authenticated','public.tb7000_resume_form(uuid,character varying,integer,text,jsonb)','EXECUTE') as resume`);
    assert.deepEqual(cap.rows,[{hold:false,resume:false}]);
  }finally{await db.close();}
});

test('resume capture preserves the failed job and rejects reuse or unexpected ownership',async()=>{
  const db=await seed();
  try {
    await db.exec(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=date_trunc('milliseconds',now()),summary='{"reason":"SCRIPT_FAILED"}'`);
    const {rows:[before]}=await db.query('select "completedAt" as at from public.cost_tb_agent_jobs');
    const call=async(actor=ids.actor, hash=source, at=before.at)=>
      (await db.query('select public.tb7000_request_capture_recovery($1,$2,$3,$4,$5) as ok',[ids.job,ids.device,actor,at,hash])).rows[0].ok;
    assert.equal(await call(795),false);
    assert.equal(await call(ids.actor,'not a hash'),false);
    assert.equal(await call(ids.actor,source,new Date(0)),false);
    const other='faabbbbb-1234-1234-1234-123456789abc';
    await db.query(`INSERT INTO public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod")
      VALUES ($1,$2,$3,'7000',2026,10)`,[other,ids.device,ids.actor]);
    assert.equal(await call(),false);
    await db.query('delete from public.cost_tb_agent_jobs where id=$1',[other]);
    assert.equal(await call(),true);
    const [job]=(await get(db)).rows;
    assert.equal(job.id,ids.job);
    assert.equal(job.status,'QUEUED');
    assert.equal(job.leaseUntil,null);
    assert.equal(job.summary.captureRecovery.checkpointSha256,source);
    await db.query(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"completedAt"=$1`,[before.at]);
    assert.equal(await call(),false);
  }finally{await db.close();}
});

test('direct browser clients have no recovery privileges',async()=>{
  const db=await seed();
  try {
    const {rows}=await db.query(`SELECT
      has_function_privilege('anon','public.tb7000_request_capture_recovery(uuid,character varying,integer,timestamp with time zone,text)','EXECUTE') AS anon,
      has_function_privilege('authenticated','public.tb7000_request_capture_recovery(uuid,character varying,integer,timestamp with time zone,text)','EXECUTE') AS authenticated,
      has_function_privilege('sigactiva_tb_preview','public.tb7000_request_capture_recovery(uuid,character varying,integer,timestamp with time zone,text)','EXECUTE') AS stage,
      (select not prosecdef from pg_proc where oid=to_regprocedure('public.tb7000_request_capture_recovery(uuid,character varying,integer,timestamp with time zone,text)')) AS invoker`);
    assert.deepEqual(rows,[{anon:false,authenticated:false,stage:true,invoker:true}]);
  }finally{await db.close();}
});

test('a different staged month holds and resumes only the original typed plan',async()=>{
  const db=await seed(9);
  try{
    assert.equal(await hold(db),true);
    assert.equal(await resume(db),false);
    assert.equal(await resume(db,{...values,scope:{...values.scope,fiscalPeriod:9}}),true);
    const [job]=(await get(db)).rows;
    assert.equal(job.id,ids.job);
    assert.equal(job.summary.formResume.scope.fiscalPeriod,9);
  } finally {await db.close();}
});
test('unverified opening month and mismatched plan cannot enter form wait',async()=>{
  const january=await seed(1), changed=await seed(9);
  try{
    assert.equal(await hold(january),false);
    await changed.query('update public.cost_tb_agent_jobs set "fiscalPeriod"=8');
    assert.equal(await hold(changed),false);
  } finally {await january.close();await changed.close();}
});

test('persisted inactivity cannot be removed, added by form, or changed',async()=>{
  const db=await seed();
  try{
    assert.equal(await hold(db),true);
    const evidence={protocol:1,sourceSha256:source,test:'persisted by authenticated route'};
    assert.equal(await resume(db,{...values,dmoInactivity:evidence}),false);
    await db.query(`update public.cost_tb_agent_jobs set
      summary=jsonb_set(summary,'{formCapture,dmoInactivity}',$1::jsonb) where id=$2`,[JSON.stringify(evidence),ids.job]);
    assert.equal(await resume(db,values),false);
    assert.equal(await resume(db,{...values,dmoInactivity:{...evidence,test:'changed'}}),false);
    assert.equal(await resume(db,{...values,dmoInactivity:evidence}),true);
  } finally {await db.close();}
});

test('no-production-GI proof is locked to authenticated capture and may not be added, removed or replaced by form',async()=>{
 const db=await seed();
 try{
  const native={protocol:1,jobId:ids.job,sourceSha256:source,verifiedAssumption:'synthetic test shape only'};
  assert.equal(await hold(db),true);
  assert.equal(await resume(db,{...values,dmoNoProductionGi:native}),false);
  await db.query(`update public.cost_tb_agent_jobs set summary=jsonb_set(summary,'{formCapture,dmoNoProductionGi}',$1::jsonb)
    where id=$2`,[JSON.stringify(native),ids.job]);
  assert.equal(await resume(db),false);
  assert.equal(await resume(db,{...values,dmoNoProductionGi:{...native,jobId:'different'}}),false);
  assert.equal(await resume(db,{...values,dmoNoProductionGi:native}),true);
 }finally{await db.close();}
});

test('upgrading the existing October staging contract does not enable another period',async()=>{
  const upgrade=await readFile(new URL('./no-production-gi-oct-staging-upgrade.sql',import.meta.url),'utf8');
  for(const fiscalPeriod of [10,11]){
    const db=await seed(fiscalPeriod);
    try {
      assert.equal(await hold(db),true);
      await db.exec(upgrade);
      const proof={protocol:1,mb51Sha256:'e'.repeat(64)};
      await db.query('UPDATE public.cost_tb_agent_jobs SET summary=jsonb_set(summary,\'{"formCapture","dmoNoProductionGi"}\',$1::jsonb)',[JSON.stringify(proof)]);
      const form={...values,scope:{...values.scope,fiscalPeriod}};
      assert.equal(await resume(db,form),false);
      assert.equal(await resume(db,{...form,dmoNoProductionGi:proof}),fiscalPeriod===10);
    } finally { await db.close(); }
  }
});

test('recovery denies an expired, out-of-scope, archived or simulated original job',async()=>{
 const db=await seed();
 try{
  const call=async()=>{
   const [{stamp}]=(await db.query('SELECT "completedAt"::text AS stamp FROM public.cost_tb_agent_jobs')).rows;
   return (await db.query('SELECT public.tb7000_request_capture_recovery($1,$2,$3,$4,$5) as ok',
    [ids.job,ids.device,ids.actor,stamp,source])).rows[0].ok;
  };
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now()-interval '121 minutes',
    summary='{"reason":"SCRIPT_FAILED"}'`);
  assert.equal(await call(),false);
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET "fiscalPeriod"=9,"completedAt"=now()`);
  assert.equal(await call(),false);
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET "fiscalPeriod"=10,"objectKey"='synthetic-archived'`);
  assert.equal(await call(),false);
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET "objectKey"=NULL,"compactPlan"="compactPlan"||'{"simulationMode":"synthetic"}'`);
  assert.equal(await call(),false);
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET "compactPlan"="compactPlan"-'simulationMode'`);
  assert.equal(await call(),true);
 }finally{await db.close();}
});

test('SECURITY INVOKER never bypasses table privileges or RLS for the staged role',async()=>{
 const db=await seed();
 try{
  await db.exec(`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),
    summary='{"reason":"SCRIPT_FAILED"}'`);
  const [{stamp}]=(await db.query('SELECT "completedAt"::text AS stamp FROM public.cost_tb_agent_jobs')).rows;
  const call=()=>db.query('SELECT public.tb7000_request_capture_recovery($1,$2,$3,$4,$5) as ok',
    [ids.job,ids.device,ids.actor,stamp,source]);
  await db.exec('SET ROLE sigactiva_tb_preview');
  await assert.rejects(call(),/permission denied/);
  await db.exec(`RESET ROLE;
    GRANT SELECT, UPDATE ON public.cost_tb_agent_jobs TO sigactiva_tb_preview;
    GRANT SELECT ON public.desktop_agent_devices TO sigactiva_tb_preview;
    SET ROLE sigactiva_tb_preview`);
  assert.deepEqual((await call()).rows,[{ok:false}]);
  await db.exec(`RESET ROLE;
   CREATE POLICY test_staged_visibility ON public.cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING (true);
   CREATE POLICY test_staged_job_update ON public.cost_tb_agent_jobs FOR UPDATE TO sigactiva_tb_preview USING (true) WITH CHECK (true);
   SET ROLE sigactiva_tb_preview`);
  assert.deepEqual((await call()).rows,[{ok:true}]);
 }finally{await db.close();}
});
