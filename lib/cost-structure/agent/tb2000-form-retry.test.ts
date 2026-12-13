import assert from 'node:assert/strict';
import test from 'node:test';
import {buildTb2000RetryPlan,tb2000RetryPin,Tb2000RetryGuardError,checkTb2000AdditiveRetry,restoreTb2000AdditiveRetry,tb2000AdditiveRetryPin,TB2000_ADDITIVE_RETRY,type Tb2000AdditiveRetryPin} from './tb2000-form-retry';
import {buildTb2000ResumeSnapshot} from './tb2000-form-resume';
import {desktopMasterHashes,type DesktopMaster} from './desktop-workbook';
const id='ab000000-0000-0000-0000-000000000000',scope={companyCode:'2000' as const,fiscalYear:2026,fiscalPeriod:10};
const prior:DesktopMaster={scope,revision:7,natures:[],adjustments:[],mappings:[],coaDirectory:[{id:1,code:'600001'}]};
const capture={jobId:id,scope,sourceSha256:'b'.repeat(64),capturedAt:1000};
const form=buildTb2000ResumeSnapshot(capture,prior,{},1001,desktopMasterHashes(prior).adjustmentSha256);
const summary={formCapture:{sourceSha256:capture.sourceSha256,capturedAt:capture.capturedAt},formResume:form,reason:'INVALID_OUTPUT'};
const pin={jobId:id,repair:null};
const base={id,scope,plan:{...prior,needsForm:true},summary,current:prior,pin};

test('requires one explicitly pinned isolated preview job and complete repair approval',()=>{
 assert.equal(tb2000RetryPin({VERCEL_ENV:'production',COST_TB2000_FORM_RETRY_JOB:id}),null);
 assert.equal(tb2000RetryPin({VERCEL_ENV:'preview',COST_TB2000_FORM_RETRY_JOB:id,COST_TB2000_FORM_RETRY_PRIOR_MAPPING:'f'.repeat(64)}),null);
 assert.deepEqual(tb2000RetryPin({VERCEL_ENV:'preview',COST_TB2000_FORM_RETRY_JOB:id}),pin);
});
test('valid retry preserves bytes, original snapshot and effective master',()=>{
 const output=buildTb2000RetryPlan(base);
 assert.equal(output.plan,base.plan);
 assert.equal(output.sourceSha256,capture.sourceSha256);
 assert.equal(output.inputsSha256,form.inputsSha256);
});
test('rejects tampered snapshot, repeated retries, wrong job, prior archiving, no form, and different fiscal scope',()=>{
 for(const mutation of [
   {id:'b0000000-0000-0000-0000-000000000000'},
   {summary:{...summary,formRetry:{actor:1}}}, {summary:{...summary,archiveDigest:'f'.repeat(64)}},
   {summary:{...summary,workbook:{}}}, {summary:{...summary,reason:'SCRIPT_FAILED'}},
   {summary:{...summary,formResume:null}}, {summary:{...summary,formResume:{...form,submittedAt:1002}}},
   {summary:{...summary,formCapture:{...summary.formCapture,sourceSha256:'f'.repeat(64)}}},
   {current:{...prior,scope:{...scope,fiscalPeriod:11}}},
 ])assert.throws(()=>buildTb2000RetryPlan({...base,...mutation}));
});
test('repair admits only addon mapping and CoA under two exact pins',()=>{
 const next={...prior,coaDirectory:[...prior.coaDirectory,{id:2,code:'600002'}]};
 const approved={prior:desktopMasterHashes(prior).mappingSha256,next:desktopMasterHashes(next).mappingSha256};
 assert.throws(()=>buildTb2000RetryPlan({...base,current:next}));
 const updated=buildTb2000RetryPlan({...base,current:next,pin:{jobId:id,repair:approved}});
 assert.deepEqual(updated.plan.coaDirectory,next.coaDirectory);
 assert.equal(updated.inputsSha256,form.inputsSha256);
 const replacing={...prior,coaDirectory:[{id:1,code:'600009'},{id:2,code:'600002'}]};
 assert.throws(()=>buildTb2000RetryPlan({...base,current:replacing,pin:{jobId:id,repair:{
   prior:approved.prior,next:desktopMasterHashes(replacing).mappingSha256
 }}}));
 assert.throws(()=>buildTb2000RetryPlan({...base,current:{...next,adjustments:[{} as DesktopMaster['adjustments'][number]]},
   pin:{jobId:id,repair:approved}}));
});


test('private guard differentiates prior, approved and current unpinned mapping hashes',()=>{
 const check=(guard:string)=>(e:unknown)=>e instanceof Tb2000RetryGuardError&&e.guard===guard;
 const next={...prior,coaDirectory:[...prior.coaDirectory,{id:2,code:'600002'}]};
 const trusted={prior:desktopMasterHashes(prior).mappingSha256,next:desktopMasterHashes(next).mappingSha256};
 assert.throws(()=>buildTb2000RetryPlan({...base,current:next}),check('UNPINNED_MAPPING_CHANGE'));
 assert.throws(()=>buildTb2000RetryPlan({...base,current:next,pin:{jobId:id,repair:{...trusted,prior:'a'.repeat(64)}}}),check('ORIGINAL_MAPPING_PIN'));
 assert.throws(()=>buildTb2000RetryPlan({...base,current:next,pin:{jobId:id,repair:{...trusted,next:'b'.repeat(64)}}}),check('CURRENT_MAPPING_PIN'));
});

test('additive replay is default-off and requires complete configuration',()=>{
 const enabled={VERCEL_ENV:'preview',COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED:'true',
   COST_TB2000_FORM_RETRY_JOB:id,COST_TB2000_FORM_RETRY_PRIOR_MAPPING:'1'.repeat(64),COST_TB2000_FORM_RETRY_APPROVED_MAPPING:'2'.repeat(64)};
 assert.equal(tb2000AdditiveRetryPin(enabled),null);
 assert.equal(tb2000AdditiveRetryPin({...enabled,VERCEL_ENV:'production'}),null);
});

test('metadata-only replay derives pinned live master, and fails closed on lease context drift',()=>{
 const deviceId='paired-device',now=Date.parse('2026-12-01T14:00:00Z');
 const next={...prior,coaDirectory:[...prior.coaDirectory,{id:2,code:'600002'}]};
 const auth={jobId:id,repair:{prior:desktopMasterHashes(prior).mappingSha256,next:desktopMasterHashes(next).mappingSha256},
   config:{scope,deviceId},source:capture.sourceSha256,inputs:form.inputsSha256} as Tb2000AdditiveRetryPin;
 const audit={protocol:TB2000_ADDITIVE_RETRY,reason:'INVALID_OUTPUT',actorId:1,
   retryAt:'2026-12-01T13:55:00Z',previousFailureAt:'2026-12-01T13:30:00Z',
   beforeMappingSha256:auth.repair.prior,mappingSha256:auth.repair.next,sourceSha256:auth.source,inputsSha256:auth.inputs};
 const currentSummary={formCapture:summary.formCapture,formResume:form,formRetry:audit};
 const context={...base,current:next,pin:auth,summary:currentSummary,deviceId,actor:1,now};
 assert.deepEqual(restoreTb2000AdditiveRetry(context),{...base.plan,coaDirectory:next.coaDirectory});
 assert.deepEqual(base.plan.coaDirectory,prior.coaDirectory);
 assert.equal(restoreTb2000AdditiveRetry({...context,summary:{...currentSummary,archiveDigest:'e'.repeat(64)}})?.revision,prior.revision);
 for(const changed of [
    {actor:9},{deviceId:'wrong'},{scope:{...scope,fiscalPeriod:3}},{now:now+2*60*60_000},
    {current:prior},{current:{...next,revision:9}},
    {summary:{...currentSummary,formResume:{...form,submittedAt:1002}}},
    {summary:{...currentSummary,formRetry:{...audit,inputsSha256:'c'.repeat(64)}}},
 ])assert.equal(restoreTb2000AdditiveRetry({...context,...changed}),null);
 assert.throws(()=>checkTb2000AdditiveRetry({...base,current:next,pin:{...auth,source:'c'.repeat(64)}}));
 const duplicate={...next,coaDirectory:[...next.coaDirectory,{id:3,code:'600002'}]};
 assert.throws(()=>checkTb2000AdditiveRetry({...base,current:duplicate,pin:{...auth,repair:{...auth.repair,next:desktopMasterHashes(duplicate).mappingSha256}}}));
});
