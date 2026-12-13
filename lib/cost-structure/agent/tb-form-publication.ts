import {createHash} from 'node:crypto';
import {AgentError} from '@/lib/hpp/agent-server';
import {desktopMasterHashes,type DesktopMaster} from './desktop-workbook';
import {canonicalize} from './tb7000-form-resume';
import {parseTbJobScope,type TbJobScope} from './tb-protocol';

const isRecord=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const hash=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const canon=(x:unknown)=>JSON.stringify(canonicalize(x));
const assert=(test:unknown):void=>{if(!test)throw new AgentError('Bukti formulir atau workbook TB tidak sesuai.',409);};
type FormArtifacts = {protocol:1;inputsSha256:string;captureSha256:string;baseWorkbookSha256:string;archiveWorkbookSha256:string};

/** Check the immutable form against its original native capture, not browser input. */
export function readPublishableTbForm(summary:unknown,jobId:string,scope:TbJobScope,revision:number){
 if(!isRecord(summary)||!isRecord(summary.formResume)||!isRecord(summary.formCapture))
  throw new AgentError('Bukti formulir atau worksheet TB tidak tersedia.',409);
 const form=summary.formResume,capture=summary.formCapture;
 const {inputsSha256,...snapshot}=form;
 const sourceSha256=form.sourceSha256, baseline=form.baselineAdjustmentSha256;
 if(!hash(inputsSha256)||!hash(sourceSha256)||!hash(baseline)||
    createHash('sha256').update(canon(snapshot)).digest('hex')!==inputsSha256||
    form.protocol!==1||form.jobId!==jobId||!parseTbJobScope(form.scope)||canon(form.scope)!==canon(scope)||form.masterRevision!==revision||
    capture.sourceSha256!==sourceSha256||!Number.isSafeInteger(capture.capturedAt)||!Number.isSafeInteger(form.submittedAt)||
    Number(capture.capturedAt)<=0||Number(form.submittedAt)<Number(capture.capturedAt)||
    Object.hasOwn(form,'provenance')||Object.hasOwn(summary,'simulationMode')||
    !Array.isArray(form.adjustments))
  throw new AgentError('Bukti formulir atau workbook TB tidak sesuai.',409);
 let previous=0;
 for(const a of form.adjustments){
  assert(isRecord(a)&&Number.isSafeInteger(a.adjustmentId)&&Number(a.adjustmentId)>previous&&
    Number.isSafeInteger(a.costGroupId)&&Number(a.costGroupId)>0&&Number.isSafeInteger(a.natureId)&&Number(a.natureId)>0&&
    a.targetActive===true&&typeof a.amount==='string'&&/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(a.amount));
  previous=Number(a.adjustmentId);
 }
 if(scope.companyCode==='2000'){
  assert(['prices','giCorrection','dmoInactivity','dmoNoProductionGi'].every(k=>!Object.hasOwn(form,k)&&!Object.hasOwn(capture,k)));
 }else{
  assert(canon(form.dmoInactivity)===canon(capture.dmoInactivity)&&canon(form.dmoNoProductionGi)===canon(capture.dmoNoProductionGi)&&
    !(form.dmoInactivity&&form.dmoNoProductionGi)&&Array.isArray(form.prices)&&
    isRecord(form.giCorrection)&&['NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI'].includes(String(form.giCorrection.rule)));
  const prices=form.prices as unknown[];
  const evidence=isRecord(form.dmoNoProductionGi)?1:isRecord(form.dmoInactivity)&&Array.isArray(form.dmoInactivity.materials)?form.dmoInactivity.materials.length:0;
  assert(evidence<=2&&prices.length===2-evidence&&prices.every(p=>isRecord(p)&&typeof p.material==='string'&&
    /^\d{10}$/.test(p.material)&&typeof p.price==='string'&&/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(p.price)&&
    Number(p.price)>0&&p.unit==='IDR/TON'&&typeof p.reference==='string'&&p.reference.trim().length>0));
  assert(new Set(prices.map(p=>(p as Record<string,unknown>).material)).size===prices.length);
 }
 return {inputsSha256,captureSha256:sourceSha256,baselineAdjustmentSha256:baseline,adjustments:form.adjustments as DesktopMaster['adjustments']};
}

export function bindTbFormArtifacts(form:ReturnType<typeof readPublishableTbForm>,scope:TbJobScope,base:unknown,archive:unknown):FormArtifacts {
 if(!hash(base)||!hash(archive)||((scope.companyCode==='2000')!==(base===form.captureSha256))||
    (form.adjustments.length>0?archive===base:archive!==base))
  throw new AgentError('Identitas sumber atau Excel penyesuaian tidak sesuai.',409);
 return {protocol:1,inputsSha256:form.inputsSha256,captureSha256:form.captureSha256,baseWorkbookSha256:base,archiveWorkbookSha256:archive};
}

export function resolveTbFormPublication(input:{jobId:string;scope:TbJobScope;plan:DesktopMaster;live:DesktopMaster;summary:unknown;archiveSha256:string}){
 const {jobId,scope,plan,live,summary,archiveSha256}=input;
 if(isRecord(summary)&&['formRetry','form7000Retry','form7000Materialize','captureRecovery'].some(k=>Object.hasOwn(summary,k)))
  throw new AgentError('Hasil pemulihan Preview tidak dapat dipublikasikan.',409);
 const form=readPublishableTbForm(summary,jobId,scope,plan.revision);
 const saved=isRecord(summary)&&summary.formArtifacts;
 if(!isRecord(saved))throw new AgentError('Identitas arsip formulir belum ditetapkan.',409);
 const artifacts=bindTbFormArtifacts(form,scope,saved.baseWorkbookSha256,archiveSha256);
 assert(canon(artifacts)===canon(saved));
 const latest=desktopMasterHashes(live),pinned=desktopMasterHashes(plan);
 assert(canon(plan.scope)===canon(scope)&&canon(live.scope)===canon(scope)&&plan.revision===live.revision&&
   latest.mappingSha256===pinned.mappingSha256&&latest.adjustmentSha256===form.baselineAdjustmentSha256);
 const effective=desktopMasterHashes({...plan,adjustments:form.adjustments});
 return {artifacts,identity:{scope,sourceSha256:artifacts.baseWorkbookSha256,...effective}};
}

export function sameTbFormArtifacts(before:unknown,after:FormArtifacts){return canon(before)===canon(after);}
