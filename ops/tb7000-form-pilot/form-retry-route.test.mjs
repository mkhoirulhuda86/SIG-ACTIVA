import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
const real=createRequire(import.meta.url),ts=real('typescript');
const load=(p,resolve=real)=>{
 const file=new URL('../../'+p,import.meta.url),out={};
 const js=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',js)(resolve,out);
 return out;
};
const agent='lib/cost-structure/agent/';
const scope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10},jobId='12345678-1234-1234-1234-123456789abc',sourceSha256='a'.repeat(64);
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const trust={material:'999-000-0002',collectorSha256:'b'.repeat(64)};
const proof={protocol:1,jobId,scope,sourceSha256,kob1Sha256:sourceSha256,collectorSha256:trust.collectorSha256,
 m1Sha256:'c'.repeat(64),mb51Sha256:'d'.repeat(64),material:trust.material,plant:'7702',postingFrom:'2026-10-01',
 postingTo:'2026-10-31',movementSelection:'ALL',selectionVerified:true,exportComplete:true,kob1DetailRows:0,m1NonzeroRows:0,
 m1ExplicitRows:1,mb51NativeRows:1,rows:[{rowSha256:'e'.repeat(64),material:trust.material,plant:'7702',postingDate:'2026-10-15',movementType:'101'}]};
const plan={scope,revision:1,needsForm:true,adjustments:[],natures:[],coaDirectory:[],mappings:[]};
const form={protocol:1,jobId,scope,sourceSha256,masterRevision:1,submittedAt:2,prices:[{price:'100'}],
 giCorrection:{rule:'NO_GI_CORRECTION',reference:'synthetic'},adjustments:[],dmoNoProductionGi:proof};
const inputsSha256=createHash('sha256').update(JSON.stringify(canon(form))).digest('hex');
const summary={reason:'SCRIPT_FAILED',formCapture:{sourceSha256,capturedAt:1,dmoNoProductionGi:proof},formResume:{...form,inputsSha256}};
const proto={parseTbJobScope:s=>s};
const ng=load(agent+'tb7000-no-production-gi.ts',n=>n==='./tb-protocol'?proto:real(n));
const validator=load(agent+'tb7000-form-retry.ts',n=>({
 './tb-protocol':proto,'./tb7000-form-resume':{canonicalize:canon},'./tb7000-no-production-gi':ng
})[n]??real(n));
const pin={jobId,sourceSha256,inputsSha256,trust};
test('only exact original evidence and signed form can qualify',()=>{
 assert.ok(validator.validateTb7000FormRetry(plan,summary,pin));
 for(const m of [{reason:'INVALID_OUTPUT'},{form7000Retry:{}},{captureRecovery:{}},
   {formCapture:{...summary.formCapture,sourceSha256:'f'.repeat(64)}},
   {formResume:{...summary.formResume,giCorrection:{rule:'OTHER'}}},
   {formResume:{...summary.formResume,prices:[{price:'101'}]}},
   {formCapture:{...summary.formCapture,dmoNoProductionGi:{...proof,selectionVerified:false}}},
   {formResume:{...summary.formResume,jobId:'another-job'}}])
  assert.equal(validator.validateTb7000FormRetry(plan,{...summary,...m},pin),false);
 for(const m of [{simulationMode:'fake'},{workbookRevision:{}},{scope:{...scope,fiscalPeriod:11}},{revision:2}])
  assert.equal(validator.validateTb7000FormRetry({...plan,...m},summary,pin),false);
});
test('route denies body, cross-origin, wrong owner or repeated request and cannot write form/plan',async()=>{
 let enabled=false,issued=false,expired=false,owner=99,updates=0;
 const deviceId='stage-only',origin='https://preview.example.invalid';
 class AgentError extends Error{constructor(msg,status){super(msg);this.status=status;}}
 const reply=(body,status=200)=>({body,status});
 const tx={
  $queryRaw:async(strings,...args)=>{
   const q=strings.join('?');
   if(q.includes('desktop_agent_devices')){assert.deepEqual(args,[deviceId]);return [{id:deviceId}];}
   assert.match(q,/"requestedById"=\?/);assert.match(q,/FOR UPDATE/);assert.match(q,/"objectKey" IS NULL/);
   assert.ok(q.includes(`"completedAt">statement_timestamp()-interval '2 hours'`));
   return !issued&&!expired&&args[2]===99?[{compactPlan:plan,summary}]:[];
  },
  $executeRaw:async(strings,...args)=>{
   const q=strings.join('?');
   assert.ok(q.includes(`"completedAt">statement_timestamp()-interval '2 hours'`));
   assert.doesNotMatch(q,/"compactPlan"\s*=/);assert.match(q,/NOT \(summary \? 'form7000Retry'\)/);
   assert.deepEqual(args,[99,sourceSha256,inputsSha256,jobId,deviceId,99,inputsSha256,sourceSha256]);
   issued=true;updates++;return 1;
  }
 };
 const mocks={
  '@/lib/cost-structure/auth':{requireCostStructurePrepare:async()=>({user:{uid:owner}})},
  '@/lib/cost-structure/agent/tb7000-form-pilot':{tb7000FormRetryPin:()=>enabled?{...pin,config:{deviceId,noProductionGi:trust}}:null},
  '@/lib/cost-structure/agent/tb7000-form-retry':validator,
  '@/lib/hpp/agent-server':{AgentError,reply,fail:e=>{if(!e.status)throw e;return reply({},e.status);}},
  '@/lib/prisma':{prisma:{$transaction:async cb=>cb(tx)}}
 };
 const {POST}=load('app/api/cost-structure/tb-sync/[id]/retry-failed-7000/route.ts',n=>mocks[n]??real(n));
 const send=(body=null,o=origin)=>POST(Object.assign(new Request(origin,{method:'POST',body,headers:{origin:o},...(body?{duplex:'half'}:{})}),{nextUrl:{origin}}),
   {params:Promise.resolve({id:jobId})});
 assert.equal((await send()).status,404);
 enabled=true;
 assert.equal((await send(null,'https://different.invalid')).status,403);
 assert.equal((await send('{}')).status,400);
 expired=true;assert.equal((await send()).status,409);expired=false;
 owner=98;assert.equal((await send()).status,409);owner=99;
 const empty=new ReadableStream({start(c){c.close();}});
 assert.deepEqual(await send(empty),{body:{id:jobId,status:'QUEUED',phase:'FORM_RESUME'},status:200});
 assert.equal((await send()).status,409);assert.equal(updates,1);
});

test('offline retry-only poll cannot offer normal SAP capture or advertise readiness',()=>{
 const api=readFileSync(new URL('../../app/api/desktop-agent/route.ts',import.meta.url),'utf8');
 const queue=readFileSync(new URL('../../lib/cost-structure/agent/tb-queue.ts',import.meta.url),'utf8').split('export async function claimTb')[1];
 assert.match(api,/retry7000Only.*b.tb7000FormRetryOnly===true/);
 assert.match(api,/retry7000Only&&\(b.action!=='poll'\|\|!form7000RetryJob/);
 assert.match(api,/if\(tb&&!offline7000Only\)await savePairedTbCapability/);
 assert.match(api,/offline7000Only\?\{\}:\{runtimeState:'READY'\}/);
 assert.match(queue,/form7000RetryJob.*='' AND NOT COALESCE\(summary \? 'form7000Retry'/);
 assert.match(queue,/form7000RetryJob.*<>'' AND id::text=.*form7000RetryJob.* AND summary \? 'form7000Retry'/);
});

const sha=x=>createHash('sha256').update(JSON.stringify(canon(x))).digest('hex');
const masterHashes=m=>({mappingSha256:sha({scope:m.scope,revision:m.revision,coaDirectory:m.coaDirectory,mappings:m.mappings,natures:m.natures}),
 adjustmentSha256:sha(m.adjustments)});
const materialize=load(agent+'tb7000-materialize.ts',n=>({
 './desktop-workbook':{desktopMasterHashes:masterHashes},'./tb7000-form-resume':{canonicalize:canon},
 './tb7000-form-pilot':{tb7000FormRetryPin:()=>({...pin,config:{deviceId:'stage-only',scope,noProductionGi:trust}})},
 './tb7000-form-retry':validator
})[n]??real(n));
const original={...plan,coaDirectory:[{id:1,code:'60000001'},{id:2,code:'60000002'}],
 mappings:[{id:3,coaId:2,sourceLogicalCode:'CS',mappingAction:'INCLUDE'}]};
const amended={...original,mappings:[...original.mappings,
 {id:4,coaId:1,sourceLogicalCode:'CC_ADUM',mappingAction:'INCLUDE',groupCode:'ADUM',natureCode:'N07',targetActive:true},
 {id:5,coaId:2,sourceLogicalCode:'CC_PROD',mappingAction:'EXCLUDE'}]};
const materialForm={...form,baselineAdjustmentSha256:masterHashes(original).adjustmentSha256};
const materialPin={...pin,inputsSha256:sha(materialForm),beforeMappingSha256:masterHashes(original).mappingSha256,
 mappingSha256:masterHashes(amended).mappingSha256,baseWorkbookSha256:'f'.repeat(64),config:{scope,deviceId:'stage-only'}};
const materialSummary={...summary,reason:'INVALID_OUTPUT',formResume:{...materialForm,inputsSha256:materialPin.inputsSha256},
 form7000Retry:{actorId:99,reason:'SCRIPT_FAILED',retryAt:'2026-10-31T08:45:00Z',sourceSha256,inputsSha256:materialPin.inputsSha256}};

test('materialize requires matching period ID and two exact hash-pinned additive rules; preserves CS and signed form',()=>{
 const run=(current=amended,changes={})=>materialize.buildTb7000MaterializePlan({plan:original,summary:materialSummary,current,actor:99,
  pin:{...materialPin,mappingSha256:masterHashes(current).mappingSha256},...changes});
 const updated=run();
 assert.deepEqual(updated,amended);assert.deepEqual(updated.mappings[0],original.mappings[0]);
 assert.equal(updated.formResume,undefined);
 for(const m of [{revision:2},{adjustments:[{amount:'1'}]},{natures:[{active:true}]},
  {mappings:[{...amended.mappings[0],mappingAction:'EXCLUDE'},...amended.mappings.slice(1)]},
  {mappings:[...amended.mappings,{...amended.mappings[2],id:6}]},
  {mappings:[...amended.mappings.slice(0,2),{...amended.mappings[2],coaId:9}]},
  {coaDirectory:[{id:1,code:'60000002'},{id:2,code:'60000002'}]},
 ])assert.equal(run({...amended,...m}),null);
 assert.equal(run(amended,{actor:98}),null);
 assert.equal(run(amended,{summary:{...materialSummary,form7000Materialize:{}}}),null);
 assert.equal(run(amended,{summary:{...materialSummary,archiveDigest:'f'.repeat(64)}}),null);
 assert.equal(run(amended,{summary:{...materialSummary,formResume:{...materialSummary.formResume,prices:[]}}}),null);
 assert.equal(materialize.matchesMaterializeProof(materialize.materializeProof(materialPin),materialPin),true);
 assert.equal(materialize.matchesMaterializeProof({...materialize.materializeProof(materialPin),baseWorkbookSha256:sourceSha256},materialPin),false);
});

test('materialize route rejects stale or repeated access and writes only the recovery audit, never the original plan',async()=>{
 let enabled=false,issued=false,expired=false,owner=99;
 const origin='https://preview.example.invalid';
 class AgentError extends Error{constructor(msg,status){super(msg);this.status=status;}}
 const reply=(body,status=200)=>({body,status});
 const tx={
  $queryRaw:async(strings,...args)=>{
   const q=strings.join('?');
   if(q.includes('desktop_agent_devices'))return [{id:materialPin.config.deviceId}];
   assert.match(q,/"requestedById"=\?/);assert.match(q,/FOR UPDATE/);assert.match(q,/"objectKey" IS NULL/);
   assert.ok(q.includes(`"completedAt">statement_timestamp()-interval '2 hours'`));
   return !issued&&!expired&&args[2]===99?[{compactPlan:original,summary:materialSummary}]:[];
  },
  $executeRaw:async(strings,...args)=>{
   const q=strings.join('?');
   assert.ok(q.includes(`"completedAt">statement_timestamp()-interval '2 hours'`));
   assert.match(q,/NOT \(summary \? 'form7000Materialize'\)/);
   assert.doesNotMatch(q,/"compactPlan"\s*=/);
   assert.deepEqual(JSON.parse(args[0]),materialize.materializeProof(materialPin));
   assert.equal(args[1],99);assert.equal(args.at(-2),materialPin.inputsSha256);assert.equal(args.at(-1),sourceSha256);
   issued=true;return 1;
  }
 };
 const mocks={
  '@/lib/cost-structure/auth':{requireCostStructurePrepare:async()=>({user:{uid:owner}})},
  '@/lib/cost-structure/agent/tb7000-materialize':{...materialize,tb7000MaterializePin:()=>enabled?materialPin:null},
  '@/lib/cost-structure/agent/desktop-master':{loadDesktopMaster:async()=>amended},
  '@/lib/hpp/agent-server':{AgentError,reply,fail:e=>{if(!e.status)throw e;return reply({},e.status);}},
  '@/lib/prisma':{prisma:{$transaction:async cb=>cb(tx)}}
 };
 const {POST}=load('app/api/cost-structure/tb-sync/[id]/materialize-failed-7000/route.ts',n=>mocks[n]??real(n));
 const call=(body=null,o=origin)=>POST(Object.assign(new Request(origin,{method:'POST',body,headers:{origin:o}}),{nextUrl:{origin}}),
   {params:Promise.resolve({id:jobId})});
 assert.equal((await call()).status,404);enabled=true;
 assert.equal((await call(null,'https://different.invalid')).status,403);
 assert.equal((await call('{}')).status,400);
 expired=true;assert.equal((await call()).status,409);expired=false;
 owner=98;assert.equal((await call()).status,409);owner=99;
 assert.deepEqual(await call(),{body:{id:jobId,status:'QUEUED',phase:'MATERIALIZE_ONLY'},status:200});
 assert.equal((await call()).status,409);
});

test('materialize queue selects only marked job and fixes workbook identity through prepare and complete',()=>{
 const api=readFileSync(new URL('../../app/api/desktop-agent/route.ts',import.meta.url),'utf8');
 const queue=readFileSync(new URL('../../lib/cost-structure/agent/tb-queue.ts',import.meta.url),'utf8');
 assert.match(api,/materialize7000Only.*b.tb7000MaterializeOnly===true/);
 assert.match(queue,/materializeJob.*<>'' AND id::text=.*materializeJob.* AND summary \? 'form7000Materialize'/);
 assert.match(queue,/materializeJob.*='' AND NOT COALESCE\(summary \? 'form7000Materialize'/);
 assert.match(queue,/materialize&&\(b.action==='prepareWorkbook'\|\|complete\)/);
 assert.match(queue,/b.sourceSha256!==pin.baseWorkbookSha256/);
 assert.match(queue,/Job materialisasi tidak boleh menarik SAP/);
});

test('materialization lease rederives the same mapping without writing original compact plan',()=>{
 const recovery={...materialSummary,archiveDigest:'some previously prepared archive',form7000Materialize:{
   ...materialize.materializeProof(materialPin),actorId:99,queuedAt:'2026-10-31T08:47:00Z',previousFailureAt:'2026-10-31T08:46:00Z'}};
 const args={plan:original,summary:recovery,current:amended,pin:materialPin,actor:99};
 assert.deepEqual(materialize.deriveTb7000MaterializePlan(args),amended);
 assert.equal(materialize.deriveTb7000MaterializePlan({...args,current:original}),null);
 assert.equal(materialize.deriveTb7000MaterializePlan({...args,actor:98}),null);
});
