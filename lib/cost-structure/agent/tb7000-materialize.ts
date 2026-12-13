import {desktopMasterHashes,type DesktopMaster} from './desktop-workbook';
import {canonicalize} from './tb7000-form-resume';
import {tb7000FormRetryPin} from './tb7000-form-pilot';
import {validateTb7000FormRetry} from './tb7000-form-retry';

const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const canon=(v:unknown)=>JSON.stringify(canonicalize(v));

export function tb7000MaterializePin(env:Record<string,string|undefined>=process.env){
 const pin=tb7000FormRetryPin(env);
 const beforeMappingSha256=env.COST_TB7000_MATERIALIZE_PRIOR_MAPPING_SHA256;
 const mappingSha256=env.COST_TB7000_MATERIALIZE_APPROVED_MAPPING_SHA256;
 const baseWorkbookSha256=env.COST_TB7000_MATERIALIZE_BASE_WORKBOOK_SHA256;
 return pin?.config.noProductionGi&&hash(beforeMappingSha256)&&hash(mappingSha256)&&hash(baseWorkbookSha256)&&
   new Set([beforeMappingSha256,mappingSha256,baseWorkbookSha256,pin.sourceSha256,pin.inputsSha256]).size===5?
   {...pin,beforeMappingSha256,mappingSha256,baseWorkbookSha256,trust:pin.config.noProductionGi}:null;
}
export type Tb7000MaterializePin=NonNullable<ReturnType<typeof tb7000MaterializePin>>;
type ProofFields=Pick<Tb7000MaterializePin,'sourceSha256'|'inputsSha256'|'baseWorkbookSha256'|'beforeMappingSha256'|'mappingSha256'>;
export function materializeProof(pin:ProofFields){return {
 sourceSha256:pin.sourceSha256,inputsSha256:pin.inputsSha256,baseWorkbookSha256:pin.baseWorkbookSha256,
 beforeMappingSha256:pin.beforeMappingSha256,mappingSha256:pin.mappingSha256
};}
export function matchesMaterializeProof(a:unknown,pin:ProofFields){
 const bound=materializeProof(pin);return object(a)&&Object.entries(bound).every(([k,v])=>a[k]===v);
}
const unique=<T>(rows:T[],key:(x:T)=>string|number)=>new Set(rows.map(key)).size===rows.length;
const kept=<T extends {id:number}>(before:T[],after:T[])=>{
 const byId=new Map(after.map(v=>[v.id,canon(v)]));
 return unique(before,x=>x.id)&&unique(after,x=>x.id)&&before.every(v=>byId.get(v.id)===canon(v));
};
/** The Stage operator binds the exact private additive diff by hash; this also
 * rejects changed existing rows, changed period/baseline, or effective key collisions. */
export function buildTb7000MaterializePlan(input:{plan:unknown;summary:unknown;current:DesktopMaster;pin:Tb7000MaterializePin;actor:number}){
 const {plan,summary,current,pin,actor}=input;
 if(!object(plan)||!object(summary)||summary.reason!=='INVALID_OUTPUT'||
    ['form7000Materialize','formRetry','archiveDigest','workbook','comparison','comparisonDecision'].some(k=>Object.hasOwn(summary,k)))return null;
 const audit=summary.form7000Retry;
 if(!object(audit)||audit.reason!=='SCRIPT_FAILED'||audit.actorId!==actor||
    audit.sourceSha256!==pin.sourceSha256||audit.inputsSha256!==pin.inputsSha256||
    typeof audit.retryAt!=='string'||!Number.isFinite(Date.parse(audit.retryAt)))return null;
 // Reuse the original validation against the retained capture/form without
 // changing persisted audit fields or treating the second failure as a first retry.
 const {form7000Retry:_,...unchanged}=summary;
 if(!validateTb7000FormRetry(plan,{...unchanged,reason:'SCRIPT_FAILED'},pin))return null;
 if(!Array.isArray(plan.mappings)||!Array.isArray(plan.coaDirectory)||
    !Array.isArray(plan.natures)||!Array.isArray(plan.adjustments)||!object(summary.formResume))return null;
 const before=plan as unknown as DesktopMaster;
 if(canon(before.scope)!==canon(current.scope)||before.revision!==current.revision||canon(before.natures)!==canon(current.natures))return null;
 const prior=desktopMasterHashes(before),after=desktopMasterHashes(current);
 if(prior.mappingSha256!==pin.beforeMappingSha256||after.mappingSha256!==pin.mappingSha256||
    prior.adjustmentSha256!==after.adjustmentSha256||after.adjustmentSha256!==summary.formResume.baselineAdjustmentSha256||
    !kept(before.mappings,current.mappings)||!kept(before.coaDirectory,current.coaDirectory)||
    !unique(current.coaDirectory,x=>x.code))return null;
 const effectiveKey=(x:DesktopMaster['mappings'][number])=>x.sourceLogicalCode+':'+x.coaId;
 const oldIds=new Set(before.mappings.map(x=>x.id)), additions=current.mappings.filter(x=>!oldIds.has(x.id));
 const knownCoa=new Set(current.coaDirectory.map(x=>x.id));
 if(additions.length!==2||current.coaDirectory.length!==before.coaDirectory.length||
    additions.some(a=>!knownCoa.has(a.coaId)||current.mappings.filter(m=>effectiveKey(a)===effectiveKey(m)).length!==1)||
    additions.filter(x=>x.sourceLogicalCode==='CC_ADUM'&&x.mappingAction==='INCLUDE'&&x.targetActive&&x.groupCode==='ADUM'&&x.natureCode==='N07').length!==1||
    additions.filter(x=>x.sourceLogicalCode==='CC_PROD'&&x.mappingAction==='EXCLUDE').length!==1)return null;
 return {...plan,mappings:current.mappings,coaDirectory:current.coaDirectory};
}

/** Re-derive the same candidate during every authorized lease stage. Never
 * persist the overlay in compactPlan or substitute the original signed form. */
export function deriveTb7000MaterializePlan(input:{plan:unknown;summary:unknown;current:DesktopMaster;pin:Tb7000MaterializePin;actor:number}){
 const {summary,pin,actor}=input;
 if(!object(summary))return null;
 const {form7000Materialize:marker,...unchanged}=summary;
 if(!object(marker)||marker.actorId!==actor||!matchesMaterializeProof(marker,pin)||
    typeof marker.queuedAt!=='string'||!Number.isFinite(Date.parse(marker.queuedAt))||
    typeof marker.previousFailureAt!=='string'||!Number.isFinite(Date.parse(marker.previousFailureAt)))return null;
 // Archive metadata after prepare is expected; the dedicated upload/complete
 // logic still independently verifies the exact digest and stored object.
 const {archiveDigest,workbook,comparison,comparisonDecision,...authorization}=unchanged;
 return buildTb7000MaterializePlan({...input,summary:{...authorization,reason:'INVALID_OUTPUT'}});
}
