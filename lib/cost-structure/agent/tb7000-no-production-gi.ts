import { parseTbJobScope, type TbJobScope } from './tb-protocol';
const hex=/^[a-f0-9]{64}$/;
const hash=(v:unknown):v is string=>typeof v==='string'&&hex.test(v);
type Binding={jobId:string;scope:TbJobScope;sourceSha256:string};
export type NoProductionGiTrust={collectorSha256:string;material:string};
export const matchesNoProductionGiScope=(s:TbJobScope)=>s.companyCode==='7000'&&s.fiscalYear===2026&&s.fiscalPeriod===10;
function record(v:unknown,keys:readonly string[]) {
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))return null;
 return v as Record<string,unknown>;
}
const count=(n:unknown,max:number):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=max;
export function supportsNoProductionGi(body:Record<string,unknown>,scope:TbJobScope,trust:NoProductionGiTrust|undefined){
 if(!trust||!matchesNoProductionGiScope(scope)||body.tb7000NoProductionGiCapable!==true||
    body.dmoCollectorSha256!==trust.collectorSha256||!Array.isArray(body.tbFormResumeSupportedPeriods))return false;
 return body.tbFormResumeSupportedPeriods.some(entry=>{
   const s=parseTbJobScope(entry);
   return s&&matchesNoProductionGiScope(s);
 });
}

/** This attests no GI to production orders in the approved scope, not inactive stock. */
export function validateNoProductionGi(value:unknown,bound:Binding,trust:NoProductionGiTrust|undefined){
 const proof=record(value,['protocol','jobId','scope','sourceSha256','collectorSha256','kob1Sha256','m1Sha256','mb51Sha256',
  'material','plant','postingFrom','postingTo','movementSelection','selectionVerified','exportComplete','kob1DetailRows',
  'm1NonzeroRows','m1ExplicitRows','mb51NativeRows','rows']);
 const scope=parseTbJobScope(proof&&record(proof.scope,['companyCode','fiscalYear','fiscalPeriod']));
 if(!proof||!trust||!scope||!matchesNoProductionGiScope(scope)||!matchesNoProductionGiScope(bound.scope)||
    proof.protocol!==1||proof.jobId!==bound.jobId||proof.sourceSha256!==bound.sourceSha256||
    !hash(proof.kob1Sha256)||proof.kob1Sha256!==bound.sourceSha256||
    !hash(proof.m1Sha256)||!hash(proof.mb51Sha256)||
    !hash(proof.collectorSha256)||proof.collectorSha256!==trust.collectorSha256||
    new Set([proof.collectorSha256,proof.kob1Sha256,proof.m1Sha256,proof.mb51Sha256]).size!==4||
    typeof proof.material!=='string'||proof.material!==trust.material||!/^\d{3}-\d{3}-\d{4}$/.test(proof.material)||
    proof.plant!=='7702'||proof.postingFrom!=='2026-10-01'||proof.postingTo!=='2026-10-31'||
    proof.movementSelection!=='ALL'||proof.selectionVerified!==true||proof.exportComplete!==true||
    proof.kob1DetailRows!==0||proof.m1NonzeroRows!==0||!count(proof.m1ExplicitRows,100000)||
    !count(proof.mb51NativeRows,300)||!Array.isArray(proof.rows)||proof.rows.length!==proof.mb51NativeRows)
   throw new Error('Bukti MB51/KOB1 produksi tidak lengkap atau berbeda lingkup.');
 const seen=new Set<string>();
 const rows=proof.rows.map(value=>{
   const row=record(value,['rowSha256','material','plant','postingDate','movementType']);
   if(!row||!hash(row.rowSha256)||seen.has(row.rowSha256)||row.material!==proof.material||row.plant!==proof.plant||
      typeof row.postingDate!=='string'||!/^2026-10-(?:0[1-9]|[12][0-9]|3[01])$/.test(row.postingDate)||
      typeof row.movementType!=='string'||!/^\d{3}$/.test(row.movementType)||row.movementType==='261'||row.movementType==='262')
     throw new Error('Bukti MB51 mengandung pergerakan GI atau baris di luar lingkup.');
   seen.add(row.rowSha256);
   return {rowSha256:row.rowSha256,material:trust.material,plant:'7702' as const,postingDate:row.postingDate,movementType:row.movementType};
 }).sort((a,b)=>a.rowSha256.localeCompare(b.rowSha256));
 return {protocol:1 as const,jobId:bound.jobId,scope,sourceSha256:bound.sourceSha256,collectorSha256:trust.collectorSha256,
   kob1Sha256:proof.kob1Sha256,m1Sha256:proof.m1Sha256,mb51Sha256:proof.mb51Sha256,material:trust.material,
   plant:'7702' as const,postingFrom:'2026-10-01',postingTo:'2026-10-31',movementSelection:'ALL' as const,
   selectionVerified:true,exportComplete:true,kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:proof.m1ExplicitRows,
   mb51NativeRows:proof.mb51NativeRows,rows};
}
export type Tb7000NoProductionGi=ReturnType<typeof validateNoProductionGi>;
