import { createHash } from 'node:crypto';
import { desktopMasterHashes, type DesktopMaster } from './desktop-workbook';
import { tb2000FormPilot } from './tb2000-form-pilot';
import type { TbJobScope } from './tb-protocol';

const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
function sorted(v:unknown):unknown{
 if(Array.isArray(v))return v.map(sorted);
 if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,sorted(x)]));
 return v;
}
const canonical=(v:unknown)=>JSON.stringify(sorted(v));
type RecordValue=Record<string,unknown>;
const object=(v:unknown):v is RecordValue=>!!v&&typeof v==='object'&&!Array.isArray(v);

export function tb2000RetryPin(env:Record<string,string|undefined>){
 if(env.VERCEL_ENV!=='preview'||!uuid.test(env.COST_TB2000_FORM_RETRY_JOB??''))return null;
 const prior=env.COST_TB2000_FORM_RETRY_PRIOR_MAPPING;
 const next=env.COST_TB2000_FORM_RETRY_APPROVED_MAPPING;
 if((prior||next)&&(!prior||!next||!hex.test(prior)||!hex.test(next)||prior===next))return null;
 return {jobId:env.COST_TB2000_FORM_RETRY_JOB!,repair:prior&&next?{prior,next}:null};
}

type RetryGuard =
 'JOB_IDENTITY'|'JOB_STATE'|'PLAN_SHAPE'|'PLAN_SCOPE_REVISION'|'CAPTURE_FORM_SHAPE'|
 'FORM_CAPTURE_SOURCE'|'FORM_JOB_SCOPE'|'FORM_TIMESTAMPS'|'FORM_FIELDS'|'FORM_DIGEST'|
 'ORIGINAL_ADJUSTMENT_BASELINE'|'CURRENT_ADJUSTMENT_BASELINE'|'NATURES_CHANGED'|
 'ORIGINAL_MAPPING_PIN'|'CURRENT_MAPPING_PIN'|'MAPPINGS_NOT_ADDITIVE'|'COA_NOT_ADDITIVE'|'UNPINNED_MAPPING_CHANGE';

export class Tb2000RetryGuardError extends Error {
 constructor(readonly guard:RetryGuard){super('Job, bukti atau master TB tidak sesuai dengan izin pemulihan.');}
}

/** Retry only the original bytes and immutable input, with optionally approved additive master repair. */
export function buildTb2000RetryPlan(input:{id:string;scope:TbJobScope;plan:unknown;summary:unknown;current:DesktopMaster;pin:NonNullable<ReturnType<typeof tb2000RetryPin>>}){
 const {id,scope,plan,summary,current,pin}=input;
 function reject(guard:RetryGuard):never{throw new Tb2000RetryGuardError(guard);}
 if(scope.companyCode!=='2000'||!uuid.test(id)||id!==pin.jobId)reject('JOB_IDENTITY');
 if(!object(summary)||summary.reason!=='INVALID_OUTPUT'||
    ['formRetry','archiveDigest','workbook','comparison','comparisonDecision'].some(key=>Object.hasOwn(summary,key)))
   reject('JOB_STATE');
 if(!object(plan)||plan.needsForm!==true||Object.hasOwn(plan,'workbookRevision')||Object.hasOwn(plan,'formResume')||
    !Array.isArray(plan.mappings)||!Array.isArray(plan.coaDirectory)||!Array.isArray(plan.natures)||!Array.isArray(plan.adjustments))
   reject('PLAN_SHAPE');
 if(canonical(plan.scope)!==canonical(scope)||canonical(current.scope)!==canonical(scope)||plan.revision!==current.revision)
   reject('PLAN_SCOPE_REVISION');
 const capture=summary.formCapture, form=summary.formResume;
 if(!object(capture)||!object(form))reject('CAPTURE_FORM_SHAPE');
 if(typeof capture.sourceSha256!=='string'||!hex.test(capture.sourceSha256)||form.sourceSha256!==capture.sourceSha256)
   reject('FORM_CAPTURE_SOURCE');
 if(form.jobId!==id||form.masterRevision!==current.revision||form.protocol!==1||canonical(form.scope)!==canonical(scope))
   reject('FORM_JOB_SCOPE');
 if(typeof capture.capturedAt!=='number'||!Number.isSafeInteger(capture.capturedAt)||capture.capturedAt<=0||
    typeof form.submittedAt!=='number'||!Number.isSafeInteger(form.submittedAt)||form.submittedAt<capture.capturedAt)
   reject('FORM_TIMESTAMPS');
 if(!Array.isArray(form.adjustments)||Object.keys(form).sort().join(',')!==
    'adjustments,baselineAdjustmentSha256,inputsSha256,jobId,masterRevision,protocol,scope,sourceSha256,submittedAt')
   reject('FORM_FIELDS');
 const {inputsSha256,...envelope}=form;
 if(typeof inputsSha256!=='string'||!hex.test(inputsSha256)||createHash('sha256').update(canonical(envelope)).digest('hex')!==inputsSha256)
   reject('FORM_DIGEST');
 const previous=desktopMasterHashes(plan as unknown as DesktopMaster), active=desktopMasterHashes(current);
 if(form.baselineAdjustmentSha256!==previous.adjustmentSha256)reject('ORIGINAL_ADJUSTMENT_BASELINE');
 if(form.baselineAdjustmentSha256!==active.adjustmentSha256)reject('CURRENT_ADJUSTMENT_BASELINE');
 if(canonical(plan.natures)!==canonical(current.natures))reject('NATURES_CHANGED');
 const additive=(before:unknown[],after:unknown[])=>{
   const actual=new Map(after.filter(object).map(x=>[x.id,canonical(x)]));
   return actual.size===after.length&&before.every(x=>object(x)&&actual.get(x.id)===canonical(x));
 };
 const repair=pin.repair;
 if(repair){
   if(previous.mappingSha256!==repair.prior)reject('ORIGINAL_MAPPING_PIN');
   if(active.mappingSha256!==repair.next)reject('CURRENT_MAPPING_PIN');
   if(!additive(plan.mappings,current.mappings))reject('MAPPINGS_NOT_ADDITIVE');
   if(!additive(plan.coaDirectory,current.coaDirectory))reject('COA_NOT_ADDITIVE');
 }else if(previous.mappingSha256!==active.mappingSha256)reject('UNPINNED_MAPPING_CHANGE');
 return {plan:repair?{...plan,mappings:current.mappings,coaDirectory:current.coaDirectory}:plan,
   sourceSha256:capture.sourceSha256, inputsSha256, previousMappingSha256:previous.mappingSha256, mappingSha256:active.mappingSha256};
}

/** A separate, default-off recovery protocol. The capture and form are immutable. */
export function tb2000AdditiveRetryPin(env:Record<string,string|undefined>=process.env){
 const pin=tb2000RetryPin(env),config=tb2000FormPilot(env);
 const source=env.COST_TB2000_FORM_RETRY_SOURCE_SHA256??'',inputs=env.COST_TB2000_FORM_RETRY_INPUTS_SHA256??'';
 return env.COST_TB2000_FORM_ADDITIVE_RETRY_ENABLED==='true'&&pin?.repair&&config&&hex.test(source)&&hex.test(inputs)
   ? {...pin,repair:pin.repair,config,source,inputs} : null;
}
export type Tb2000AdditiveRetryPin=NonNullable<ReturnType<typeof tb2000AdditiveRetryPin>>;
export const TB2000_ADDITIVE_RETRY='TB2000_ADDITIVE_MASTER_V1';

export function checkTb2000AdditiveRetry(input:Parameters<typeof buildTb2000RetryPlan>[0]&{pin:Tb2000AdditiveRetryPin}){
 const retry=buildTb2000RetryPlan(input);
 if(retry.sourceSha256!==input.pin.source||retry.inputsSha256!==input.pin.inputs)
   throw new Tb2000RetryGuardError('FORM_DIGEST');
 // New IDs must not introduce an ambiguous effective rule or duplicate a G/L code.
 const seen=new Set<string>(),seenCodes=new Set<string>(),oldIds=new Set(
   ((input.plan as DesktopMaster).mappings).map(x=>x.id));
 const codes=new Set(input.current.coaDirectory.map(x=>x.id));
 for(const x of input.current.coaDirectory){
   if(seenCodes.has(x.code.trim()))throw new Tb2000RetryGuardError('COA_NOT_ADDITIVE');
   seenCodes.add(x.code.trim());
 }
 for(const rule of input.current.mappings){
   const key=JSON.stringify([rule.sourceLogicalCode,rule.coaId]);
   if(seen.has(key)||(!oldIds.has(rule.id)&&(!codes.has(rule.coaId)||
     !['CC_ADUM','CC_PASAR'].includes(rule.sourceLogicalCode)||
     (rule.mappingAction==='INCLUDE'&&(!rule.targetActive||rule.groupCode!==(rule.sourceLogicalCode==='CC_ADUM'?'ADUM':'PASAR')))||
     (rule.mappingAction!=='INCLUDE'&&(rule.mappingAction!=='EXCLUDE'||rule.costGroupId!==null||rule.natureId!==null)))))
       throw new Tb2000RetryGuardError('MAPPINGS_NOT_ADDITIVE');
   seen.add(key);
 }
 return retry;
}

export function restoreTb2000AdditiveRetry(input:{id:string;scope:TbJobScope;deviceId:string;actor:number;plan:unknown;summary:unknown;current:DesktopMaster;pin:Tb2000AdditiveRetryPin;now?:number}){
 const {id,scope,deviceId,actor,summary,pin,now=Date.now()}=input;
 if(!object(summary)||!object(summary.formRetry)||id!==pin.jobId||deviceId!==pin.config.deviceId||canonical(scope)!==canonical(pin.config.scope))return null;
 const {formRetry,archiveDigest,formArtifacts,workbook,comparison,comparisonDecision,...original}=summary;
 const retryAt=typeof formRetry.retryAt==='string'?Date.parse(formRetry.retryAt):NaN;
 const failedAt=typeof formRetry.previousFailureAt==='string'?Date.parse(formRetry.previousFailureAt):NaN;
 if(formRetry.protocol!==TB2000_ADDITIVE_RETRY||formRetry.actorId!==actor||formRetry.reason!=='INVALID_OUTPUT'||
    !(failedAt<=retryAt&&retryAt<=now&&failedAt>now-2*60*60_000)||
    formRetry.beforeMappingSha256!==pin.repair.prior||formRetry.mappingSha256!==pin.repair.next||
    formRetry.sourceSha256!==pin.source||formRetry.inputsSha256!==pin.inputs)return null;
 try{return checkTb2000AdditiveRetry({...input,summary:{...original,reason:'INVALID_OUTPUT'}}).plan as DesktopMaster&{needsForm:true};}
 catch{return null;}
}
