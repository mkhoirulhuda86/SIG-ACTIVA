import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { actualSummary } from './actual-result.ts';

const scope={company:'2000',year:2026,period:12};
const id='00000000-0000-4000-8000-000000000001';
const env={VERCEL:'1',VERCEL_ENV:'production',SETTLEMENT_ACTUAL_ENABLED:'1',SETTLEMENT_ACTUAL_DEVICE_ID:id,SETTLEMENT_ACTUAL_COMPANIES:'2000',DATABASE_URL:'postgresql://postgres@db.qkduwopjxagzcdvzsddf.supabase.co:5432/postgres'};

test('Actual result does not claim posting evidence and rejects mode mix',()=>{
 assert.throws(()=>actualSummary(scope,{...scope,mode:'TEST_RUN',status:'ACTUAL_COMPLETED',orders:7},7));
 assert.throws(()=>actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_COMPLETED',orders:7},null));
 assert.equal(actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_UNVERIFIED',orders:7},7).executed,null);
 const out=actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_EXCEPTION',orders:7,exceptionOrders:['123','000000000123'],evidence:'local'},7);
 assert.deepEqual(out.exceptionOrders,['000000000123']);
 assert.equal(out.evidence,undefined);
});

test('Actual queue enforces Production database and authorizes exactly once; uncertainty blocks claims',async()=>{
 const db=new PGlite();
 class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
 await db.exec(`CREATE TABLE public.desktop_agent_devices (id text primary key,"revokedAt" timestamptz);
  CREATE TABLE public.hpp_sync_jobs ("deviceId" text,"createdAt" timestamptz,status text,"leaseUntil" timestamptz);
  INSERT INTO public.desktop_agent_devices VALUES ('${id}',NULL);`);
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211121500_add_settlement_schedule_control/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211122500_add_settlement_daily_intent/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211123500_add_settlement_actual_queue/migration.sql',import.meta.url),'utf8'));
 const wrap=pg=>{
   const sql=(strings)=>strings.reduce((a,x,i)=>a+(i?'$'+i:'')+x,'');
   return {$queryRaw:async(strings,...vars)=>(await pg.query(sql(strings),vars)).rows,
    $executeRaw:async(strings,...vars)=>(await pg.query(sql(strings),vars)).affectedRows,
    $transaction:fn=>pg.transaction(tx=>fn(wrap(tx)))};
 };
 globalThis.__actualFixture={prisma:wrap(db),AgentError,secret:()=>randomBytes(32).toString('hex'),sha:s=>createHash('sha256').update(s).digest('hex')};
 const fixture=name=>'data:text/javascript,'+encodeURIComponent('export const {'+name+'}=globalThis.__actualFixture;');
 const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/prisma')return {url:fixture('prisma'),shortCircuit:true};
  if(spec==='@/lib/hpp/agent-server')return {url:fixture('AgentError,secret,sha'),shortCircuit:true};
  if(spec==='./actual-result')return next('./actual-result.ts',ctx);
  return next(spec,ctx);
 }});
 try{
  const q=await import('./actual-queue.ts');
  assert.equal(q.actualConfig({...env,VERCEL_ENV:'preview'}),null);
  assert.equal(q.actualConfig({...env,DATABASE_URL:'postgresql://postgres@db.hrphqahroytajufkfkxg.supabase.co:5432/postgres'}),null);
  const cfg=q.actualConfig(env);assert.ok(cfg);
  await assert.rejects(q.enqueueActual(cfg,44,{...scope,company:'7000'}),{status:400});
  const job=await q.enqueueActual(cfg,44,scope);
  await assert.rejects(q.enqueueActual(cfg,44,scope),{status:409});
  assert.equal(await q.claimActual({...cfg,deviceId:'00000000-0000-4000-8000-000000000002'}),null);
  await db.query(`INSERT INTO public.hpp_sync_jobs VALUES ($1,now()-interval '1 minute','RUNNING',now()+interval '30 minutes')`,[id]);
  assert.equal(await q.claimActual(cfg),null);
  await db.exec(`UPDATE public.hpp_sync_jobs SET status='QUEUED',"leaseUntil"=NULL`);
  assert.equal(await q.claimActual(cfg),null);
  await db.exec(`UPDATE public.hpp_sync_jobs SET "createdAt"=now()+interval '1 minute'`);
  const got=await q.claimActual(cfg);assert.equal(got.id,job.id);assert.equal(got.parameters.mode,'ACTUAL_RUN');
  assert.equal((await q.actualDesktopState(wrap(db),cfg)).active,true);
  assert.ok((await q.actualDesktopHistory(wrap(db),cfg)).some(row=>row.status==='RUNNING'));
  await db.exec('DELETE FROM public.hpp_sync_jobs');

  assert.equal(await q.claimActual(cfg),null);
  const report={...got.parameters,status:'ACTUAL_COMPLETED',orders:7};
  await assert.rejects(q.finishActual(cfg,got.id,got.lease,report),{status:400});
  await assert.rejects(q.permitPosting(cfg,got.id,'0'.repeat(64),'a'.repeat(64),7),{status:409});
  assert.equal((await q.permitPosting(cfg,got.id,got.lease,'a'.repeat(64),7)).authorized,true);
  await assert.rejects(q.permitPosting(cfg,got.id,got.lease,'a'.repeat(64),7),{status:409});
  await assert.rejects(q.finishActual(cfg,got.id,got.lease,{...report,orders:6}),{status:400});
  const x=await q.finishActual(cfg,got.id,got.lease,{...report,status:'ACTUAL_UNVERIFIED'});
  assert.equal(x.status,'UNVERIFIED');
  await q.enqueueActual(cfg,44,{...scope,period:11});
  assert.equal(await q.claimActual(cfg),null);
  await db.exec(`UPDATE "SettlementActualJob" SET status='DONE'; DELETE FROM "SettlementActualJob";`);
  await db.exec(`INSERT INTO "SettlementDailyIntent" ("workDate","fiscalYear","fiscalPeriod","scheduleRevision","createdBy") SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date,2026,12,1,41`);
  const daily={...cfg,dailyEnabled:true};
  assert.equal((await q.heartbeatActual(daily)).hasQueued,false);
  assert.equal(await q.claimActual(daily),null);
  await db.exec(`UPDATE "SettlementScheduleControl" SET paused=false`);
  assert.equal((await q.heartbeatActual(daily)).hasQueued,true);
  const onSchedule=await q.claimActual(daily);
  assert.ok(onSchedule);
  await db.exec(`UPDATE "SettlementScheduleControl" SET paused=true`);
  assert.equal((await q.permitPosting(daily,onSchedule.id,onSchedule.lease,'b'.repeat(64),7)).authorized,true);
  assert.equal(await q.claimActual(daily),null);
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM "SettlementActualJob"'));
 }finally{hooks.deregister();delete globalThis.__actualFixture;await db.close();}
});
