import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { actualSummary } from './actual-result.ts';
import { scopeSettlementDevice } from './actual-device-policy.ts';

const scope={company:'2000',year:2026,period:12};
const id='00000000-0000-4000-8000-000000000001';
const secondary='00000000-0000-4000-8000-000000000002';
const env={VERCEL:'1',VERCEL_ENV:'production',SETTLEMENT_ACTUAL_ENABLED:'1',SETTLEMENT_ACTUAL_DEVICE_ID:id,SETTLEMENT_ACTUAL_COMPANIES:'2000',DATABASE_URL:'postgresql://postgres@db.qkduwopjxagzcdvzsddf.supabase.co:5432/postgres'};

test('Actual result does not claim posting evidence and rejects mode mix',()=>{
 assert.throws(()=>actualSummary(scope,{...scope,mode:'TEST_RUN',status:'ACTUAL_COMPLETED',orders:7},7));
 assert.throws(()=>actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_COMPLETED',orders:7},null));
 assert.equal(actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_UNVERIFIED',orders:7},7).executed,null);
 const out=actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_EXCEPTION',orders:7,exceptionOrders:['123','000000000123'],evidence:'local'},7);
 assert.equal(out.exceptionOrders,undefined);
 assert.equal(out.processedOrders,null,'candidate count is not posting success count');
 assert.equal(actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_COMPLETED',orders:7,processedOrders:3},7).processedOrders,3);
 assert.equal(actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'ACTUAL_COMPLETED',orders:7,processedOrders:8},7).processedOrders,null);
 assert.equal(actualSummary(scope,{...scope,mode:'ACTUAL_RUN',status:'NO_ORDERS',orders:0},null).processedOrders,0);
 assert.equal(out.evidence,undefined);
 assert.equal(out.fiEvidence,undefined);
});


test('Actual queue enforces Production database and authorizes exactly once; uncertainty blocks claims',async()=>{
 const db=new PGlite();
 class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE public.users (id integer PRIMARY KEY); INSERT INTO public.users VALUES (44),(45);');
 await db.exec(`CREATE TABLE public.desktop_agent_devices (id text primary key,"revokedAt" timestamptz);
  CREATE TABLE public.hpp_sync_jobs ("deviceId" text,"createdAt" timestamptz,status text,"leaseUntil" timestamptz);
  INSERT INTO public.desktop_agent_devices VALUES ('${id}',NULL);`);
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211121500_add_settlement_schedule_control/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211122500_add_settlement_daily_intent/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261211123500_add_settlement_actual_queue/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261214213000_settlement_sequential_runs/migration.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('../../prisma/migrations/20261216024000_settlement_history_preference/migration.sql',import.meta.url),'utf8'));
 const wrap=pg=>{
   const sql=(strings)=>strings.reduce((a,x,i)=>a+(i?'$'+i:'')+x,'');
   return {$queryRaw:async(strings,...vars)=>(await pg.query(sql(strings),vars)).rows,
    $executeRaw:async(strings,...vars)=>(await pg.query(sql(strings),vars)).affectedRows,
    $transaction:fn=>pg.transaction(tx=>fn(wrap(tx)))};
 };
 let tbActive=false;
 const dbFixture=wrap(db);
 dbFixture.desktopAgentDevice={findMany:async ({where})=>where.id.in.map(id=>({id,name:'Fixture desktop',revokedAt:null}))};
 globalThis.__actualFixture={hasActiveSapLogin:async()=>false,productionTbArchiveConfig:()=>({deviceId:id}),tbState:async()=>({active:tbActive}),prisma:dbFixture,AgentError,secret:()=>randomBytes(32).toString('hex'),sha:s=>createHash('sha256').update(s).digest('hex'),
  body:r=>r.json(),device:async r=>r.headers.get('x-fixture-device'),user:async r=>{
   const identity=r.headers.get('x-fixture-operator');
   if(identity!=='finance'&&identity!=='other')throw new AgentError('Denied',401);
   return {id:identity==='finance'?44:45};
  },reply:(data,status=200)=>Response.json(data,{status}),fail:e=>Response.json({error:e.message},{status:e.status??500})};
 const fixture=name=>'data:text/javascript,'+encodeURIComponent('export const {'+name+'}=globalThis.__actualFixture;');
 const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/prisma')return {url:fixture('prisma'),shortCircuit:true};
  if(spec==='@/lib/desktop-agent/sap-login-server')return {url:fixture('hasActiveSapLogin'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-production-release')return {url:fixture('productionTbArchiveConfig'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-queue')return {url:fixture('tbState'),shortCircuit:true};
  if(spec==='@/lib/hpp/agent-server')return {url:fixture('AgentError,secret,sha,body,device,user,reply,fail'),shortCircuit:true};
  if(spec==='@/lib/settlement/history-preference'||spec==='@/lib/settlement/actual-queue'||spec==='@/lib/settlement/actual-device-policy'){
   return {url:new URL(spec.replace('@/lib/settlement/','./')+'.ts',import.meta.url).href,shortCircuit:true};
  }
  if(spec==='./actual-result'||spec==='./actual-device-policy')return next(spec+'.ts',ctx);
  return next(spec,ctx);
 }});
 try{
  const q=await import('./actual-queue.ts');
  assert.equal(q.actualConfig({...env,VERCEL_ENV:'preview'}),null);
  assert.equal(q.actualConfig({...env,DATABASE_URL:'postgresql://postgres@db.hrphqahroytajufkfkxg.supabase.co:5432/postgres'}),null);
  const cfg=q.actualConfig(env);assert.ok(cfg);
  assert.equal(cfg.dailyEnabled,false,'no flag never enables scheduling');
  for(const flag of ['', '0', 'true', ' 1']){
    assert.equal(q.actualConfig({...env,SETTLEMENT_SCHEDULE_DISPATCH_ENABLED:flag})?.dailyEnabled,false);
  }
  const enabledEnv={...env,SETTLEMENT_SCHEDULE_DISPATCH_ENABLED:'1'};
  assert.equal(q.actualConfig(enabledEnv)?.dailyEnabled,true);
  for(const scope of [
    {VERCEL_ENV:'preview'},
    {SETTLEMENT_ACTUAL_ENABLED:'0'},
    {SETTLEMENT_ACTUAL_DEVICE_ID:'invalid-device'},
    {SETTLEMENT_ACTUAL_COMPANIES:'2000,9999'},
    {DATABASE_URL:'postgresql://postgres@db.hrphqahroytajufkfkxg.supabase.co:5432/postgres'},
  ]){
    assert.equal(q.actualConfig({...enabledEnv,...scope}),null,'dispatch flag does not override scope gates');
  }
  const manual7000=q.actualConfig({...enabledEnv,SETTLEMENT_ACTUAL_COMPANIES:'2000,7000'});
  assert.deepEqual(manual7000.companies,['2000','7000']);
  assert.deepEqual(manual7000.scheduleCompanies,['2000'],'manual permission must not expand cron');
  const bothSchedule=q.actualConfig({...enabledEnv,SETTLEMENT_ACTUAL_COMPANIES:'2000,7000',SETTLEMENT_SCHEDULE_COMPANIES:'2000,7000'});
  assert.deepEqual(bothSchedule.scheduleCompanies,['2000','7000']);
  const invalidSchedule=q.actualConfig({...enabledEnv,SETTLEMENT_SCHEDULE_COMPANIES:'2000,7000'});
  assert.equal(invalidSchedule.dailyEnabled,false,'cron company scopes may not exceed authorized actual company scope');
  const dispatchConfig=q.actualConfig({...enabledEnv,SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS:secondary});
  assert.equal(scopeSettlementDevice(dispatchConfig,id).dailyEnabled,true);
  assert.equal(scopeSettlementDevice(dispatchConfig,secondary).dailyEnabled,false);
  await assert.rejects(q.enqueueActual(cfg,44,{...scope,company:'7000'}),{status:400});
  const job=await q.enqueueActual(cfg,44,scope);
  await assert.rejects(q.enqueueActual(cfg,44,scope),{status:409});
  assert.equal(scopeSettlementDevice(cfg,secondary),null);
  assert.equal(await q.claimActual({...cfg,deviceId:secondary}),null);
  const expanded=q.actualConfig({...env,SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS:secondary});
  assert.ok(expanded);
  const alternate=scopeSettlementDevice({...expanded,dailyEnabled:true},secondary);
  assert.equal(alternate.dailyEnabled,false);
  await assert.rejects(q.enqueueActual(alternate,44,{...scope,period:11}),{status:409});
  await db.query('INSERT INTO public.desktop_agent_devices VALUES ($1,NULL)',[secondary]);
  await assert.rejects(q.enqueueActual(alternate,44,scope),{status:409});
  const secondJob=await q.enqueueActual(alternate,44,{...scope,period:11});
  const history=await q.readActual(expanded);
  assert.equal(history.find(row=>row.id===secondJob.id).deviceId,secondary);
  await db.query(`INSERT INTO public.hpp_sync_jobs VALUES ($1,now()-interval '1 minute','RUNNING',now()+interval '30 minutes')`,[id]);
  assert.equal(await q.claimActual(cfg),null);
  await db.exec(`UPDATE public.hpp_sync_jobs SET status='QUEUED',"leaseUntil"=NULL`);
  assert.equal(await q.claimActual(cfg),null);
  await db.exec(`UPDATE public.hpp_sync_jobs SET "createdAt"=now()+interval '1 minute'`);
  tbActive=true;
  assert.equal(await q.claimActual(cfg),null,'active TB on the same paired device blocks Settlement');
  tbActive=false;
  const got=await q.claimActual(cfg);assert.equal(got.id,job.id);assert.equal(got.parameters.mode,'ACTUAL_RUN');
  assert.equal((await q.actualDesktopState(wrap(db),cfg)).active,true);
  assert.ok((await q.actualDesktopHistory(wrap(db),cfg)).some(row=>row.status==='RUNNING'));
  assert.equal(await q.claimActual(alternate),null);
  assert.equal((await q.actualDesktopState(wrap(db),alternate)).oldest,null);
  await assert.rejects(q.permitPosting(alternate,got.id,got.lease,'a'.repeat(64),7),{status:409});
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
  assert.equal(await q.claimActual(cfg),null);
  assert.equal(await q.claimActual(alternate),null);
  await db.query('UPDATE public.desktop_agent_devices SET "revokedAt"=now() WHERE id=$1',[secondary]);
  await assert.rejects(q.enqueueActual(alternate,44,{...scope,period:10}),{status:409});
  await db.query('UPDATE public.desktop_agent_devices SET "revokedAt"=NULL WHERE id=$1',[secondary]);
  await db.query(`UPDATE public."SettlementActualJob" SET status='DONE' WHERE id=$1`,[got.id]);
  const claimedSecond=await q.claimActual(alternate);
  assert.equal(claimedSecond.id,secondJob.id);

  await assert.rejects(q.enqueueActual(cfg,44,{...scope,period:11}),{status:409},'blocks same scope even on a different device while running');
  await q.permitPosting(alternate,claimedSecond.id,claimedSecond.lease,'b'.repeat(64),7);
  assert.deepEqual(await q.finishActual(alternate,claimedSecond.id,claimedSecond.lease,{
    ...claimedSecond.parameters,status:'ACTUAL_COMPLETED',orders:7,processedOrders:5,
    exceptionOrders:['123'],fiEvidence:{rows:[{order:'123',documents:[{number:'0001000001'}]}]},
  }),{status:'DONE'});
  const persisted=await db.query('SELECT status,result,"leaseHash" FROM "SettlementActualJob" WHERE id=$1',[claimedSecond.id]);
  assert.equal(persisted.rows[0].status,'DONE');
  assert.equal(persisted.rows[0].leaseHash,null);
  assert.equal(persisted.rows[0].result.processedOrders,5);
  assert.equal(persisted.rows[0].result.exceptionOrders,undefined);
  assert.equal(persisted.rows[0].result.fiEvidence,undefined);
  await assert.rejects(q.permitPosting(alternate,claimedSecond.id,claimedSecond.lease,'b'.repeat(64),7),{status:409});
  const afternoon=await q.enqueueActual(alternate,44,{...scope,period:11});
  assert.notEqual(afternoon.id,claimedSecond.id,'fresh same-day request after completed morning run');
  assert.equal((await q.claimActual(alternate)).id,afternoon.id);
  await db.query('UPDATE "SettlementActualJob" SET status=\'DONE\' WHERE id=$1',[afternoon.id]);

  // Real route handlers with synthetic identities and database, no SAP or production I/O.
  const desktop=await import('../../app/api/settlement-actual/agent/route.ts');
  const operator=await import('../../app/api/settlement-actual/route.ts');
  const history=await import('../../app/api/settlement-actual/history/route.ts');
  const envOverrides={...env,SETTLEMENT_ACTUAL_COMPANIES:'2000,7000',SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS:secondary};
  const original=Object.fromEntries(Object.keys(envOverrides).map(k=>[k,process.env[k]]));
  Object.assign(process.env,envOverrides);
  try{
   const headers={'x-fixture-operator':'finance','content-type':'application/json'};
   const req=(data)=>new Request('http://localhost/api/settlement-actual',{method:'POST',headers,body:JSON.stringify(data)});
   const input={ack:'POST',company:'7000',year:2026,period:12,deviceId:id};
   // Two company codes can have open requests for the same fiscal period without concurrent SAP execution.
   assert.equal((await operator.POST(req({...input,company:'2000'}))).status,201);
   const active2000=await q.claimActual(manual7000);
   assert.equal(active2000.parameters.company,'2000');
   assert.equal((await operator.POST(req(input))).status,201);
   assert.equal(await q.claimActual(manual7000),null,'7000 is queued but cannot execute concurrently with 2000');
   assert.equal((await q.finishActual(manual7000,active2000.id,active2000.lease,{...active2000.parameters,status:'NO_ORDERS',orders:0})).status,'DONE');
   assert.equal((await operator.POST(req(input))).status,409);
   assert.equal((await operator.POST(req({action:'verifyFi',jobId:claimedSecond.id}))).status,400);
   const dreq=(body)=>new Request('http://localhost/api/settlement-actual/agent',{
    method:'POST',headers:{'x-fixture-device':id,'content-type':'application/json'},body:JSON.stringify({protocol:1,...body})});
   assert.deepEqual(await (await desktop.POST(dreq({action:'pollFiRecheck',state:'READY'}))).json(),{verifyFi:null});
   assert.equal((await desktop.POST(dreq({action:'fiEvidence'}))).status,410);
   const response=await operator.GET(new Request('http://localhost/api/settlement-actual',{headers}));
   assert.equal(response.status,200);
   const firstSnapshot=await response.json();
   assert.deepEqual(firstSnapshot.companies,['2000','7000']);
   assert.ok(firstSnapshot.jobs.some(j=>j.id===active2000.id),'closed entry remains before clear');
   const readHistory=async identity=>(await operator.GET(new Request('http://localhost/api/settlement-actual',{headers:{'x-fixture-operator':identity}}))).json();
   const changeHistory=(action,extras={})=>history.POST(new Request('http://localhost/api/settlement-actual/history',{method:'POST',headers,body:JSON.stringify({action,...extras})}));
   assert.equal((await changeHistory('CLEAR',{userId:45})).status,400);
   assert.equal((await changeHistory('CLEAR')).status,200);
   const anotherBrowser=await readHistory('finance');
   const otherAccount=await readHistory('other');
   assert.ok(anotherBrowser.history.hiddenBefore);
   assert.ok(otherAccount.jobs.some(j=>j.id===active2000.id),'other viewer keeps their own view');
   assert.ok(!anotherBrowser.jobs.some(j=>j.id===active2000.id),'second browser sees same saved cutoff');
   assert.ok(anotherBrowser.jobs.some(j=>j.company==='7000'&&j.status==='QUEUED'),'active 7000 stays visible');
   assert.equal((await db.query('SELECT status FROM "SettlementActualJob" WHERE id=$1',[active2000.id])).rows[0].status,'DONE','audit job stays unchanged');
   assert.deepEqual(await (await desktop.POST(dreq({action:'poll',state:'READY'}))).json(),{job:null},
    'legacy runner must not claim a 7000 job');
   assert.equal((await desktop.POST(dreq({action:'poll',state:'READY',actualCompanyCodes:['9999']}))).status,400);
   const {job:seven}=await (await desktop.POST(dreq({action:'poll',state:'READY',actualCompanyCodes:['2000','7000']}))).json();
   assert.equal(seven.parameters.company,'7000');
   assert.equal((await q.finishActual(manual7000,seven.id,seven.lease,{...seven.parameters,status:'NO_ORDERS',orders:0})).status,'DONE');
   assert.ok((await readHistory('finance')).jobs.some(j=>j.id===seven.id),'job ending after cutoff remains visible');
   await Promise.all([changeHistory('CLEAR'),changeHistory('RESTORE')]);
   const afterRestore=await readHistory('finance');
   assert.equal(afterRestore.history.hiddenBefore,null);
   assert.ok(afterRestore.jobs.some(j=>j.id===active2000.id),'restore exposes original rows again');
  }finally{
   for(const [k,v] of Object.entries(original)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }

  await db.exec(`INSERT INTO "SettlementDailyIntent" ("workDate","fiscalYear","fiscalPeriod","scheduleRevision","createdBy")
      SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date,2026,12,1,41`);
  const daily=manual7000;
  assert.equal((await q.heartbeatActual(daily)).hasQueued,false);
  assert.equal(await q.claimActual(daily),null);
  const manualBeforeDue=await q.enqueueActual(alternate,44,scope);
  await db.exec(`UPDATE "SettlementScheduleControl" SET paused=false`);
  assert.equal((await q.heartbeatActual(daily)).hasQueued,true);
  assert.equal(await q.claimActual(daily),null,'same-scope manual queue on another device must defer scheduled send');
  assert.equal((await db.query('SELECT status FROM "SettlementDailyIntent"')).rows[0].status,'QUEUED');
  const activeManual=await q.claimActual(alternate);
  assert.equal(activeManual.id,manualBeforeDue.id);
  await q.finishActual(alternate,activeManual.id,activeManual.lease,{...activeManual.parameters,status:'NO_ORDERS',orders:0});
  const onSchedule=await q.claimActual(daily);
  assert.ok(onSchedule);
  assert.equal(onSchedule.parameters.company,'2000');
  const leaseRow=(await db.query('SELECT extract(epoch from ("leaseUntil"-"updatedAt"))::int AS seconds FROM "SettlementActualJob" WHERE id=$1',[onSchedule.id])).rows[0];
  assert.equal(leaseRow.seconds,4500,'KOC4 has 60 minutes plus existing preparation/posting headroom');
  assert.equal((await q.readActual(daily)).find(j=>j.id===onSchedule.id).source,'SCHEDULE');
  assert.equal((await q.readActual(daily)).filter(j=>j.source==='SCHEDULE').length,1);
  await db.exec(`UPDATE "SettlementScheduleControl" SET paused=true`);
  assert.equal((await q.permitPosting(daily,onSchedule.id,onSchedule.lease,'c'.repeat(64),7)).authorized,true);
  assert.equal(await q.claimActual(daily),null);
  await q.finishActual(daily,onSchedule.id,onSchedule.lease,{...onSchedule.parameters,status:'ACTUAL_COMPLETED',orders:7,processedOrders:4});
  await db.exec(`UPDATE "SettlementScheduleControl" SET paused=false; UPDATE "SettlementDailyIntent" SET status='QUEUED'`);
  assert.equal(await q.claimActual(daily),null,'same daily intent cannot generate another scheduled posting');
  assert.equal((await q.readActual(daily)).filter(j=>j.source==='SCHEDULE').length,1);
  await db.exec('SET ROLE anon');
  await assert.rejects(db.query('SELECT * FROM "SettlementActualJob"'));
 }finally{hooks.deregister();delete globalThis.__actualFixture;await db.close();}
});
