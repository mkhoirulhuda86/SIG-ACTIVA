import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const {PGlite}=await import(process.env.SIG_PGLITE_MODULE??'@electric-sql/pglite');
const prepare=await readFile(new URL('./prepare-scoped-stage.sql',import.meta.url),'utf8');
const exportDefs=await readFile(new URL('./approved-scoped-definitions-readonly.sql',import.meta.url),'utf8');
const owner=77, device='00000000-1234-1234-1234-000000000001';
const defs=[['CC_ADUM',87,6],['CC_PASAR',18,4],['CC_PROD',128,478],['CC_WHRPG',34,3]].flatMap(([source,included,excluded],lane)=>
 Array.from({length:included+excluded},(_,i)=>({source,coa:String(62000000+lane*1000+i),
  action:i<included?'INCLUDE':'EXCLUDE',groupCode:i<included?(lane<2?source.slice(3):'HPP'):null,natureCode:i<included?'N01':null})));
const literal=s=>"'"+s.replaceAll("'","''")+"'";
const seed=async()=>{
 const db=new PGlite();
 await db.exec(`CREATE ROLE sigactiva_tb_preview; CREATE ROLE authenticated; CREATE ROLE anon;
 CREATE TYPE "CostMappingAction" AS ENUM('INCLUDE','EXCLUDE','RECLASS');
 CREATE TABLE desktop_agent_devices(id varchar(36) PRIMARY KEY,"revokedAt" timestamptz);
 CREATE TABLE users(id integer PRIMARY KEY, role text, "isApproved" boolean);
 CREATE TABLE cost_companies(id integer PRIMARY KEY, "companyCode" text, active bool);
 CREATE TABLE cost_coas(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,"coaCode" text UNIQUE,active bool);
 CREATE TABLE cost_groups(id integer PRIMARY KEY,"companyId" integer, code text, active bool);
 CREATE TABLE cost_natures(id integer PRIMARY KEY,"costGroupId" integer,code text,active bool);
 CREATE TABLE cost_periods(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,"companyId" integer,"fiscalYear" integer,"fiscalPeriod" integer,
   "periodStart" timestamp,"periodEnd" timestamp,status text,"updatedAt" timestamp, UNIQUE("companyId","fiscalYear","fiscalPeriod"));
 CREATE TABLE cost_coa_mappings(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,"companyId" integer,"sourceLogicalCode" text,
   "coaId" integer,"mappingAction" "CostMappingAction","costGroupId" integer,"natureId" integer,
   "validFrom" timestamp,"validTo" timestamp,note text,active bool,"createdById" integer,"updatedAt" timestamp);
 CREATE TABLE cost_adjustments("periodId" integer); CREATE TABLE cost_uploads("periodId" integer);
 CREATE TABLE cost_tb_agent_jobs(id uuid PRIMARY KEY,"companyCode" text,"fiscalYear" int,"fiscalPeriod" int,
  "deviceId" varchar(36),"requestedById" integer,"compactPlan" jsonb,status text DEFAULT 'QUEUED',summary jsonb,
  "leaseHash" text,"leaseUntil" timestamptz,"completedAt" timestamptz,"resultHash" text,"objectKey" text,"compactPacket" text);
 ALTER TABLE desktop_agent_devices ENABLE ROW LEVEL SECURITY; ALTER TABLE cost_tb_agent_jobs ENABLE ROW LEVEL SECURITY;
 ALTER TABLE cost_periods ENABLE ROW LEVEL SECURITY; ALTER TABLE cost_coa_mappings ENABLE ROW LEVEL SECURITY;
 ALTER TABLE cost_adjustments ENABLE ROW LEVEL SECURITY; ALTER TABLE cost_uploads ENABLE ROW LEVEL SECURITY;
 CREATE POLICY tb_compact_staging_device ON desktop_agent_devices FOR SELECT TO sigactiva_tb_preview USING ("revokedAt" IS NULL);
 CREATE POLICY tb_oct_2026_job_enqueue ON cost_tb_agent_jobs FOR INSERT TO sigactiva_tb_preview WITH CHECK ("fiscalPeriod"=10);
 CREATE POLICY old_oct_job_read ON cost_tb_agent_jobs FOR SELECT TO sigactiva_tb_preview USING ("fiscalPeriod"=10);
 CREATE POLICY old_oct_period_read ON cost_periods FOR SELECT TO sigactiva_tb_preview USING ("fiscalPeriod"=10);
 GRANT SELECT ON users,desktop_agent_devices,cost_periods,cost_coa_mappings,cost_adjustments,cost_uploads,cost_tb_agent_jobs TO sigactiva_tb_preview;
 GRANT INSERT ON cost_tb_agent_jobs TO sigactiva_tb_preview;
 GRANT UPDATE(status,summary,"leaseHash","leaseUntil") ON cost_tb_agent_jobs TO sigactiva_tb_preview;
 INSERT INTO users VALUES(77,'STAFF_ACCOUNTING',TRUE),(78,'STAFF_ACCOUNTING',TRUE);
 INSERT INTO desktop_agent_devices VALUES('${device}',NULL),('00000000-1234-1234-1234-000000000002',NULL);
 INSERT INTO cost_companies VALUES(5,'2000',TRUE),(6,'7000',TRUE);
 INSERT INTO cost_groups VALUES(17,6,'ADUM',TRUE),(19,6,'PASAR',TRUE),(20,6,'HPP',TRUE);
 INSERT INTO cost_natures VALUES(21,17,'N01',TRUE),(22,19,'N01',TRUE),(23,20,'N01',TRUE);
 INSERT INTO cost_periods("companyId","fiscalYear","fiscalPeriod",status) VALUES(5,2026,10,'NOT_STARTED'),(6,2026,10,'NOT_STARTED');
 INSERT INTO cost_tb_agent_jobs(id,"companyCode","fiscalYear","fiscalPeriod","deviceId","requestedById") VALUES ('10000000-1234-1234-1234-000000000002','7000',2026,10,'${device}',78);
 INSERT INTO cost_coas("coaCode",active)
 SELECT e->>'coa',TRUE FROM jsonb_array_elements(${literal(JSON.stringify(defs))}::jsonb) e;`);
 return db;
};
const hash=async(db,definitions,y=2026,m=9)=> (await db.query(`SELECT encode(sha256(convert_to(jsonb_build_object(
 'companyCode','7000','fiscalYear',$2::int,'fiscalPeriod',$3::int,'definitions',jsonb_agg(e ORDER BY e->>'source' COLLATE "C",e->>'coa' COLLATE "C"))::text,'UTF8')),'hex') h
 FROM jsonb_array_elements($1::jsonb) e`,[JSON.stringify(definitions),y,m])).rows[0].h;
const payload=async(db,definitions=defs,y=2026,m=9)=>({target:'stage-tb7000-scoped-v1',fiscalYear:y,fiscalPeriod:m,ownerId:owner,deviceId:device,
 expiresAt:new Date(Date.now()+60*60_000).toISOString(),approvedCount:definitions.length,approvedSha256:await hash(db,definitions,y,m),definitions});
const apply=(db,p,commit=true)=>{
 const {approvedSha256,...manifest}=p;
 return db.exec(prepare.replace(":'stage_payload'",()=>literal(JSON.stringify(manifest)))
 .replace(":'approved_sha256'",()=>literal(approvedSha256))
 .split(String.fromCharCode(92)+'if :{?apply_stage}')[0]+(commit?'COMMIT;':'ROLLBACK;'));
};
const originalPlan=id=>JSON.stringify({scope:{companyCode:'7000',fiscalYear:2026,fiscalPeriod:9},needsForm:true,scopedForm:true,revision:id});
const put=async(db,period,requestedBy=owner,company='7000',month=9,plan=originalPlan(period),paired=device)=>
 db.query(`INSERT INTO cost_tb_agent_jobs(id,"companyCode","fiscalYear","fiscalPeriod","deviceId","requestedById","compactPlan")
 VALUES($1,$2,2026,$3,$4,$5,$6::jsonb)`,['10000000-1234-1234-1234-000000000001',company,month,paired,requestedBy,plan]);

test('approved September metadata translates to Stage IDs and enables only the exact actor/device/period job',async()=>{
 const db=await seed();
 try {
  const p=await payload(db);
  await apply(db,p);
  const imported=(await db.query(exportDefs.replace(":'fiscal_year'", "'2026'").replace(":'fiscal_period'", "'9'"))).rows[0];
  assert.equal(Number(imported.opening_rows),758);
  assert.equal(Number(imported.logical_keys),758);
  assert.equal(imported.approved_sha256,p.approvedSha256);
  const {id:period}=(await db.query('SELECT id FROM cost_periods WHERE "fiscalPeriod"=9')).rows[0];
  assert.equal((await db.query('SELECT count(*) n FROM cost_coa_mappings WHERE "validTo"<>DATE \'2026-09-30\'')).rows[0].n,0);
  await db.exec('SET ROLE sigactiva_tb_preview');
  assert.equal((await db.query('SELECT count(*) n FROM cost_coa_mappings')).rows[0].n,758);
  await assert.rejects(put(db,period,78),/row-level security/);
  await assert.rejects(put(db,period,owner,'2000'),/row-level security/);
  await assert.rejects(put(db,period+1),/row-level security/);
  await assert.rejects(put(db,period,owner,'7000',9,'{}'),/row-level security/);
  await assert.rejects(put(db,period,owner,'7000',9,originalPlan(period),'00000000-1234-1234-1234-000000000002'),/row-level security/);
  await assert.rejects(put(db,period,owner,'7000',9,JSON.stringify({...JSON.parse(originalPlan(period)),scopedForm:false})),/row-level security/);
  await put(db,period);
  assert.equal((await db.query('SELECT count(*) n FROM cost_tb_agent_jobs WHERE "fiscalPeriod"=10')).rows[0].n,1);
  assert.equal((await db.query(`UPDATE cost_tb_agent_jobs SET status='RUNNING' WHERE "fiscalPeriod"=9 RETURNING status`)).rows[0].status,'RUNNING');
  await assert.rejects(db.exec(`UPDATE cost_tb_agent_jobs SET status='PUBLISHED' WHERE "fiscalPeriod"=9`),/row-level security/);
  await assert.rejects(db.exec('UPDATE cost_periods SET status=\'FINALIZED\''),/permission denied/);
  await assert.rejects(db.exec('INSERT INTO cost_adjustments("periodId") VALUES (1)'),/permission denied/);
  await db.exec('RESET ROLE; SET ROLE authenticated');
  await assert.rejects(db.exec('SELECT * FROM cost_tb_agent_jobs'),/permission denied/);
 }finally{await db.close();}
});

test('invalid digest, duplicate key, role/policy drift and missing CoA prevent all writes',async()=>{
 const db=await seed();
 try{
  const p=await payload(db);
  const refuse=async input=>{await assert.rejects(apply(db,input));await db.exec('ROLLBACK');
   assert.equal((await db.query('SELECT count(*) n FROM cost_periods WHERE "fiscalPeriod"=9')).rows[0].n,0);
   assert.equal((await db.query('SELECT count(*) n FROM cost_coa_mappings')).rows[0].n,0);};
  await refuse({...p,approvedSha256:'0'.repeat(64)});
  await refuse(await payload(db,[defs[1],...defs.slice(1)]));
  await refuse({...p,ownerId:12345});
  await refuse({...p,fiscalYear:2025});
  await refuse({...p,expiresAt:new Date(Date.now()-1000).toISOString()});
  await db.query('UPDATE cost_coas SET active=false WHERE "coaCode"=$1',[defs[0].coa]);
  await refuse(p);
  await db.exec('DROP POLICY tb_oct_2026_job_enqueue ON cost_tb_agent_jobs');
  await refuse(p);
 }finally{await db.close();}
});

test('existing September overlap prevents the snapshot from being stacked or overwritten',async()=>{
 const db=await seed();
 try{
  const p=await payload(db);
  await apply(db,p);
  await assert.rejects(apply(db,p),/already exist/);
  await db.exec('ROLLBACK');
  assert.equal((await db.query('SELECT count(*) n FROM cost_coa_mappings')).rows[0].n,758);
  assert.equal((await db.query('SELECT count(*) n FROM cost_periods WHERE "fiscalPeriod"=9')).rows[0].n,1);
 }finally{await db.close();}
});

test('default transactional rehearsal rolls back period, snapshot and policies',async()=>{
 const db=await seed();
 try{
  await apply(db,await payload(db),false);
  assert.equal((await db.query('SELECT count(*) n FROM cost_coa_mappings')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*) n FROM cost_periods WHERE "fiscalPeriod"=9')).rows[0].n,0);
  assert.equal((await db.query("SELECT count(*) n FROM pg_policies WHERE policyname LIKE 'tb7000_sc_%'")).rows[0].n,0);
 }finally{await db.close();}
});


test('same program derives March/April/June and leap-February bounds; existing October is not modified',async()=>{
 const db=await seed();
 try{
  for(const [y,m,day] of [[2024,2,29],[2026,3,31],[2026,4,30],[2026,6,30]]){
   await apply(db,await payload(db,defs,y,m));
   const [row]=(await db.query(`SELECT "periodStart"::date::text first_day,"periodEnd"::date::text last_day
     FROM cost_periods WHERE "companyId"=6 AND "fiscalYear"=$1 AND "fiscalPeriod"=$2`,[y,m])).rows;
   const ym=y+'-'+String(m).padStart(2,'0');
   assert.deepEqual(row,{first_day:ym+'-01',last_day:ym+'-'+day});
  }
  const [old]=(await db.query(`SELECT count(*) n FROM cost_periods WHERE "fiscalPeriod"=10`)).rows;
  assert.equal(old.n,2);
 }finally{await db.close();}
});
