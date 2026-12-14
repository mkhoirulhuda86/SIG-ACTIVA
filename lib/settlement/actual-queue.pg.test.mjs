import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
 assert.deepEqual(out.exceptionOrders,['000000000123']);
 assert.equal(out.evidence,undefined);
});

const evidenceFixture={rows:[
 {order:'123',status:'FI_LINKED',documents:[{company:'2000',fiscalYear:2026,number:'0001000017'}]},
 {order:'456',status:'CO_ONLY',documents:[]},
 {order:'789',status:'UNVERIFIED',documents:[]},
]};

test('FI evidence preserves leading zeros, scopes the document, and cannot alter posting outcome',()=>{
 const completed={...scope,mode:'ACTUAL_RUN',status:'ACTUAL_COMPLETED',orders:7};
 const verified=actualSummary(scope,{...completed,fiEvidence:evidenceFixture},7);
 assert.equal(verified.fiEvidence.rows[0].order,'000000000123');
 assert.equal(verified.fiEvidence.rows[0].documents[0].number,'0001000017');
 assert.equal(verified.fiEvidence.rows[1].status,'CO_ONLY');
 assert.equal(verified.fiEvidence.rows[2].status,'UNVERIFIED');
 assert.equal(actualSummary(scope,completed,7).fiEvidence,undefined);
 const listed={number:'0001000082',source:'ACCOUNTING_DOCUMENTS',company:null,fiscalYear:null};
 const fastPath={rows:[{order:'123',status:'FI_LINKED',documents:[listed]}]};
 assert.deepEqual(actualSummary(scope,{...completed,fiEvidence:fastPath},7).fiEvidence.rows[0].documents,[listed]);
 for(const invalid of [
  {rows:[...evidenceFixture.rows,{...evidenceFixture.rows[0],order:'000000000123'}]},
  {rows:[{...evidenceFixture.rows[0],documents:[{company:'7000',fiscalYear:2026,number:'0001000017'}]}]},
  {rows:[{...evidenceFixture.rows[0],documents:[{company:'2000',fiscalYear:2025,number:'0001000017'}]}]},
  {rows:[{...evidenceFixture.rows[0],documents:[{company:'2000',fiscalYear:2026,number:1000017}]}]},
  {rows:[{order:'123',status:'FI_LINKED',documents:[]}]},
  {rows:[{order:'123',status:'FI_LINKED',documents:[{...listed,company:'2000',fiscalYear:2026}]}]},
  {rows:Array.from({length:8},(_,i)=>({order:String(i+1),status:'CO_ONLY',documents:[]}))},
 ]){
  const out=actualSummary(scope,{...completed,fiEvidence:invalid},7);
  assert.equal(out.fiEvidence,undefined);
  assert.equal(out.status,'ACTUAL_COMPLETED');
 }
 assert.equal(actualSummary(scope,{...completed,status:'ACTUAL_UNVERIFIED',fiEvidence:evidenceFixture},7).fiEvidence,undefined);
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
 let tbActive=false;
 const dbFixture=wrap(db);
 dbFixture.desktopAgentDevice={findMany:async ({where})=>where.id.in.map(id=>({id,name:'Fixture desktop',revokedAt:null}))};
 globalThis.__actualFixture={hasActiveSapLogin:async()=>false,productionTbArchiveConfig:()=>({deviceId:id}),tbState:async()=>({active:tbActive}),prisma:dbFixture,AgentError,secret:()=>randomBytes(32).toString('hex'),sha:s=>createHash('sha256').update(s).digest('hex'),
  body:r=>r.json(),device:async r=>r.headers.get('x-fixture-device'),user:async r=>{
   if(r.headers.get('x-fixture-operator')!=='finance')throw new AgentError('Denied',401);
   return {id:44};
  },reply:(data,status=200)=>Response.json(data,{status}),fail:e=>Response.json({error:e.message},{status:e.status??500})};
 const fixture=name=>'data:text/javascript,'+encodeURIComponent('export const {'+name+'}=globalThis.__actualFixture;');
 const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/prisma')return {url:fixture('prisma'),shortCircuit:true};
  if(spec==='@/lib/desktop-agent/sap-login-server')return {url:fixture('hasActiveSapLogin'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-production-release')return {url:fixture('productionTbArchiveConfig'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-queue')return {url:fixture('tbState'),shortCircuit:true};
  if(spec==='@/lib/hpp/agent-server')return {url:fixture('AgentError,secret,sha,body,device,user,reply,fail'),shortCircuit:true};
  if(spec==='@/lib/settlement/actual-queue'||spec==='@/lib/settlement/actual-device-policy'){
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
    {SETTLEMENT_ACTUAL_COMPANIES:'2000,7000'},
    {DATABASE_URL:'postgresql://postgres@db.hrphqahroytajufkfkxg.supabase.co:5432/postgres'},
  ]){
    assert.equal(q.actualConfig({...enabledEnv,...scope}),null,'dispatch flag does not override scope gates');
  }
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
  const admitted=['000000000123','789','998','456','1234','999','1001'];
  const p=claimedSecond.parameters;
  const manifest=createHash('sha256').update(JSON.stringify({orders:[123,456,789,998,999,1001,1234],scope:{company:p.company,mode:p.mode,period:p.period,year:p.year}})).digest('hex');
  await q.permitPosting(alternate,claimedSecond.id,claimedSecond.lease,manifest,7);
  const saved=await q.finishActual(alternate,claimedSecond.id,claimedSecond.lease,{...claimedSecond.parameters,status:'ACTUAL_COMPLETED',orders:7},true);
  assert.equal(saved.status,'DONE');
  assert.match(saved.fiReceipt,/^[a-f0-9]{64}$/);
  const before=await db.query('SELECT status,result,"leaseHash" FROM "SettlementActualJob" WHERE id=$1',[claimedSecond.id]);
  assert.equal(before.rows[0].status,'DONE','posting result persists before the supplemental read');
  assert.equal(before.rows[0].leaseHash,null);
  assert.equal(before.rows[0].result.fiEvidence,undefined);
  const visible=await q.readActual(expanded);
  assert.equal(visible.find(x=>x.id===claimedSecond.id).result.fiReceiptHash,undefined);
  await assert.rejects(q.recordActualFiEvidence(cfg,claimedSecond.id,saved.fiReceipt,manifest,admitted,evidenceFixture),{status:409});
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,'b'.repeat(64),admitted,evidenceFixture),{status:409});
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,manifest,admitted,{rows:[{order:'0'}]}),{status:400});
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,manifest,[...admitted.slice(0,6),'9955'],evidenceFixture),{status:400});
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,manifest,admitted,{rows:[{order:'9955',status:'CO_ONLY',documents:[]}]}),{status:400});
  await db.query('UPDATE public."SettlementActualJob" SET "updatedAt"=now()-interval \'11 minutes\' WHERE id=$1',[claimedSecond.id]);
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,manifest,admitted,evidenceFixture),{status:409});
  await db.query('UPDATE public."SettlementActualJob" SET "updatedAt"=now() WHERE id=$1',[claimedSecond.id]);
  // Route replay uses the real handlers and DB functions, with fixture identity and no SAP.
  const desktop=await import('../../app/api/settlement-actual/agent/route.ts');
  const operator=await import('../../app/api/settlement-actual/route.ts');
  const envOverrides={...env,SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS:secondary};
  const original=Object.fromEntries(Object.keys(envOverrides).map(k=>[k,process.env[k]]));
  Object.assign(process.env,envOverrides);
  try{
   const fiResponse=await desktop.POST(new Request('http://localhost/api/settlement-actual/agent',{
    method:'POST',headers:{'x-fixture-device':secondary,'content-type':'application/json'},
    body:JSON.stringify({protocol:1,action:'fiEvidence',jobId:claimedSecond.id,
      fiReceipt:saved.fiReceipt,manifest,orderIds:admitted,fiEvidence:evidenceFixture}),
   }));
   assert.equal(fiResponse.status,200);
   assert.equal((await fiResponse.json()).status,'RECORDED');
   const readResponse=await operator.GET(new Request('http://localhost/api/settlement-actual',{
    headers:{'x-fixture-operator':'finance'},
   }));
   assert.equal(readResponse.status,200);
   const {jobs}=await readResponse.json();
   const shown=jobs.find(j=>j.id===claimedSecond.id);
   assert.deepEqual([shown.result.orders,shown.result.fiEvidence.rows[0].documents[0].number],[7,'0001000017']);
   assert.equal(shown.result.fiEvidence.rows.length,7);
   assert.ok(shown.result.fiEvidence.rows.some(r=>r.order==='000000000998'&&r.status==='UNVERIFIED'));
   const manual=(jobId,operatorName='finance')=>operator.POST(new Request('http://localhost/api/settlement-actual',{
     method:'POST',headers:{'x-fixture-operator':operatorName,'content-type':'application/json'},
     body:JSON.stringify({action:'verifyFi',jobId}),
   }));
   assert.equal((await manual(claimedSecond.id,'denied')).status,401);
   assert.equal((await manual('bad-id')).status,400);
   assert.equal((await manual(got.id)).status,409,'unreconciled posting cannot enter FI retry');
   await db.query(`UPDATE "SettlementActualJob" SET result=result-'fiRetryAttempts'-'fiRetryPending' WHERE id=$1`,[claimedSecond.id]);
   assert.equal((await manual(claimedSecond.id)).status,202);
   assert.equal((await manual(claimedSecond.id)).status,202,'duplicate click does not create an additional job');
   const marker=(await db.query('SELECT status,result,"leaseHash" FROM "SettlementActualJob" WHERE id=$1',[claimedSecond.id])).rows[0];
   assert.equal(marker.status,'DONE');assert.equal(marker.leaseHash,null);
   assert.equal(marker.result.fiRetryAttempts,0);assert.equal(marker.result.fiRetryPending,true);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM "SettlementActualJob"')).rows[0].n,2);
   assert.equal(shown.result.fiReceiptHash,undefined);
   assert.equal((await operator.GET(new Request('http://localhost/api/settlement-actual'))).status,401);
  }finally{
   for(const [k,v] of Object.entries(original)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
  const persisted=await db.query('SELECT status,result FROM "SettlementActualJob" WHERE id=$1',[claimedSecond.id]);
  assert.equal(persisted.rows[0].result.fiEvidence.rows[0].documents[0].number,'0001000017');
  assert.equal(persisted.rows[0].status,'DONE');
  assert.equal(persisted.rows[0].result.fiReceiptHash,undefined);
  await assert.rejects(q.recordActualFiEvidence(alternate,claimedSecond.id,saved.fiReceipt,manifest,admitted,evidenceFixture),{status:409});
  await assert.rejects(q.permitPosting(alternate,claimedSecond.id,claimedSecond.lease,'a'.repeat(64),7),{status:409});
  assert.equal(await q.claimFiRecheck(alternate),null,'defer repeated SAP work');
  await db.query('UPDATE public."SettlementActualJob" SET "updatedAt"=now()-interval \'11 minutes\' WHERE id=$1',[claimedSecond.id]);
  assert.equal(await q.claimFiRecheck(cfg),null,'recheck stays on the original device');
  const retry=await q.claimFiRecheck(alternate);
  assert.equal(retry.id,claimedSecond.id);
  assert.equal(retry.manifest,manifest);
  assert.equal(retry.lease,undefined);
  assert.equal(await q.claimFiRecheck(alternate),null,'one claim per delay window');
  const supplemental={rows:[
    {order:'123',status:'UNVERIFIED',documents:[]},
    {order:'789',status:'FI_LINKED',documents:[{number:'0001000189',company:'2000',fiscalYear:2026}]},
    ...['998','1234','999','1001'].map(order=>({order,status:'CO_ONLY',documents:[]})),
  ]};
  assert.equal((await q.recordActualFiEvidence(alternate,retry.id,retry.fiReceipt,retry.manifest,admitted,supplemental)).status,'RECORDED');
  const verified=(await db.query('SELECT status,result,"leaseHash" FROM public."SettlementActualJob" WHERE id=$1',[retry.id])).rows[0];
  assert.equal(verified.status,'DONE');
  assert.equal(verified.leaseHash,null);
  assert.equal(verified.result.fiRetryPending,false);
  assert.equal(verified.result.fiEvidence.rows.length,7);
  assert.equal(verified.result.fiEvidence.rows.find(r=>r.order.endsWith('123')).documents[0].number,'0001000017');
  assert.equal(verified.result.fiEvidence.rows.find(r=>r.order.endsWith('789')).documents[0].number,'0001000189');
  await db.query('UPDATE public."SettlementActualJob" SET "updatedAt"=now()-interval \'11 minutes\' WHERE id=$1',[retry.id]);
  assert.equal(await q.claimFiRecheck(alternate),null,'no further requests after completion');
  await assert.rejects(q.requestFiRecheck(expanded,retry.id),{status:409});
  // The exact, complete report becomes visible in the same transaction as KO8G completion.
  const atomic=await q.enqueueActual(cfg,44,{...scope,period:9});
  const atomicClaim=await q.claimActual(cfg);
  assert.equal(atomicClaim.id,atomic.id);
  const aScope=atomicClaim.parameters;
  const aManifest=createHash('sha256').update(JSON.stringify({orders:[123],scope:{company:aScope.company,mode:aScope.mode,period:aScope.period,year:aScope.year}})).digest('hex');
  await q.permitPosting(cfg,atomic.id,atomicClaim.lease,aManifest,1);
  const syntheticReader=fileURLToPath(new URL('../../scripts/desktop-agent/settlement/test_settlement_ko8g_exact.py',import.meta.url));
  const actualCombined=JSON.parse(execFileSync(process.env.TEST_PYTHON||'python3',
    ['-B',syntheticReader,atomic.id,aManifest,aScope.company,String(aScope.year),String(aScope.period)],{encoding:'utf8',timeout:2000}));
  assert.deepEqual(await q.finishActual(cfg,atomic.id,atomicClaim.lease,
    {...aScope,status:'ACTUAL_COMPLETED',orders:1},true,actualCombined),{status:'DONE'});
  const combined=(await q.readActual(expanded)).find(row=>row.id===atomic.id);
  assert.deepEqual(combined.result.fiEvidence.rows[0].documents.map(doc=>doc.number),['0001000017','0001000018']);
  await assert.rejects(q.requestFiRecheck(expanded,atomic.id),{status:409});
  const mismatch=await q.enqueueActual(cfg,44,{...scope,period:10});
  const mismatchClaim=await q.claimActual(cfg);
  assert.equal(mismatchClaim.id,mismatch.id);
  await q.permitPosting(cfg,mismatch.id,mismatchClaim.lease,aManifest,1);
  const fallback=await q.finishActual(cfg,mismatch.id,mismatchClaim.lease,
    {...mismatchClaim.parameters,status:'ACTUAL_COMPLETED',orders:1},true,
    {manifest:aManifest,orderIds:['999'],fiEvidence:{rows:[evidenceFixture.rows[0]]}});
  assert.equal(fallback.status,'DONE');
  assert.match(fallback.fiReceipt,/^[a-f0-9]{64}$/);
  assert.equal((await q.readActual(expanded)).find(row=>row.id===mismatch.id).result.fiEvidence,undefined);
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
