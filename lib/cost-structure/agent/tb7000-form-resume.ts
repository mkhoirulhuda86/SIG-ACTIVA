import type {Tb7000ScopedNoProductionGi} from './tb7000-scoped-no-production-gi';
import { createHash } from 'node:crypto';
import { parseDmoDraft, sameDmoMaterial } from '../dmo/draft';
import type { DesktopMaster } from './desktop-workbook';
import type { TbJobScope } from './tb-protocol';
import { TB7000_SIMULATED_DMO,isTb7000SimulationScope } from './tb7000-simulation';
import type { Tb7000NoProductionGi } from './tb7000-no-production-gi';
import type { Tb7000DmoInactivity } from './tb7000-dmo-inactivity';

export function canonicalize(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonicalize);
  if(value&&typeof value==='object'){
    const record=value as Record<string,unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key=>[key,canonicalize(record[key])]));
  }
  return value;
}

const digest=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const scopeMatch=(a:TbJobScope,b:TbJobScope)=>a.companyCode===b.companyCode&&
  a.fiscalYear===b.fiscalYear&&a.fiscalPeriod===b.fiscalPeriod;
type Capture={jobId:string;scope:TbJobScope;sourceSha256:string;capturedAt:number};
type Form={dmo:unknown;giRule:unknown;giReference:unknown;submittedAt:number};

/** Run only after app authorization and locking the captured job. Master
 * adjustments must be loaded from that job's period, not the request body.
 * This is a validated snapshot, not an API, permission grant, or queue update. */
export function buildTb7000ResumeSnapshot(capture:Capture,master:DesktopMaster,form:Form,baselineAdjustmentSha256?:string, expectedMaterials?:readonly string[], inactivity?:Tb7000DmoInactivity,simulated=false,noProductionGi?:Tb7000NoProductionGi|Tb7000ScopedNoProductionGi){
  if(capture.scope.companyCode!=='7000'||!scopeMatch(capture.scope,master.scope)||
     !uuid.test(capture.jobId)||!digest.test(capture.sourceSha256)||
     !Number.isSafeInteger(capture.capturedAt)||capture.capturedAt<=0||
     !Number.isSafeInteger(form.submittedAt)||form.submittedAt<capture.capturedAt)
    throw new Error('Input harus terikat pada job SAP dan periode yang sama.');
  if(simulated&&(!isTb7000SimulationScope(capture.scope)||inactivity||noProductionGi))
    throw new Error('Simulasi tidak boleh mengubah bukti kuantitas SAP.');
  const coal=new Set(expectedMaterials?.map(sameDmoMaterial)??[]);
  if(coal.size!==2)throw new Error('Master material DMO pilot belum siap.');
  if(inactivity&&(inactivity.jobId!==capture.jobId||!scopeMatch(inactivity.scope,capture.scope)||
     inactivity.sourceSha256!==capture.sourceSha256))throw new Error('Bukti native DMO berbeda dari job SAP.');
  if(noProductionGi&&(inactivity||noProductionGi.jobId!==capture.jobId||!scopeMatch(noProductionGi.scope,capture.scope)||
     noProductionGi.sourceSha256!==capture.sourceSha256||form.giRule!=='NO_GI_CORRECTION'))
    throw new Error('Bukti GI produksi tidak boleh dicampur atau dipakai untuk koreksi GI.');
  const inactive=new Set(inactivity?.materials.map(entry=>sameDmoMaterial(entry.material))??
    (noProductionGi?[sameDmoMaterial(noProductionGi.material)]:[]));
  if([...inactive].some(m=>!coal.has(m)))throw new Error('Material inactive di luar master.');
  if(!Array.isArray(form.dmo)||form.dmo.length!==coal.size-inactive.size)
    throw new Error(inactivity||noProductionGi?'Isi harga DMO semua material aktif.':'Isi harga DMO kedua material.');
  const prices=form.dmo.map(parseDmoDraft);
  const keys=new Set<string>();
  const approved=prices.map(p=>{
    if(!p||p.sourceJobId!==capture.jobId||p.sourceSha256!==capture.sourceSha256)
      throw new Error('Bukti harga DMO bukan dari job SAP ini.');
    const material=sameDmoMaterial(p.material);
    if(!coal.has(material)||inactive.has(material)||keys.has(material))throw new Error('Material DMO tidak sesuai atau ganda.');
    keys.add(material);
    if(simulated&&!/^SIMULASI:\s+\S/i.test(p.reference))
      throw new Error('Harga asumsi wajib memakai referensi dengan awalan SIMULASI:.');
    return {material,price:p.priceIdrPerTon,unit:'IDR/TON' as const,reference:p.reference};
  }).sort((a,b)=>a.material.localeCompare(b.material));
  const reference=typeof form.giReference==='string'?form.giReference.trim():'';
  if((form.giRule!=='NO_GI_CORRECTION'&&form.giRule!=='LOW_NET_OF_MEDIUM_GI')||
     reference.length<5||reference.length>160||/[\u0000-\u001f\u007f]/.test(reference)||
     /^[=+@-]/.test(reference))
    throw new Error('Pilih aturan koreksi GI dan isi referensi.');
  const adjustments=master.adjustments.map(a=>{
    if(!a.targetActive||!Number.isSafeInteger(a.adjustmentId)||a.adjustmentId<1||
       !Number.isSafeInteger(a.natureId)||a.natureId<1||!Number.isSafeInteger(a.costGroupId)||a.costGroupId<1||
       !/^-?(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(a.amount))
      throw new Error('Penyesuaian tidak terikat pada kategori dan subgrup periode ini.');
    return {adjustmentId:a.adjustmentId,impactKind:a.impactKind,costGroupId:a.costGroupId,natureId:a.natureId,
      groupCode:a.groupCode,natureCode:a.natureCode,coaId:a.coaId,amount:a.amount,reason:a.reason,reference:a.reference,
      targetActive:a.targetActive,natureCalculationType:a.natureCalculationType};
  }).sort((a,b)=>a.adjustmentId-b.adjustmentId);
  if(new Set(adjustments.map(a=>a.adjustmentId)).size!==adjustments.length)
    throw new Error('Penyesuaian duplikat.');
  const snapshot={protocol:1 as const,jobId:capture.jobId,scope:capture.scope,sourceSha256:capture.sourceSha256,
    masterRevision:master.revision,submittedAt:form.submittedAt,
    ...(simulated?{provenance:TB7000_SIMULATED_DMO}:{}),
    ...(inactivity?{dmoInactivity:inactivity}:{}),
    ...(noProductionGi?{dmoNoProductionGi:noProductionGi}:{}),
    ...(baselineAdjustmentSha256&&digest.test(baselineAdjustmentSha256)?{baselineAdjustmentSha256}:{}),prices:approved,giCorrection:{rule:form.giRule,reference},adjustments};
  return {...snapshot,inputsSha256:createHash('sha256').update(JSON.stringify(canonicalize(snapshot))).digest('hex')};
}
