import { createHash } from 'node:crypto';
import type { DesktopMaster } from './desktop-workbook';
import type { TbJobScope } from './tb-protocol';
import { appendScopedTbFormAdjustment } from './tb7000-form-adjustment';

type Capture={jobId:string;scope:TbJobScope;sourceSha256:string;capturedAt:number};
const sha256=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function tb2000FormAdjustmentTargets(master:DesktopMaster){
  if(master.scope.companyCode!=='2000')return [];
  return master.natures.filter(n=>n.active&&n.calculationType==='MAPPED'&&['ADUM','PASAR'].includes(n.groupCode)&&/^N0[1-9]$/.test(n.natureCode))
    .map(n=>({groupId:n.costGroupId,natureId:n.natureId,groupName:n.groupLabel||n.groupCode,
      natureName:n.natureLabel||n.natureCode}));
}

function canonical(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonical);
  if(!value||typeof value!=='object')return value;
  const input=value as Record<string,unknown>;
  return Object.fromEntries(Object.keys(input).sort().map(k=>[k,canonical(input[k])]));
}

/** Produce immutable job-only input for the existing WAITING_FORM lifecycle.
 * Authorization/revocation, locking and feature gating belong to the caller.
 * Does not enable a 2000 worker or make adjustments in the native Adib sheets. */
export function buildTb2000ResumeSnapshot(capture:Capture,master:DesktopMaster,
  body:Record<string,unknown>,submittedAt:number,baselineAdjustmentSha256:string){
  const {scope}=capture;
  if(scope.companyCode!=='2000'||master.scope.companyCode!=='2000'||
     master.scope.fiscalYear!==scope.fiscalYear||master.scope.fiscalPeriod!==scope.fiscalPeriod||
     !Number.isSafeInteger(scope.fiscalYear)||scope.fiscalYear<2000||scope.fiscalYear>2100||
     !Number.isSafeInteger(scope.fiscalPeriod)||scope.fiscalPeriod<2||scope.fiscalPeriod>12||
     !uuid.test(capture.jobId)||!sha256.test(capture.sourceSha256)||!sha256.test(baselineAdjustmentSha256)||
     !Number.isSafeInteger(capture.capturedAt)||capture.capturedAt<=0||
     !Number.isSafeInteger(submittedAt)||submittedAt<capture.capturedAt)
    throw new Error('Input harus terikat pada job SAP dan periode yang sama.');
  if(Object.keys(body).some(key=>key!=='jobAdjustment'))
    throw new Error('TB 2000 hanya menerima penyesuaian kategori/subgrup, tanpa DMO atau GI.');
  const {adjustments}=appendScopedTbFormAdjustment(master,body.jobAdjustment,tb2000FormAdjustmentTargets(master));
  const payload=adjustments.map(a=>{
    if(!a.targetActive||!Number.isSafeInteger(a.adjustmentId)||a.adjustmentId<1||
       !Number.isSafeInteger(a.natureId)||a.natureId<1||!Number.isSafeInteger(a.costGroupId)||a.costGroupId<1||
       !/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(a.amount))
      throw new Error('Penyesuaian tidak terikat pada kategori dan subgrup periode ini.');
    const {adjustmentId,impactKind,costGroupId,natureId,groupCode,natureCode,coaId,amount,
      reason,reference,targetActive,natureCalculationType}=a;
    return {adjustmentId,impactKind,costGroupId,natureId,groupCode,natureCode,coaId,amount,
      reason,reference,targetActive,natureCalculationType};
  }).sort((a,b)=>a.adjustmentId-b.adjustmentId);
  if(new Set(payload.map(a=>a.adjustmentId)).size!==payload.length)throw new Error('Penyesuaian duplikat.');
  const envelope={protocol:1 as const,jobId:capture.jobId,scope,sourceSha256:capture.sourceSha256,
    masterRevision:master.revision,submittedAt,baselineAdjustmentSha256,adjustments:payload};
  return {...envelope,inputsSha256:createHash('sha256').update(JSON.stringify(canonical(envelope))).digest('hex')};
}
