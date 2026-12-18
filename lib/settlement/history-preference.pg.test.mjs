import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { Prisma } from '@prisma/client';

test('Settlement history preference is shared across browsers and isolated by account', async()=>{
 const db=new PGlite();
 let listed=true;
 const office='00000000-0000-4000-8000-000000000001';
 class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
 await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE TABLE public.users (id integer PRIMARY KEY); INSERT INTO public.users VALUES (44),(45);');
 for(const name of ['20261211123500_add_settlement_actual_queue','20261216024000_settlement_history_preference']){
  await db.exec(await readFile(new URL('../../prisma/migrations/'+name+'/migration.sql', import.meta.url),'utf8'));
 }
 const insert=async(id,company,period,status,result)=>db.query(`INSERT INTO public."SettlementActualJob" (id,"deviceId","requestedBy",company,year,period,"workDate",status,result,"leaseHash","updatedAt")
  VALUES ($1,$2,44,$3,2026,$4,(now() AT TIME ZONE 'Asia/Jakarta')::date,$5,$6::jsonb,
   CASE WHEN $5='UNVERIFIED' THEN 'fixture-permit' ELSE NULL END,now()-interval '1 minute')`,[id,office,company,period,status,result&&JSON.stringify(result)]);
 const done='00000000-0000-4000-8000-000000000002', active='00000000-0000-4000-8000-000000000003', uncertain='00000000-0000-4000-8000-000000000004';
 await insert(done,'2000',1,'DONE',{status:'ACTUAL_COMPLETED'});
 await insert(active,'7000',1,'QUEUED',null);
 await insert(uncertain,'7000',2,'UNVERIFIED',{status:'ACTUAL_UNVERIFIED'});
 const query=(statement,...args)=>{
  const q=Prisma.sql(statement,...args);
  return db.query(q.text,q.values);
 };
 globalThis.__historyFixture={
  prisma:{$queryRaw:async(...args)=>(await query(...args)).rows,$executeRaw:async(...args)=>(await query(...args)).affectedRows,
   desktopAgentDevice:{findMany:async({where})=>{ assert.equal(where.revokedAt,null); return listed?[{id:office,name:'Fixture device',revokedAt:null}]:[]; }}},
  AgentError,secret:()=>'',sha:()=>'',hasActiveSapLogin:async()=>false,productionTbArchiveConfig:()=>null,tbState:async()=>({active:false}),
  body:r=>r.json(),user:async(r,write)=>{
   if(write&&r.headers.get('origin')!==new URL(r.url).origin)throw new AgentError('Invalid origin',403);
   const identity=r.headers.get('x-test-account');
   if(!['44','45'].includes(identity))throw new AgentError('Unauthorized',401);
   return {id:Number(identity)};
  },reply:(data,status=200)=>Response.json(data,{status}),fail:e=>Response.json({error:e.message},{status:e.status??500})
 };
 const helper=names=>'data:text/javascript,'+encodeURIComponent('export const {'+names+'}=globalThis.__historyFixture;');
 const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/prisma')return {url:helper('prisma'),shortCircuit:true};
  if(spec==='@/lib/hpp/agent-server')return {url:helper('AgentError,body,fail,reply,user,secret,sha'),shortCircuit:true};
  if(spec==='@/lib/desktop-agent/sap-login-server')return {url:helper('hasActiveSapLogin'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-production-release')return {url:helper('productionTbArchiveConfig'),shortCircuit:true};
  if(spec==='@/lib/cost-structure/agent/tb-queue')return {url:helper('tbState'),shortCircuit:true};
  if(['@/lib/settlement/actual-queue','@/lib/settlement/actual-device-policy','@/lib/settlement/history-preference'].includes(spec))
   return {url:new URL(spec.replace('@/lib/settlement/','./')+'.ts',import.meta.url).href,shortCircuit:true};
  if(['./actual-result','./actual-device-policy'].includes(spec))return next(spec+'.ts',ctx);
  return next(spec,ctx);
 }});
 const overrides={VERCEL:'1',VERCEL_ENV:'production',SETTLEMENT_ACTUAL_ENABLED:'1',SETTLEMENT_ACTUAL_DEVICE_ID:office,
  SETTLEMENT_ACTUAL_COMPANIES:'2000,7000',DATABASE_URL:'postgresql://postgres@db.qkduwopjxagzcdvzsddf.supabase.co:5432/postgres'};
 const old=Object.fromEntries(Object.keys(overrides).map(key=>[key,process.env[key]]));
 Object.assign(process.env,overrides);
 try{
  const list=await import('../../app/api/settlement-actual/route.ts');
  const action=await import('../../app/api/settlement-actual/history/route.ts');
  const read=async account=>{
   const r=await list.GET(new Request('https://activa.test/api/settlement-actual',{headers:{'x-test-account':account}}));
   assert.equal(r.status,200,await r.clone().text());
   return r.json();
  };
  const write=(account,value,origin='https://activa.test')=>action.POST(new Request('https://activa.test/api/settlement-actual/history',
   {method:'POST',headers:{origin,'content-type':'application/json','x-test-account':account},body:JSON.stringify(value)}));
  listed=false;
  const noDevices=await read('44');
  assert.equal(noDevices.defaultDeviceId,'');
  assert.deepEqual(noDevices.jobs,[]);
  listed=true;
  const original=(await read('44')).jobs.map(j=>j.id);
  assert.deepEqual(new Set(original),new Set([done,active,uncertain]));
  assert.equal((await write('44',{action:'CLEAR',userId:45})).status,400);
  assert.equal((await write('44',{action:'CLEAR'},'https://other.test')).status,403);
  assert.equal((await write('44',{action:'CLEAR'})).status,200);
  const browser=await read('44');
  assert.ok(browser.history.hiddenBefore);
  assert.deepEqual(new Set(browser.jobs.map(j=>j.id)),new Set([active,uncertain]));
  assert.deepEqual(new Set((await read('45')).jobs.map(j=>j.id)),new Set(original));
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public."SettlementActualJob"')).rows[0].n,3);
  await db.query('UPDATE public."SettlementActualJob" SET status=\'DONE\', "updatedAt"=clock_timestamp()+interval \'1 second\' WHERE id=$1',[active]);
  assert.ok((await read('44')).jobs.some(j=>j.id===active));
  assert.equal((await write('44',{action:'RESTORE'})).status,200);
  assert.equal((await read('44')).history.hiddenBefore,null);
  assert.deepEqual(new Set((await read('44')).jobs.map(j=>j.id)),new Set(original));
 }finally{
  for(const [key,value] of Object.entries(old)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  hooks.deregister();
  delete globalThis.__historyFixture;
  await db.close();
 }
});
