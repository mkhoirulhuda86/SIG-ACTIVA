import { sameDmoMaterial } from '../dmo/draft';
import { parseTbJobScope, type TbJobScope } from './tb-protocol';

const hex=/^[a-f0-9]{64}$/;
const hash=(v:unknown):v is string=>typeof v==='string'&&hex.test(v);
type Binding={jobId:string;scope:TbJobScope;sourceSha256:string};
function record(v:unknown,keys:readonly string[]) {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))return null;
  return v as Record<string,unknown>;
}

/** Validate native evidence from the authenticated device with an active matching
 * lease, or revalidate the persisted evidence. Never pass request form data. */
export function validateTb7000DmoInactivity(value:unknown,bound:Binding,expected:readonly string[],collector:string|undefined){
  const b=record(value,['protocol','jobId','scope','sourceSha256','collectorSha256','kob1Sha256','m1Sha256','materials']);
  if(!b||b.protocol!==1||b.jobId!==bound.jobId||b.sourceSha256!==bound.sourceSha256||
     !hash(collector)||b.collectorSha256!==collector||
     !hash(b.kob1Sha256)||b.kob1Sha256!==bound.sourceSha256||
     !hash(b.m1Sha256)||new Set([collector,b.kob1Sha256,b.m1Sha256]).size!==3)throw new Error('Bukti native DMO tidak valid.');
  const scope=parseTbJobScope(record(b.scope,['companyCode','fiscalYear','fiscalPeriod']));
  if(!scope||scope.companyCode!=='7000'||scope.companyCode!==bound.scope.companyCode||
     scope.fiscalYear!==bound.scope.fiscalYear||scope.fiscalPeriod!==bound.scope.fiscalPeriod)
    throw new Error('Bukti native DMO berbeda periode.');
  const permitted=new Set(expected.map(sameDmoMaterial));
  if(permitted.size!==2||!Array.isArray(b.materials)||b.materials.length<1||b.materials.length>2)
    throw new Error('Daftar bukti material DMO tidak valid.');
  const seen=new Set<string>();
  const materials=b.materials.map(value=>{
    const row=record(value,['material','kob1DetailRows','m1ExplicitRows','m1NonzeroRows']);
    if(!row||typeof row.material!=='string'||!/^\d{3}-\d{3}-\d{4}$/.test(row.material)||
       row.kob1DetailRows!==0||row.m1NonzeroRows!==0||typeof row.m1ExplicitRows!=='number'||
       !Number.isSafeInteger(row.m1ExplicitRows)||row.m1ExplicitRows<1||row.m1ExplicitRows>100000)
      throw new Error('Material DMO memerlukan bukti nol eksplisit dari M1 dan tidak ada baris KOB1.');
    const material=sameDmoMaterial(row.material);
    if(!permitted.has(material)||seen.has(material))throw new Error('Material bukti DMO tidak sesuai atau ganda.');
    seen.add(material);
    return {material:row.material,kob1DetailRows:0,m1ExplicitRows:row.m1ExplicitRows,m1NonzeroRows:0};
  }).sort((a,b)=>a.material.localeCompare(b.material));
  return {protocol:1 as const,jobId:bound.jobId,scope,sourceSha256:bound.sourceSha256,
    collectorSha256:collector,kob1Sha256:b.kob1Sha256,m1Sha256:b.m1Sha256,materials};
}
export type Tb7000DmoInactivity=ReturnType<typeof validateTb7000DmoInactivity>;
