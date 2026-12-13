import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';

const {PGlite}=await import(process.env.SIG_PGLITE_MODULE??'@electric-sql/pglite');
const sql=await readFile(new URL('./scoped-form-checkpoint.sql',import.meta.url),'utf8');
const old=await readFile(new URL('./form-checkpoint.sql',import.meta.url),'utf8');
const review=await readFile(new URL('../../prisma/migrations/20261212145000_cost_tb_agent_review/migration.sql',import.meta.url),'utf8');
const id='12345678-1234-1234-1234-123456789abc',device='00000000-1234-1234-1234-000000000001',owner=33;
const lease='a'.repeat(64), source='b'.repeat(64);
const stamp=(y,m,d)=>`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
const prepare=async()=>{
 const db=new PGlite();
 await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE sigactiva_tb_preview;
 CREATE TABLE desktop_agent_devices(id varchar(36) PRIMARY KEY,"revokedAt" timestamptz);
 CREATE TABLE users(id integer PRIMARY KEY);
 CREATE TABLE public.cost_adjustments("periodId" int NOT NULL);
 CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public bool,file_size_limit int,allowed_mime_types text[]);
 INSERT INTO desktop_agent_devices VALUES('${device}',NULL); INSERT INTO users VALUES(${owner});`);
 await db.exec(review);
 await db.exec(old);
 await db.exec(`CREATE POLICY tb_oct_2026_job_enqueue ON public.cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK ("fiscalPeriod"=10);
 GRANT SELECT ON desktop_agent_devices,cost_tb_agent_jobs TO sigactiva_tb_preview;
 GRANT UPDATE(status,summary,"leaseUntil","leaseHash") ON cost_tb_agent_jobs TO sigactiva_tb_preview;
 CREATE POLICY fixture_exact_role_read ON cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING (
   "deviceId"='${device}' AND "requestedById"=${owner});
 CREATE POLICY fixture_exact_role_update ON cost_tb_agent_jobs FOR UPDATE TO sigactiva_tb_preview USING (
   "deviceId"='${device}' AND "requestedById"=${owner}) WITH CHECK ("deviceId"='${device}' AND "requestedById"=${owner});`);
 return db;
};
const install=async db=>{
 const oldPrismaRoutine=await db.query(`SELECT oid,prosrc FROM pg_proc WHERE proname IN ('tb7000_hold_for_form','tb7000_resume_form') ORDER BY oid`);
 await db.exec(sql);
 assert.deepEqual((await db.query(`SELECT oid,prosrc FROM pg_proc WHERE proname IN ('tb7000_hold_for_form','tb7000_resume_form') ORDER BY oid`)).rows,oldPrismaRoutine.rows);
};
const job=async(db,y,m,scopedForm=true)=>{
 await db.exec('RESET ROLE; DELETE FROM cost_tb_agent_jobs');
 const scope={companyCode:'7000',fiscalYear:y,fiscalPeriod:m};
 await db.query(`INSERT INTO cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",status,"leaseUntil","leaseHash","compactPlan")
  VALUES($1,$2,$3,'7000',$4,$5,'RUNNING',now()+interval '1 minute',$6,$7::jsonb)`,
  [id,device,owner,y,m,lease,JSON.stringify({scope,needsForm:true,revision:5,...(scopedForm?{scopedForm}:{})})]);
 await db.exec('SET ROLE sigactiva_tb_preview');
 return {protocol:1,jobId:id,scope,sourceSha256:source,inputsSha256:'c'.repeat(64),baselineAdjustmentSha256:'d'.repeat(64),
  masterRevision:5,giCorrection:{rule:'NO_GI_CORRECTION'},adjustments:[],prices:[{material:'one'},{material:'two'}]};
};
const hold=async(db,y,m,end,from=stamp(y,m,1),currentLease=lease)=>
 (await db.query('SELECT public.tb7000_scoped_hold_for_form($1,$2,$3,$4,$5,$6,$7,$8) AS ok',
  [id,device,currentLease,source,y,m,from,stamp(y,m,end)])).rows[0].ok;
const resume=async(db,y,m,form,actor=owner)=>(await db.query('SELECT public.tb7000_scoped_resume_form($1,$2,$3,$4,$5,$6,$7) AS ok',
 [id,device,actor,source,y,m,JSON.stringify(form)])).rows[0].ok;

test('generic Stage checkpoint preserves legacy functions and derives each exact inclusive Gregorian month',async()=>{
 const db=await prepare();
 try{
  await install(db);
  for(const [y,m,end] of [[2026,1,31],[2026,3,31],[2026,4,30],[2026,6,30],[2026,9,30],[2026,10,31],[2028,2,29],[2100,2,28]]){
   const form=await job(db,y,m);
   assert.equal(await hold(db,y,m,end-1),false);
   assert.equal(await hold(db,y,m,end,stamp(y,m,2)),false);
   assert.equal(await hold(db,y,m,end,stamp(y,m,1),'f'.repeat(64)),false);
   assert.equal(await hold(db,y,m,end),true);
   assert.equal(await hold(db,y,m,end),false);
   const [waiting]=(await db.query('SELECT status,summary,"leaseHash" FROM cost_tb_agent_jobs')).rows;
   assert.equal(waiting.status,'WAITING_FORM');
   assert.equal(waiting.leaseHash,null);
   assert.equal(waiting.summary.formCapture.postingTo,stamp(y,m,end));
   assert.equal(await resume(db,y,m,form,88),false);
   assert.equal(await resume(db,y,m,{...form,masterRevision:6}),false);
   assert.equal(await resume(db,y,m,{...form,sourceSha256:'f'.repeat(64)}),false);
   assert.equal(await resume(db,y,m,{...form,scope:{...form.scope,fiscalPeriod:13}}),false);
   assert.equal(await resume(db,y,m,{...form,prices:[{material:'one'}]}),false);
   assert.equal(await resume(db,y,m,{...form,dmoNoProductionGi:{}}),false);
   assert.equal(await resume(db,y,m,form),true);
   assert.equal(await resume(db,y,m,form),false);
   const [done]=(await db.query('SELECT id,status,summary FROM cost_tb_agent_jobs')).rows;
   assert.equal(done.id,id);
   assert.equal(done.status,'QUEUED');
   assert.deepEqual(done.summary.formResume,form);
  }
  await job(db,2026,10,false);
  assert.equal(await hold(db,2026,10,31),false,'legacy unmarked job cannot enter the scoped procedure');
  await db.exec('RESET ROLE');
  assert.equal((await db.query('SELECT public.tb7000_hold_for_form($1,$2,$3,$4) AS ok',[id,device,lease,source])).rows[0].ok,true);
 }finally{await db.close();}
});

test('without Stage sentinel setup fails; scoped procedures are invoker-only and respect job RLS',async()=>{
 const db=await prepare();
 try{
  await db.exec('DROP POLICY tb_oct_2026_job_enqueue ON cost_tb_agent_jobs');
  await assert.rejects(db.exec(sql),/Expected isolated Stage/);
  await db.exec(`ROLLBACK; CREATE POLICY tb_oct_2026_job_enqueue ON cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK ("fiscalPeriod"=10);`);
  await install(db);
  const result=await db.query(`SELECT NOT prosecdef AS invoker,has_function_privilege('sigactiva_tb_preview',oid,'execute') AS preview,
    has_function_privilege('authenticated',oid,'execute') AS browser,has_function_privilege('anon',oid,'execute') AS anon
   FROM pg_proc WHERE proname IN ('tb7000_scoped_resume_form','tb7000_scoped_hold_for_form')`);
  assert.deepEqual(result.rows,[{invoker:true,preview:true,browser:false,anon:false},{invoker:true,preview:true,browser:false,anon:false}]);
  await job(db,2026,9);
  await db.exec('RESET ROLE; DROP POLICY fixture_exact_role_update ON cost_tb_agent_jobs; SET ROLE sigactiva_tb_preview');
  assert.equal(await hold(db,2026,9,30),false);
 }finally{await db.close();}
});

test('new canary routing is default off, preview-only, exact typed worker/date capability, independent of fiscal month',async()=>{
 const ts=createRequire(import.meta.url)('typescript');
 const prefix='../../lib/cost-structure/agent/';
 const cache=new Map();
 async function load(name){
  if(cache.has(name))return cache.get(name);
  const text=await readFile(new URL(prefix+name+'.ts',import.meta.url),'utf8');
  const built=ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const out={};
  cache.set(name,out);
  for(const hit of built.matchAll(/require\("\.\/([^"]+)"\)/g))await load(hit[1]);
  new Function('require','exports',built)(path=>cache.get(path.slice(2)),out);
  return out;
 }
 const m=await load('tb7000-form-pilot');
 const db=await load('tb-staging-database');
 const env={VERCEL_ENV:'preview',SUPABASE_URL:db.TB_STAGING_ORIGIN,DATABASE_URL:`postgresql://postgres:fixture@db.${db.TB_STAGING_PROJECT}.supabase.co/postgres`,
  COST_TB_MULTIPERIOD_ENABLED:'true',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_FORM_PILOT_ENABLED:'true',
  COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-staging',COST_TB_STAGING_DEVICE_ID:device,
  COST_TB_STAGING_ARCHIVE_ACCESS:lease,COST_TB_FORM_PILOT_MATERIALS:'999-111-1111,999-222-2222'};
 for(const [y,month,end] of [[2026,3,31],[2026,4,30],[2026,6,30],[2026,9,30],[2026,10,31],[2026,11,30],[2024,2,29],[2023,2,28]]){
  const key=stamp(y,month,1).slice(0,7);
  const period={...env,COST_TB_STAGING_PILOT_PERIOD:key,COST_TB_ADDITIONAL_PERIODS:'7000:'+key};
  const config=m.tb7000FormPilot({...period,COST_TB7000_SCOPED_FORM_STAGING_ENABLED:'true'});
  assert.equal(config.scopedForm,true);
  assert.equal(config.scope.fiscalPeriod,month);
  const onlyLegacy={tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[config.scope]};
  assert.equal(m.canResumeTb7000Form(onlyLegacy,config.scope,true),false);
  assert.equal(m.canResumeTb7000Form({...onlyLegacy,tb7000ScopedFormCapable:true},config.scope,true),true);
  assert.equal(m.matchesTb7000ScopedCaptureWindow({postingFrom:stamp(y,month,1),postingTo:stamp(y,month,end)},config.scope),true);
  assert.equal(m.matchesTb7000ScopedCaptureWindow({postingFrom:stamp(y,month,2),postingTo:stamp(y,month,end)},config.scope),false);
  if(month!==10)assert.equal(m.tb7000FormPilot(period),null);
  assert.equal(m.tb7000FormPilot({...period,VERCEL_ENV:'production',COST_TB7000_SCOPED_FORM_STAGING_ENABLED:'true'}),null);
 }
 assert.deepEqual(m.tb7000ScopedCaptureWindow({companyCode:'7000',fiscalYear:2026,fiscalPeriod:1}),
   {postingFrom:'2026-01-01',postingTo:'2026-01-31'});
 assert.equal(m.tb7000FormPilot({...env,COST_TB_STAGING_PILOT_PERIOD:'2026-01',COST_TB7000_SCOPED_FORM_STAGING_ENABLED:'true'}),null);
 const legacy=m.tb7000FormPilot(env);
 assert.equal(legacy.scopedForm,false);
 assert.equal(m.canResumeTb7000Form({tbFormResumeCapable:true},legacy.scope,false),true);
});
