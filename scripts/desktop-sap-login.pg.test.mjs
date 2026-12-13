import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url);
process.env.TS_NODE_COMPILER_OPTIONS='{"module":"CommonJS","moduleResolution":"node"}';
require('ts-node/register/transpile-only');
const id='00000000-0000-4000-8000-000000000001';
const separate='00000000-0000-4000-8000-000000000002';
const template=fs.readFileSync('prisma/migrations/20261213053000_admin_desktop_agent_login/migration.sql','utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');

test('local Postgres verifies paired scope, one command, state, expiry and non-replay', async()=>{
 const pg=new PGlite();
 const mod=require('node:module'),load=mod._load;
 const env={VERCEL_ENV:'production',NEXT_PUBLIC_HPP_AGENT_ENABLED:'true',SIG_SAP_LOGIN_PRODUCTION:'true',SIG_SAP_LOGIN_OPERATOR_ID:'17',SIG_SAP_LOGIN_DEVICE_ID:id,
   DATABASE_URL:'postgresql://postgres:fixture@db.qkduwopjxagzcdvzsddf.supabase.co/postgres'};
 const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
 try{
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
  CREATE TABLE public.users(id integer primary key,role text,"isApproved" boolean);
  CREATE TABLE public.desktop_agent_devices(id varchar(36) primary key,"lastSeenAt" timestamptz,"runtimeState" text,"revokedAt" timestamp);
  CREATE TABLE public.hpp_sync_jobs("deviceId" text,status text,"leaseUntil" timestamptz);
  CREATE TABLE public.cost_tb_agent_jobs("deviceId" text,status text,"leaseUntil" timestamptz);
  CREATE TABLE public."SettlementActualJob"("deviceId" text,status text);
  INSERT INTO public.users VALUES (17,'ADMIN_SYSTEM',true);
  INSERT INTO public.desktop_agent_devices VALUES ('${id}',now(),'WAITING_LOGIN',null),('${separate}',now(),'WAITING_LOGIN',null);`);
  await pg.exec(template);
  await pg.query('UPDATE public.desktop_agent_devices SET "lastSeenAt"=$1::timestamptz',[new Date().toISOString()]);
  const toSql=(s)=>s.reduce((acc,t,i)=>acc+(i?'$'+i:'')+t,'');
  const prisma={
    $queryRaw:async (s,...p)=>(await pg.query(toSql(s),p)).rows,
    $executeRaw:async (s,...p)=>(await pg.query(toSql(s),p)).affectedRows,
    user:{findUnique:async()=>{const r=await pg.query('SELECT role,"isApproved" FROM public.users WHERE id=17');return r.rows[0]}},
    $transaction:async(fn)=>{ await pg.exec('BEGIN');try{const x=await fn(prisma);await pg.exec('COMMIT');return x;}catch(e){await pg.exec('ROLLBACK');throw e;}}
  };
  mod._load=function(name,...args){
   if(name==='@/lib/prisma')return {prisma};
   if(name==='@/lib/hpp/agent-server')return {AgentError:class extends Error{constructor(message,status){super(message);this.status=status;}},secret:()=>('a'.repeat(64)),sha:hash};
   return load.call(this,name.startsWith('@/')?resolve(process.cwd(),name.slice(2)):name,...args);
  };
  const policy=require('../lib/desktop-agent/sap-login-policy.ts');
  const q=require('../lib/desktop-agent/sap-login-server.ts');
  assert.equal(policy.remoteSapLoginConfig({...env,VERCEL_ENV:'preview'}),null);
  assert.equal(policy.remoteSapLoginConfig({...env,DATABASE_URL:env.DATABASE_URL.replace('qkduwopjxagzcdvzsddf','hrphqahroytajufkfkxg')}),null);
  await assert.rejects(q.queueSapLogin(id,18),{status:403});
  await assert.rejects(q.queueSapLogin(separate,17),{status:403});
  await assert.rejects(q.queueSapLogin(id,17),{status:409});
  await q.recordSapLoginHeartbeat(prisma,id,'WAITING_LOGIN',true);
  await pg.query('INSERT INTO public.cost_tb_agent_jobs VALUES ($1,\'RUNNING\',now()+interval \'60 seconds\')',[id]);
  await assert.rejects(q.queueSapLogin(id,17),{status:409});
  await pg.exec('DELETE FROM public.cost_tb_agent_jobs');
  const first=await q.queueSapLogin(id,17);
  assert.equal((await q.queueSapLogin(id,17)).jobId,first.jobId);
  const {job}=await q.claimSapLogin(id);
  assert.equal(job.id,first.jobId);
  assert.equal(await q.hasActiveSapLogin(prisma,id),true);
  await assert.rejects(q.finishSapLogin(id,job.id,'b'.repeat(64),'SAP_READY'),{status:409});
  assert.deepEqual(await q.finishSapLogin(id,job.id,job.claim,'SAP_READY'),{ok:true});
  await assert.rejects(q.finishSapLogin(id,job.id,job.claim,'SAP_READY'),{status:409});
  assert.equal(await q.hasActiveSapLogin(prisma,id),false);
  await assert.rejects(q.queueSapLogin(id,17),{status:409});
  await pg.exec("UPDATE public.desktop_agent_sap_login SET created_at=now()-interval '120 seconds'");
  await q.queueSapLogin(id,17);
  await pg.exec("UPDATE public.desktop_agent_sap_login SET expires_at=now()-interval '1 second' WHERE state='QUEUED'");
  assert.deepEqual(await q.claimSapLogin(id),{job:null});
  assert.equal((await q.readSapLoginPanel(17)).state,'EXPIRED');
  await pg.exec("UPDATE public.desktop_agent_devices SET \"runtimeState\"='READY'");
  assert.deepEqual(await q.queueSapLogin(id,17),{state:'READY'});
  const rls=await pg.query("SELECT relrowsecurity as enabled, has_table_privilege('anon',oid,'SELECT') AS anonymous FROM pg_class WHERE relname IN ('desktop_agent_sap_login','desktop_agent_sap_login_presence')");
  assert.equal(rls.rows.length,2);assert.ok(rls.rows.every(r=>r.enabled&&!r.anonymous));
 }finally{
  mod._load=load;
  for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;
  await pg.close();
 }
});
