import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const PGLITE = process.env.SIG_PGLITE_MODULE;
if (!PGLITE) throw new Error('Set SIG_PGLITE_MODULE to an installed PGlite ES module.');
const { PGlite }=await import(PGLITE);
const baseline=await readFile(new URL('../tb7000-form-pilot/form-checkpoint.sql', import.meta.url),'utf8');
const checkpoint=await readFile(new URL('./form-checkpoint.sql', import.meta.url),'utf8');
const review=await readFile(new URL('../../prisma/migrations/20261212145000_cost_tb_agent_review/migration.sql',import.meta.url),'utf8');
const ids={job:'aaabbbbb-1234-1234-1234-123456789abc',device:'abbbbbbb-1234-1234-1234-123456789abc',actor:27};
const lease='a'.repeat(64), source='b'.repeat(64);
const values={protocol:1,jobId:ids.job,sourceSha256:source,inputsSha256:'c'.repeat(64),
  scope:{companyCode:'2000',fiscalYear:2026,fiscalPeriod:10},adjustments:[],baselineAdjustmentSha256:'d'.repeat(64)};
const get=(db)=>db.query('select id,status,"leaseUntil",summary from public.cost_tb_agent_jobs order by id');
async function seed(fiscalPeriod=10){
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create table public.desktop_agent_devices(id varchar(36) primary key, "revokedAt" timestamptz);
    create table public.users(id integer primary key);
    create table public.cost_adjustments("periodId" integer not null);
    create schema storage; create table storage.buckets(id text primary key,name text,public bool,file_size_limit int,allowed_mime_types text[]);`);
  await db.exec(review);
  await db.exec(baseline);
  await db.exec(checkpoint);
  await db.query('insert into public.desktop_agent_devices(id) values ($1)',[ids.device]);
  await db.query('insert into public.users(id) values ($1)',[ids.actor]);
  await db.query(`insert into public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",
    status,"leaseUntil","leaseHash","compactPlan") values ($1,$2,$3,'2000',2026,$5,'RUNNING',now()+interval '60 seconds',$4,$6::jsonb)`,
  [ids.job,ids.device,ids.actor,lease,fiscalPeriod,JSON.stringify({needsForm:true,scope:{...values.scope,fiscalPeriod}})]);
  return db;
}
const hold=async(db, proposed=lease)=> (await db.query('select public.tb2000_hold_for_form($1,$2,$3,$4) as ok',
  [ids.job,ids.device,proposed,source])).rows[0].ok;
const resume=async(db,input=values,actor=ids.actor)=> (await db.query('select public.tb2000_resume_form($1,$2,$3,$4,$5) as ok',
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
      values ('faabbbbb-1234-1234-1234-123456789abc',$1,$2,'2000',2026,10)`,[ids.device,ids.actor]),/duplicate key/);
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
     has_function_privilege('anon','public.tb2000_hold_for_form(uuid,character varying,text,text)','EXECUTE') as hold,
     has_function_privilege('authenticated','public.tb2000_resume_form(uuid,character varying,integer,text,jsonb)','EXECUTE') as resume`);
    assert.deepEqual(cap.rows,[{hold:false,resume:false}]);
  }finally{await db.close();}
});

test('the actual shared queue claim cannot lease a second TB company while the device is busy',async()=>{
  const db=await seed();
  const first=ids.job, second='faabbbbb-1234-1234-1234-123456789abc';
  const code=await readFile(new URL('../../lib/cost-structure/agent/tb-queue.ts',import.meta.url),'utf8');
  const section=code.slice(code.indexOf('export async function claimTb('));
  const statements=[...section.matchAll(/`(UPDATE public\.cost_tb_agent_jobs[\s\S]*?)`/g)];
  assert.ok(statements.length>=2);
  const values={'id':ids.device,'sha(lease)':lease,'leaseUntil':new Date(Date.now()+60_000),
    'compactTbEnabled()':true,'compactCapable':true,'revisionCapable':false,'formResumeCapable':true,
    'captureRecoveryCapable':false,'dmoCollectorSha256':'','revisionOnly':false,'resume2000Only':false,'form2000RetryCapable':false,'form7000SimulationCapable':false,'noProductionGiCollectorSha256':'','fullCaptureRecoveryJob':'','form7000RetryJob':'','materializeJob':'','scopedForm7000':false,
    'scopes.map(tbScopeKey)':['7000:2026-10','2000:2026-10']};
  const params=[];
  const claim=statements[1][1].replace(/\$\{([^}]+)\}/g,(_whole,expr)=>{
    assert.ok(Object.hasOwn(values,expr),'Unexpected SQL binding: '+expr);
    params.push(values[expr]);return '$'+params.length;
  });
  try{
   await db.query(`insert into public.cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",status,"compactPlan")
    values ($1,$2,$3,'7000',2026,10,'QUEUED',$4::jsonb)`,[second,ids.device,ids.actor,JSON.stringify({needsForm:true})]);
   assert.deepEqual((await db.query(claim,params)).rows,[]);
   assert.deepEqual((await get(db)).rows.map(x=>x.status),['RUNNING','QUEUED']);
   assert.equal(await hold(db),true);
   await db.query(`update public.cost_tb_agent_jobs set summary='{"formRetry":{}}'::jsonb where id=$1`,[second]);
   assert.deepEqual((await db.query(claim,params)).rows,[]);
   // A worker with retry support is eligible; claim validation supplies the
   // separately validated original-job hashes before a real lease is sent.
   const retryParam=[...statements[1][1].matchAll(/\$\{([^}]+)\}/g)].findIndex(match=>match[1]==='form2000RetryCapable');
   assert.ok(typeof retryParam==='number'&&retryParam>=0);
   params[retryParam]=true;
   await db.query(`update public.cost_tb_agent_jobs set summary=NULL,
     "compactPlan"="compactPlan"||'{"simulationMode":"SAP_LIVE_WITH_SIMULATED_DMO"}'::jsonb where id=$1`,[second]);
   assert.deepEqual((await db.query(claim,params)).rows,[]);
   const simulationParam=[...statements[1][1].matchAll(/\$\{([^}]+)\}/g)]
     .findIndex(match=>match[1]==='form7000SimulationCapable');
   assert.ok(simulationParam>=0);
   params[simulationParam]=true;
   const assigned=(await db.query(claim,params)).rows;
   assert.deepEqual(assigned.map(x=>x.id),[second]);
   assert.equal((await get(db)).rows.find(x=>x.id===first).status,'WAITING_FORM');
   await db.query(`update public.cost_tb_agent_jobs set status='QUEUED',"leaseUntil"=NULL,
     "compactPlan"="compactPlan"-'simulationMode',summary='{"captureRecovery":{"checkpointKind":"FULL_NATIVE"}}'::jsonb where id=$1`,[second]);
   const bindings=[...statements[1][1].matchAll(/\$\{([^}]+)\}/g)].map(match=>match[1]);
   params[bindings.indexOf('captureRecoveryCapable')]=true;
   const jobParam=bindings.indexOf('fullCaptureRecoveryJob');
   assert.ok(jobParam>=0);
   assert.deepEqual((await db.query(claim,params)).rows,[]);
   params[jobParam]=first;
   assert.deepEqual((await db.query(claim,params)).rows,[]);
   params[jobParam]=second;
   assert.deepEqual((await db.query(claim,params)).rows.map(x=>x.id),[second]);

   const setBinding=(key,value)=>bindings.forEach((binding,i)=>{if(binding===key)params[i]=value;});
   await db.query(`update public.cost_tb_agent_jobs set status='QUEUED',"leaseUntil"=NULL,summary=NULL where id=$1`,[second]);
   setBinding('materializeJob',second);
   assert.deepEqual((await db.query(claim,params)).rows,[], 'offline materialize does not claim a normal SAP capture');
   await db.query(`update public.cost_tb_agent_jobs set summary=jsonb_build_object('form7000Retry','{}'::jsonb,
      'form7000Materialize',jsonb_build_object('previousFailureAt',now()-interval '3 hours')) where id=$1`,[second]);
   assert.deepEqual((await db.query(claim,params)).rows,[], 'materialize cannot claim after original failure expires');
   await db.query(`update public.cost_tb_agent_jobs set summary=jsonb_set(summary,'{form7000Materialize,previousFailureAt}',
      to_jsonb(now())) where id=$1`,[second]);
   setBinding('materializeJob','');
   assert.deepEqual((await db.query(claim,params)).rows,[], 'ordinary workers cannot claim the materialization');
   setBinding('materializeJob',first);
   assert.deepEqual((await db.query(claim,params)).rows,[], 'only the exact pinned materialization may be claimed');
   setBinding('materializeJob',second);
   assert.deepEqual((await db.query(claim,params)).rows.map(x=>x.id),[second]);

  }finally{await db.close();}
});
