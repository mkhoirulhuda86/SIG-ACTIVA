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
 assert.match(api,/if\(tb&&!retry7000Only\)await savePairedTbCapability/);
 assert.match(api,/retry7000Only\?\{\}:\{runtimeState:'READY'\}/);
 assert.match(queue,/form7000RetryJob.*='' AND NOT COALESCE\(summary \? 'form7000Retry'/);
 assert.match(queue,/form7000RetryJob.*<>'' AND id::text=.*form7000RetryJob.* AND summary \? 'form7000Retry'/);
});
