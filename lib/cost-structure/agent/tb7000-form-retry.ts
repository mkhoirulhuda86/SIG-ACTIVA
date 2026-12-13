import {createHash} from 'node:crypto';
import {canonicalize} from './tb7000-form-resume';
import {matchesNoProductionGiScope,validateNoProductionGi,type NoProductionGiTrust} from './tb7000-no-production-gi';
import {parseTbJobScope} from './tb-protocol';

const record=(x:unknown):Record<string,unknown>|null=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null;
const canonical=(x:unknown)=>JSON.stringify(canonicalize(x));
const isExactScope=(x:unknown)=>{const s=parseTbJobScope(x);return !!s&&matchesNoProductionGiScope(s);};
export function validateTb7000FormRetry(plan:unknown,summary:unknown,pin:{
 jobId:string;sourceSha256:string;inputsSha256:string;trust:NoProductionGiTrust
}){
 const p=record(plan),s=record(summary),capture=record(s?.formCapture),form=record(s?.formResume);
 if(!p||!s||!capture||!form||p.needsForm!==true||!isExactScope(p.scope)||
    s.reason!=='SCRIPT_FAILED'||Object.hasOwn(s,'form7000Retry')||Object.hasOwn(s,'captureRecovery')||
    Object.hasOwn(p,'workbookRevision')||Object.hasOwn(p,'simulationMode')||Object.hasOwn(p,'formResume')||
    Object.hasOwn(form,'provenance')||Object.hasOwn(form,'dmoInactivity')||Object.hasOwn(capture,'dmoInactivity')||
    !isExactScope(form.scope)||form.protocol!==1||form.jobId!==pin.jobId||form.masterRevision!==p.revision||
    !Number.isSafeInteger(capture.capturedAt)||!Number.isSafeInteger(form.submittedAt)||
    Number(capture.capturedAt)<=0||Number(form.submittedAt)<Number(capture.capturedAt)||
    capture.sourceSha256!==pin.sourceSha256||form.sourceSha256!==pin.sourceSha256||form.inputsSha256!==pin.inputsSha256||
    canonical(capture.dmoNoProductionGi)!==canonical(form.dmoNoProductionGi))return false;
 const {inputsSha256:_,...signed}=form;
 if(createHash('sha256').update(canonical(signed)).digest('hex')!==pin.inputsSha256)return false;
 try{
   validateNoProductionGi(form.dmoNoProductionGi,{jobId:pin.jobId,scope:parseTbJobScope(form.scope)!,sourceSha256:pin.sourceSha256},pin.trust);
   return true;
 }catch{return false;}
}
