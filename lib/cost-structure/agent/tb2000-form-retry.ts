import { createHash } from 'node:crypto';
import { desktopMasterHashes, type DesktopMaster } from './desktop-workbook';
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

/** Retry only the original bytes and immutable input, with optionally approved additive master repair. */
export function buildTb2000RetryPlan(input:{id:string;scope:TbJobScope;plan:unknown;summary:unknown;current:DesktopMaster;pin:NonNullable<ReturnType<typeof tb2000RetryPin>>}){
 const {id,scope,plan,summary,current,pin}=input;
 function reject():never{throw new Error('Job, bukti atau master TB tidak sesuai dengan izin pemulihan.');}
 if(scope.companyCode!=='2000'||!uuid.test(id)||id!==pin.jobId||!object(plan)||!object(summary)||
    summary.reason!=='INVALID_OUTPUT'||Object.hasOwn(summary,'formRetry')||Object.hasOwn(summary,'archiveDigest')||
    Object.hasOwn(summary,'workbook')||Object.hasOwn(summary,'comparison')||Object.hasOwn(summary,'comparisonDecision')||
    plan.needsForm!==true||Object.hasOwn(plan,'workbookRevision')||Object.hasOwn(plan,'formResume')||
    canonical(plan.scope)!==canonical(scope)||canonical(current.scope)!==canonical(scope)||plan.revision!==current.revision||
    !Array.isArray(plan.mappings)||!Array.isArray(plan.coaDirectory)||!Array.isArray(plan.natures)||!Array.isArray(plan.adjustments))
   reject();
 const capture=summary.formCapture, form=summary.formResume;
 if(!object(capture)||!object(form)||typeof capture.sourceSha256!=='string'||!hex.test(capture.sourceSha256)||
    form.sourceSha256!==capture.sourceSha256||form.jobId!==id||form.masterRevision!==current.revision||
    form.protocol!==1||canonical(form.scope)!==canonical(scope)||typeof form.inputsSha256!=='string'||!hex.test(form.inputsSha256)||
    typeof capture.capturedAt!=='number'||!Number.isSafeInteger(capture.capturedAt)||capture.capturedAt<=0||
    typeof form.submittedAt!=='number'||!Number.isSafeInteger(form.submittedAt)||form.submittedAt<capture.capturedAt||
    !Array.isArray(form.adjustments)||Object.keys(form).sort().join(',')!=='adjustments,baselineAdjustmentSha256,inputsSha256,jobId,masterRevision,protocol,scope,sourceSha256,submittedAt')
   reject();
 const {inputsSha256,...envelope}=form;
 if(createHash('sha256').update(canonical(envelope)).digest('hex')!==inputsSha256)reject();
 const previous=desktopMasterHashes(plan as unknown as DesktopMaster), active=desktopMasterHashes(current);
 if(form.baselineAdjustmentSha256!==previous.adjustmentSha256||form.baselineAdjustmentSha256!==active.adjustmentSha256||
    canonical(plan.natures)!==canonical(current.natures))reject();
 const additive=(before:unknown[],after:unknown[])=>{
   const actual=new Map(after.filter(object).map(x=>[x.id,canonical(x)]));
   return actual.size===after.length&&before.every(x=>object(x)&&actual.get(x.id)===canonical(x));
 };
 const repair=pin.repair;
 if(repair){
   if(previous.mappingSha256!==repair.prior||active.mappingSha256!==repair.next||
      !additive(plan.mappings,current.mappings)||!additive(plan.coaDirectory,current.coaDirectory))reject();
 }else if(previous.mappingSha256!==active.mappingSha256)reject();
 return {plan:repair?{...plan,mappings:current.mappings,coaDirectory:current.coaDirectory}:plan,
   sourceSha256:capture.sourceSha256, inputsSha256, previousMappingSha256:previous.mappingSha256, mappingSha256:active.mappingSha256};
}
