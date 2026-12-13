import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
const ts=createRequire(import.meta.url)('typescript');
const load=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');
const source=await load('app/api/cost-structure/tb-sync/[id]/capture-recovery/route.ts');
const queue=await load('lib/cost-structure/agent/tb-queue.ts');
const setup=await load('app/api/desktop-agent/route.ts');

test('capture recovery is off by default; owner Preview request submits only the original checkpoint digest',async()=>{
 const job='aaabbbbb-1234-1234-1234-123456789abc', device='STAGE-DEVICE', completed='2026-10-31 12:00:00+00', actor=99, digest='b'.repeat(64);
 let issued=0, enabled=false, pinnedFullJob=null, savedFullUpdates=0;
 const scope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10};
 const origin='https://preview.example.invalid';
 const reply=(body,status=200)=>({body,status});
 class AgentError extends Error{constructor(text,status){super(text);this.status=status;}}
 const native='a'.repeat(64);
 const tx={$executeRaw:async(strings,...binds)=>{
   assert.match(strings.join('?'),/jsonb_set\(summary,'\{captureRecovery\}'/);
   assert.deepEqual(JSON.parse(binds[0]),{checkpointKind:'FULL_NATIVE',nativeCheckpointSha256:native});
   assert.deepEqual(binds.slice(1),[job,device,actor,digest]);savedFullUpdates++;return 1;
 },$queryRaw:async(strings,...binds)=>{
   const sql=strings.join('?');
   if(sql.includes('desktop_agent_devices')){assert.deepEqual(binds,[device]);return [{id:device}];}
   if(sql.includes('SELECT "completedAt"')){assert.deepEqual(binds,[job,device,actor,'7000',2026,10]);return [{completedAt:completed}];}
   assert.match(sql,/tb7000_request_capture_recovery/);assert.deepEqual(binds,[job,device,actor,completed,digest]);issued++;return [{ok:true}];
 }};
 const mocks={
  '@/lib/cost-structure/auth':{requireCostStructurePrepare:async()=>({user:{uid:actor}})},
  '@/lib/cost-structure/agent/tb7000-form-pilot':{tb7000CaptureRecoveryPilot:()=>enabled?{scope,deviceId:device}:null,tb7000FullCaptureRecoveryJob:()=>pinnedFullJob},
  '@/lib/cost-structure/agent/tb-queue':{validTbId:()=>true},
  '@/lib/hpp/agent-server':{AgentError,body:req=>req.data,fail:e=>{if(!e.status)throw e;return reply({error:e.message},e.status);},reply},
  '@/lib/prisma':{prisma:{$transaction:async cb=>cb(tx)}},
 };
 const exports={};
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',js)(n=>{assert.ok(n in mocks,n);return mocks[n];},exports);
 const call=(content={checkpointSha256:digest},header=origin)=>exports.POST({data:content,nextUrl:{origin},
   headers:new Headers({origin:header})},{params:Promise.resolve({id:job})});
 assert.equal((await call()).status,404);
 enabled=true;
 assert.equal((await call(undefined,'https://else.invalid')).status,403);
 assert.equal((await call({checkpointSha256:digest,rawSap:'forbidden'})).status,422);
 assert.equal(issued,0);
 assert.deepEqual(await call(),{body:{id:job,status:'QUEUED',phase:'SAP_CAPTURE_RECOVERY'},status:200});
 assert.equal(issued,1);
 const full={checkpointKind:'FULL_NATIVE',checkpointSha256:digest,nativeCheckpointSha256:native};
 assert.equal((await call(full)).status,403);
 pinnedFullJob=job;
 assert.equal((await call()).status,422);
 assert.equal((await call({...full,nativeCheckpointSha256:digest})).status,422);
 assert.deepEqual(await call(full),{body:{id:job,status:'QUEUED',phase:'SAP_CAPTURE_RECOVERY',checkpointKind:'FULL_NATIVE'},status:200});
 assert.equal(issued,2);assert.equal(savedFullUpdates,1);
});

test('claim and capture require explicit Preview capability and the same pinned digest',()=>{
 assert.match(setup,/tbCaptureRecoveryCapable===true&&\s*tb7000CaptureRecoveryPilot\(\)\?\.deviceId===id/);
 assert.match(queue,/recoveryPlanSha256:recovery!\.checkpointSha256/);
 assert.match(queue,/recovery\.checkpointSha256!==b\.recoveryPlanSha256/);
 assert.match(queue,/'recoveryPlanSha256','recoveryCheckpointKind','recoveryNativeCheckpointSha256'/);
 assert.match(queue,/recovery\.nativeCheckpointSha256!==b\.recoveryNativeCheckpointSha256/);
 assert.match(queue,/!Object\.hasOwn\(b,'dmoNoProductionGi'\)/);
 assert.match(queue,/fullCaptureRecoveryJob!==row\.id/);
 assert.match(setup,/b\.tbFullCaptureRecoveryCapable===true/);
});
