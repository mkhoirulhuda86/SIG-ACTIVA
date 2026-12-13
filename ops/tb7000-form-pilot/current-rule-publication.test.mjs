import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const ts=createRequire(import.meta.url)('typescript');
const source=readFileSync(new URL('../../lib/cost-structure/agent/accept-tb-review.ts',import.meta.url),'utf8');
const compile=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const compiled=compile(source);
const helper=compile(readFileSync(new URL('../../lib/cost-structure/agent/tb-form-publication.ts',import.meta.url),'utf8'));
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const sha=x=>createHash('sha256').update(JSON.stringify(canon(x))).digest('hex');
const hash=letter=>letter.repeat(64);
const id='f0046cfb-1234-1234-1234-123456789abc', actor=42, period=9;

function fixture(companyCode,{adjusted=false,stage=false,changes={},override={},editJob,archiveStatus=200,publish=false,liveChanged=false}={}){
 const scope={companyCode,fiscalYear:2026,fiscalPeriod:adjusted?10:11};
 const capture=companyCode==='7000'&&adjusted?hash('a'):hash('b');
 const base=hash('b'), final=adjusted?hash('c'):base;
 const mapping=hash('d'), baseline=hash('e'), applied=adjusted?hash('f'):baseline;
 const originalPlan={scope,revision:period,adjustments:[],natures:[],coaDirectory:[],...(adjusted?{needsForm:true}:{})};
 const appliedAdjustments=adjusted?[{adjustmentId:8,costGroupId:1,natureId:2,targetActive:true,amount:'120.00'}]:[];
 const envelope={protocol:1,jobId:id,scope,sourceSha256:capture,masterRevision:period,submittedAt:2,
   baselineAdjustmentSha256:baseline,adjustments:appliedAdjustments,
   ...(companyCode==='7000'?{prices:[0,1].map(i=>({material:'999000000'+i,price:'100',unit:'IDR/TON',reference:'Synthetic input'})),
    giCorrection:{rule:'NO_GI_CORRECTION',reference:'Synthetic current rule'}}:{})};
 const formHash=sha(envelope);
 const job={...scope,compactPlan:originalPlan,compactPacket:'synthetic sealed packet',resultHash:hash('2'),summary:{
   sourceMode:'SAP_LIVE',workbook:{sha256:final,size:999,...(adjusted?{revised:true}:{})},
   ...(adjusted?{formCapture:{capturedAt:1,sourceSha256:capture},formResume:{...envelope,inputsSha256:formHash},
     formArtifacts:{protocol:1,inputsSha256:formHash,captureSha256:capture,baseWorkbookSha256:base,archiveWorkbookSha256:final}}:{}),
   ...changes,
 }};
 if(editJob)editJob(job);
 const calls={tx:0,verify:0,archive:0,compare:0,create:0};
 const recorded={};
 class AgentError extends Error{constructor(message,status){super(message);this.status=status;}}
 const tx={
  $queryRaw:async strings=>strings.join('').includes('cost_tb_agent_jobs')?[job]:[],
  costPeriod:{findUnique:async()=>({...scope,company:{companyCode},uploads:[]}),update:async x=>{recorded.period=x;}},
  costUpload:{aggregate:async()=>({_max:{version:null}}),create:async x=>{if(!publish)assert.fail('must not create');
    calls.create++;recorded.upload=x;return {id:11};}},
  costCalculationRun:{aggregate:async()=>({_max:{runNumber:null}}),create:async x=>{recorded.run=x;return {id:12};}},
  costSourceRow:{createMany:async()=>{}},costActualLine:{createMany:async()=>{}},costCalculationResult:{createMany:async()=>{}},costAuditLog:{create:async()=>{}},

 };
 const mock={
  '@prisma/client':{},'@/lib/prisma':{prisma:{$transaction:async fn=>{calls.tx++;return fn(tx);}}},
  '@/lib/hpp/agent-server':{AgentError},'@/lib/cost-fluctuation/analysis/desktop-cost-projection':{projectDesktopCostToFluctuation:()=>{}},
  './compact-engine':{verifyDesktopCostPackage:(_packet,_hash,actual)=>{
    calls.verify++;
    assert.equal(actual.sourceSha256,base,'compact source must be the exact base workbook, not the adjusted archive or KOB1');
    assert.equal(actual.mappingSha256,mapping);
    assert.equal(actual.adjustmentSha256,applied,'compact packet binds the approved applied adjustment list');
    return {digest:hash('2'),body:{detail:[],groupTotals:[],natureTotals:[],controls:[],auditRows:[],engine:'synthetic',evidenceSha256:hash('3'),companyTotal:'0'}};
  }},
  './desktop-workbook':{desktopMasterHashes:p=>({mappingSha256:mapping,adjustmentSha256:p.changed?hash('0'):p.adjustments.length?applied:baseline})},
  './desktop-master':{loadDesktopMaster:async()=>({...originalPlan,changed:liveChanged})},
  './tb-active-comparison':{compareTbToActive:async()=>{calls.compare++;return {disposition:publish?'NEW':'PASS_IDENTICAL',runId:4};}},
  './tb-archive':{tbArchivePath:(_s,job,sha)=>`/${companyCode}/2026/${scope.fiscalPeriod}/${job}/${sha}.xlsx`,
   verifyTbWorkbook:async path=>{calls.archive++;assert.ok(path.endsWith('/'+final+'.xlsx'));
    if(archiveStatus!==200)throw new AgentError('Workbook absent',archiveStatus);return 999;}},
  './tb-production-release':{matchesProductionTbScope:()=>true,tbRuntimeArchiveConfig:()=>({deviceId:'test'}),
    tbScopeKey:s=>[s.companyCode,s.fiscalYear,s.fiscalPeriod].join(':')},
  './tb-staging-database':{usesTbStagingDatabase:()=>stage},
  ...override,
 };
 const artifactExports={};
 new Function('require','exports',helper)(n=>({
  'node:crypto':{createHash},'./tb7000-form-resume':{canonicalize:canon},
  './tb-protocol':{parseTbJobScope:s=>s},'./desktop-workbook':mock['./desktop-workbook'],
  '@/lib/hpp/agent-server':mock['@/lib/hpp/agent-server'],
 })[n],artifactExports);
 mock['./tb-form-publication']=artifactExports;
 const exports={};
 new Function('require','exports',compiled)(n=>{assert.ok(n in mock,n);return mock[n];},exports);
 return {calls,recorded,accept:()=>exports.acceptTbReview(id,actor),capture,base,final};
}

test('current no-form November publication validates packet against archive bytes and returns identical without writes',async()=>{
 for(const companyCode of ['2000','7000']){
   const f=fixture(companyCode);
   assert.equal(f.base,f.final);
   assert.deepEqual(await f.accept(),{periodId:period,runId:4,status:'PASS_IDENTICAL',duplicate:true});
   assert.deepEqual(f.calls,{tx:1,verify:1,archive:0,compare:1,create:0});
 }
});
test('isolated Preview cannot enter the production publication transaction',async()=>{
 const f=fixture('7000',{adjusted:true,stage:true});
 await assert.rejects(f.accept(),e=>e.status===403);
 assert.deepEqual(f.calls,{tx:0,verify:0,archive:0,compare:0,create:0});
});

for(const companyCode of ['2000','7000']){
 test('FORM_RESUME '+companyCode+' verifies sealed applied adjustments and all source identities before publishing',async()=>{
   const f=fixture(companyCode,{adjusted:true,publish:true});
   assert.equal(f.capture===f.base,companyCode==='2000');
   assert.notEqual(f.base,f.final);
   assert.deepEqual(await f.accept(),{periodId:period,runId:12,status:'CALCULATED',duplicate:false});
   assert.deepEqual(f.calls,{tx:1,verify:1,archive:1,compare:1,create:1});
   assert.equal(f.recorded.upload.data.fileHashSha256,f.final);
   assert.equal(f.recorded.run.data.sourceSnapshotJson.formArtifacts.baseWorkbookSha256,f.base);
   assert.equal(f.recorded.run.data.sourceSnapshotJson.formArtifacts.captureSha256,f.capture);
   assert.equal(f.recorded.run.data.mappingSnapshotJson.adjustmentSha256,hash('f'));
 });
 test('FORM_RESUME '+companyCode+' rejects mutated form/source, wrong scope, stale baseline and missing archive before activation',async()=>{
   const mutations=[
     j=>{j.summary.formResume.adjustments[0].amount='999.00';},
     j=>{j.summary.formResume.scope={...j.summary.formResume.scope,fiscalPeriod:9};},
     j=>{j.summary.formCapture.sourceSha256=hash('9');},
     j=>{j.summary.formArtifacts.baseWorkbookSha256=hash('9');},
     j=>{j.summary.formArtifacts.archiveWorkbookSha256=hash('9');},
     j=>{delete j.summary.formArtifacts;},
     j=>{delete j.summary.formCapture;},
     j=>{j.summary.form7000Materialize={};},
   ];
   for(const editJob of mutations){
     const f=fixture(companyCode,{adjusted:true,publish:true,editJob});
     await assert.rejects(f.accept());
     assert.equal(f.calls.create,0);
   }
   for(const opts of [{liveChanged:true},{archiveStatus:404},{archiveStatus:409}]){
     const f=fixture(companyCode,{adjusted:true,publish:true,...opts});
     await assert.rejects(f.accept());
     assert.equal(f.calls.create,0);
   }
 });
}
