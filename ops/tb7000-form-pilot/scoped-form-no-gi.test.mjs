import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';

const {PGlite}=await import(process.env.SIG_PGLITE_MODULE??'@electric-sql/pglite');
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const [base,upgrade,legacy,review]=await Promise.all([
 './scoped-form-checkpoint.sql','./scoped-form-no-gi-upgrade.sql','./form-checkpoint.sql','../../prisma/migrations/20261212145000_cost_tb_agent_review/migration.sql'
].map(read));
const ts=createRequire(import.meta.url)('typescript');
const cache=new Map();
async function load(name){
 if(cache.has(name))return cache.get(name);
 const code=await read('../../lib/cost-structure/agent/'+name+'.ts');
 const js=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const out={};cache.set(name,out);
 for(const hit of js.matchAll(/require\("\.\/([^"]+)"\)/g))await load(hit[1]);
 new Function('require','exports',js)(path=>path==='node:crypto'?{createHash}:cache.get(path.slice(2)),out);
 return out;
}
const verifier=await load('tb7000-scoped-no-production-gi');
const pilot=await load('tb7000-form-pilot');
const staging=await load('tb-staging-database');
const id='12345678-1234-1234-1234-123456789abc',device='00000000-1234-1234-1234-000000000001',actor=33;
const low='999-321-1234',medium='999-322-4321',plant='9001',lease='a'.repeat(64),source='b'.repeat(64);
const fixtures=(year,month)=>{
 const scope={companyCode:'7000',fiscalYear:year,fiscalPeriod:month},window=pilot.tb7000ScopedCaptureWindow(scope);
 const trust={scope,collectorSha256:'c'.repeat(64),material:medium,plant};
 const bound={jobId:id,scope,sourceSha256:source};
 const proof={...bound,protocol:1,kob1Sha256:source,m1Sha256:'d'.repeat(64),mb51Sha256:'e'.repeat(64),
   collectorSha256:trust.collectorSha256,material:medium,plant,...window,movementSelection:'ALL',selectionVerified:true,
   exportComplete:true,kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:1,mb51NativeRows:2,
   rows:[{rowSha256:'2'.repeat(64),material:medium,plant,postingDate:window.postingFrom,movementType:'101'},
         {rowSha256:'1'.repeat(64),material:medium,plant,postingDate:window.postingTo,movementType:'311'}]};
 const capability={tb7000ScopedFormCapable:true,tbFormResumeCapable:true,tb7000ScopedNoProductionGiCapable:true,
    dmoCollectorSha256:trust.collectorSha256,tbFormResumeSupportedPeriods:[scope]};
 const signed={...bound,protocol:1,masterRevision:5,inputsSha256:'f'.repeat(64),baselineAdjustmentSha256:'9'.repeat(64),
   giCorrection:{rule:'NO_GI_CORRECTION'},adjustments:[],prices:[{material:low}]};
 return {scope,window,trust,bound,proof,capability,signed};
};

test('typed trusted proof requires exact material/job/window and complete classified raw receipts',()=>{
 for(const [year,month] of [[2026,3],[2026,4],[2026,6],[2026,9],[2028,2],[2100,2]]){
   const {scope,trust,bound,proof,capability}=fixtures(year,month);
   assert.equal(verifier.supportsScopedNoProductionGi(capability,scope,trust),true);
   assert.equal(verifier.supportsScopedNoProductionGi({...capability,tb7000ScopedNoProductionGiCapable:false},scope,trust),false);
   assert.equal(verifier.supportsScopedNoProductionGi({...capability,tbFormResumeSupportedPeriods:[{...scope,fiscalPeriod:month===12?11:month+1}]},scope,trust),false);
   assert.equal(verifier.supportsScopedNoProductionGi(capability,scope,undefined),false);
   const accepted=verifier.validateScopedNoProductionGi(proof,bound,trust);
   assert.deepEqual(accepted.rows.map(x=>x.movementType),['311','101']);
   for(const change of [
    {rows:[{...proof.rows[0],movementType:'261'},proof.rows[1]]},
    {rows:[{...proof.rows[0],movementType:'262'},proof.rows[1]]},
    {rows:[{...proof.rows[0],postingDate:'2026-09-31'},proof.rows[1]]},
    {rows:[proof.rows[0],proof.rows[0]]},{rows:[],mb51NativeRows:0},{material:low},{plant:'9999'},
    {postingTo:proof.postingFrom},{jobId:device},{sourceSha256:'0'.repeat(64)},
    {m1ExplicitRows:0},{kob1DetailRows:1},{m1NonzeroRows:1},{selectionVerified:false},{exportComplete:false}
   ])assert.throws(()=>verifier.validateScopedNoProductionGi({...proof,...change},bound,trust));
   assert.throws(()=>verifier.validateScopedNoProductionGi(proof,bound,undefined));
 }
});
test('omission remains default off, dedicated Stage only, with approved Medium/profile and exact canary',()=>{
 const env={VERCEL_ENV:'preview',SUPABASE_URL:staging.TB_STAGING_ORIGIN,DATABASE_URL:`postgresql://postgres:fixture@db.${staging.TB_STAGING_PROJECT}.supabase.co/postgres`,
  COST_TB_MULTIPERIOD_ENABLED:'true',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_FORM_PILOT_ENABLED:'true',
  COST_TB7000_SCOPED_FORM_STAGING_ENABLED:'true',COST_TB_STAGING_PILOT_PERIOD:'2026-09',
  COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-staging',COST_TB_STAGING_DEVICE_ID:device,COST_TB_STAGING_ARCHIVE_ACCESS:lease,
  COST_TB_FORM_PILOT_MATERIALS:low+','+medium};
 const opt={COST_TB7000_SCOPED_NO_PRODUCTION_GI_ENABLED:'true',COST_TB7000_SCOPED_NO_PRODUCTION_GI_COLLECTOR_SHA256:'c'.repeat(64),
   COST_TB7000_SCOPED_NO_PRODUCTION_GI_MATERIAL:medium,COST_TB7000_SCOPED_NO_PRODUCTION_GI_PLANT:plant};
 assert.equal(pilot.tb7000FormPilot(env).scopedNoProductionGi,undefined);
 assert.equal(pilot.tb7000FormPilot({...env,...opt}).scopedNoProductionGi.material,medium);
 assert.equal(pilot.tb7000FormPilot({...env,...opt,COST_TB7000_SCOPED_NO_PRODUCTION_GI_MATERIAL:low}).scopedNoProductionGi,undefined);
 assert.equal(pilot.tb7000FormPilot({...env,...opt,VERCEL_ENV:'production'}),null);
 assert.equal(pilot.tb7000FormPilot({...env,...opt,COST_TB_STAGING_PILOT_PERIOD:'2026-01'}),null);
 const legacyConfig=pilot.tb7000FormPilot({...env,...opt,COST_TB7000_SCOPED_FORM_STAGING_ENABLED:'false',COST_TB_STAGING_PILOT_PERIOD:'2026-10'});
 assert.equal(legacyConfig.scopedNoProductionGi,undefined);
});
test('real PostgreSQL upgrade binds one-price approval to exact frozen paired capture without changing October or grants',async()=>{
 const db=new PGlite();
 try{
   await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE sigactiva_tb_preview;
     CREATE TABLE desktop_agent_devices(id varchar(36) PRIMARY KEY,"revokedAt" timestamptz);
     CREATE TABLE users(id integer PRIMARY KEY); CREATE TABLE cost_adjustments("periodId" int);
     CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public bool,file_size_limit int,allowed_mime_types text[]);
     INSERT INTO desktop_agent_devices VALUES('${device}',NULL); INSERT INTO users VALUES(${actor});`);
   await db.exec(review);await db.exec(legacy);
   await db.exec(`CREATE POLICY tb_oct_2026_job_enqueue ON cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK ("fiscalPeriod"=10);
    CREATE POLICY stage_fixture_read ON cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING ("deviceId"='${device}' AND "requestedById"=${actor});
    CREATE POLICY stage_fixture_update ON cost_tb_agent_jobs FOR UPDATE TO sigactiva_tb_preview USING ("deviceId"='${device}' AND "requestedById"=${actor});
    GRANT SELECT ON desktop_agent_devices,cost_tb_agent_jobs TO sigactiva_tb_preview;
    GRANT UPDATE(status,summary,"leaseHash","leaseUntil") ON cost_tb_agent_jobs TO sigactiva_tb_preview;`);
   await db.exec(base);
   const inspect=async()=>(await db.query(`SELECT proname,prosrc,prosecdef,proacl FROM pg_proc
    WHERE proname IN ('tb7000_hold_for_form','tb7000_resume_form','tb7000_scoped_hold_for_form') ORDER BY proname`)).rows;
   const frozen=await inspect();
   await db.exec(upgrade);
   assert.deepEqual(await inspect(),frozen);
   assert.deepEqual((await db.query(`SELECT NOT prosecdef AS invoker,has_function_privilege('sigactiva_tb_preview',oid,'execute') AS stage,
     has_function_privilege('authenticated',oid,'execute') AS browser FROM pg_proc WHERE proname='tb7000_scoped_resume_form'`)).rows,
     [{invoker:true,stage:true,browser:false}]);
   for(const [year,month,withProof] of [[2026,4,true],[2026,9,true],[2028,2,true],[2026,6,false]]){
    const {scope,window,trust,bound,proof,signed}=fixtures(year,month);
    await db.exec('RESET ROLE; DELETE FROM cost_tb_agent_jobs');
    await db.query(`INSERT INTO cost_tb_agent_jobs(id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod",
      status,"leaseHash","leaseUntil","compactPlan") VALUES($1,$2,$3,'7000',$4,$5,'RUNNING',$6,now()+interval '1 minute',$7::jsonb)`,
      [id,device,actor,year,month,lease,JSON.stringify({scope,needsForm:true,scopedForm:true,revision:5})]);
    await db.exec('SET ROLE sigactiva_tb_preview');
    assert.equal((await db.query('SELECT tb7000_scoped_hold_for_form($1,$2,$3,$4,$5,$6,$7,$8) ok',
     [id,device,lease,source,year,month,window.postingFrom,window.postingTo])).rows[0].ok,true);
    const resume=async(x,a=actor)=>(await db.query('SELECT tb7000_scoped_resume_form($1,$2,$3,$4,$5,$6,$7) ok',
      [id,device,a,source,year,month,JSON.stringify(x)])).rows[0].ok;
    const canonical=verifier.validateScopedNoProductionGi(proof,bound,trust);
    assert.equal(await resume({...signed,dmoNoProductionGi:canonical}),false,'browser/body cannot supply frozen proof');
    assert.equal(await resume(signed),false,'cannot omit Medium when capture does not');
    if(withProof){
      const write=await db.query(`UPDATE cost_tb_agent_jobs SET summary=jsonb_set(summary,'{formCapture,dmoNoProductionGi}',$1::jsonb)
        WHERE id=$2 AND "deviceId"=$3 AND status='WAITING_FORM' AND summary#>>'{formCapture,sourceSha256}'=$4`,
        [JSON.stringify(canonical),id,device,source]);
      assert.equal(write.affectedRows,1);
      assert.equal(await resume({...signed,dmoNoProductionGi:canonical},88),false);
      assert.equal(await resume({...signed,dmoNoProductionGi:{...canonical,mb51Sha256:'0'.repeat(64)}}),false);
      assert.equal(await resume({...signed,dmoNoProductionGi:canonical,giCorrection:{rule:'LOW_NET_OF_MEDIUM_GI'}}),false);
      assert.equal(await resume({...signed,dmoNoProductionGi:canonical,prices:[{material:medium}]}),false);
      assert.equal(await resume({...signed,dmoNoProductionGi:canonical}),true);
    }else assert.equal(await resume({...signed,prices:[{material:low},{material:medium}]}),true);
    assert.equal(await resume({...signed,dmoNoProductionGi:canonical}),false,'one resume only');
    assert.equal((await db.query('SELECT status FROM cost_tb_agent_jobs')).rows[0].status,'QUEUED');
   }
 }finally{await db.close();}
});
