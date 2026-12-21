import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

const d='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const target='00000000-0000-4000-8000-000000000030';
const baseline='00000000-0000-4000-8000-000000000010';
const newBoot='00000000-0000-4000-8000-000000000011';
const generation='00000000-0000-4000-8000-000000000020';
const hash='a'.repeat(64), challenge='b'.repeat(64);
test('pilot guard denies all four active workloads while armed and leaves unrelated agent unaffected',async ()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create schema desktop_ota;
  create table desktop_ota.target(id uuid primary key,device_id text,state text,lease_until timestamptz);
  create table desktop_ota.presence(device_id text,seq int,start_id uuid,package_sha text,checked_at timestamptz);
  create table public.desktop_agent_devices(id varchar(36) primary key,"revokedAt" timestamptz);
  create table public.hpp_sync_jobs("deviceId" text,status text);
  create table public.cost_tb_agent_jobs("deviceId" text,status text);
  create table public."SettlementActualJob"("deviceId" text,status text);
  create table public.desktop_agent_sap_login(device_id text,state text,expires_at timestamptz);`);
  for(const name of ['ota-pilot-foundation.sql','ota-paired-enrollment-migration.sql']){
   await db.transaction(async tx=>tx.exec(await readFile(new URL(name,import.meta.url),'utf8')));
  }
  const first=async (sql,params=[]) => (await db.query(sql,params)).rows[0].x;
  await db.query('insert into public.desktop_agent_devices(id) values ($1),($2)',[d,other]);
  await db.query('insert into desktop_ota.production_device_barrier(device_id) values ($1)',[d]);
  await db.query('insert into desktop_ota.presence values ($1,1,$2,$3,clock_timestamp())',[d,baseline,hash]);
  await db.query("insert into desktop_ota.target values ($1,$2,'CLAIMED',clock_timestamp()+interval '1 minute')",[target,d]);
  const arm=()=>first('select desktop_ota.arm_production_device($1,$2,$3,$4,$5) x',[d,generation,baseline,hash,target]);
  const issue=()=>first('select desktop_ota.issue_production_baseline_challenge($1,$2,$3,1,$4) x',[d,challenge,newBoot,hash]);
  const consume=(h)=>first('select desktop_ota.consume_production_baseline_challenge($1,$2,$3,1,$4) x',[d,h,newBoot,hash]);
  assert.equal(await issue(),true);
  assert.equal(await issue(),false,'live nonce is not displaced');
  assert.equal(await consume('c'.repeat(64)),null);
  assert.ok(await consume(challenge));
  assert.equal(await consume(challenge),null,'single use');

  await db.query('insert into public."SettlementActualJob" values ($1,$2)',[d,'POSTING']);
  assert.equal(await arm(),false,'posting must finish before activation');
  await db.query('update public."SettlementActualJob" set status=$1',['DONE']);
  assert.equal(await arm(),true);
  const inserts=[
   'insert into public.hpp_sync_jobs values ($1,$2)',
   'insert into public.cost_tb_agent_jobs values ($1,$2)',
   'insert into public."SettlementActualJob" values ($1,$2)',
   "insert into public.desktop_agent_sap_login values ($1,$2,clock_timestamp()+interval '1 minute')",
  ];
  for(const sql of inserts){
   await db.query(sql,[d,'QUEUED']);
   await assert.rejects(db.query(sql,[d,'RUNNING']),e=>e.code==='55000');
   await db.query(sql,[other,'RUNNING']);
  }
  await assert.rejects(db.query('update public.hpp_sync_jobs set status=$1 where "deviceId"=$2',['RUNNING',d]),e=>e.code==='55000');
  await db.query("update desktop_ota.production_device_barrier set phase='UNKNOWN' where device_id=$1",[d]);
  await assert.rejects(db.query(inserts[2],[d,'POSTING']),e=>e.code==='55000');
  await db.query('insert into public."SettlementActualJob" values ($1,$2)',[d,'UNVERIFIED']);
  assert.equal(await first("select has_function_privilege('anon','desktop_ota.arm_production_device(text,uuid,uuid,text,uuid)','execute') x"),false);
 }finally{await db.close();}
});


test('publisher tables cannot be managed from an app, anonymous login or storage service role',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon; create role authenticated; create role service_role; create schema desktop_ota;');
  await db.exec(await readFile(new URL('../../supabase/migrations/20261221093800_ota_publisher_catalog.sql',import.meta.url),'utf8'));
  const q=await db.query(`select role, has_table_privilege(role,'desktop_ota.publisher_candidate','INSERT') allowed
    from (values ('anon'),('authenticated'),('service_role')) r(role)`);
  assert.deepEqual(q.rows.map(x=>x.allowed),[false,false,false]);
  const tables=await db.query(`select relrowsecurity from pg_class where oid in
    ('desktop_ota.publisher_candidate'::regclass,'desktop_ota.publisher_candidate_ready'::regclass)`);
  assert.equal(tables.rows.length,2);
  assert.ok(tables.rows.every(x=>x.relrowsecurity));
 }finally{await db.close();}
});
