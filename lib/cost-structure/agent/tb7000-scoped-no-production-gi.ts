import {parseTbJobScope,type TbJobScope} from './tb-protocol';
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=(p:unknown):p is string=>typeof p==='string'&&hex.test(p);
const count=(p:unknown,max:number):p is number=>typeof p==='number'&&Number.isSafeInteger(p)&&p>0&&p<=max;
const record=(v:unknown,keys:readonly string[])=>v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))?v as Record<string,unknown>:null;
const equal=(a:TbJobScope,b:TbJobScope)=>a.companyCode===b.companyCode&&a.fiscalYear===b.fiscalYear&&a.fiscalPeriod===b.fiscalPeriod;
const iso=(v:Date)=>v.toISOString().slice(0,10);

export type ScopedNoProductionGiTrust={scope:TbJobScope;collectorSha256:string;material:string;plant:string};

export function supportsScopedNoProductionGi(body:Record<string,unknown>,scope:TbJobScope,trust:ScopedNoProductionGiTrust|undefined){
 if(!trust||!equal(scope,trust.scope)||body.tb7000ScopedFormCapable!==true||body.tbFormResumeCapable!==true||
    body.tb7000ScopedNoProductionGiCapable!==true||body.dmoCollectorSha256!==trust.collectorSha256||
    !Array.isArray(body.tbFormResumeSupportedPeriods))return false;
 return body.tbFormResumeSupportedPeriods.some(entry=>{const exact=parseTbJobScope(entry);return exact&&equal(exact,scope);});
}

/** Strict all-movements proof. It proves no GI to production, never that
 * Medium has no stock/financial activity. A silent/empty report is not proof. */
export function validateScopedNoProductionGi(value:unknown,bound:{jobId:string;scope:TbJobScope;sourceSha256:string},trust?:ScopedNoProductionGiTrust){
 const fields=['protocol','jobId','scope','sourceSha256','collectorSha256','kob1Sha256','m1Sha256','mb51Sha256',
   'material','plant','postingFrom','postingTo','movementSelection','selectionVerified','exportComplete','kob1DetailRows',
   'm1NonzeroRows','m1ExplicitRows','mb51NativeRows','rows'];
 const p=record(value,fields), scope=parseTbJobScope(p?.scope);
 if(!p||!scope||scope.companyCode!=='7000'||!trust||!equal(scope,bound.scope)||!equal(scope,trust.scope)||
    !uuid.test(bound.jobId)||p.protocol!==1||p.jobId!==bound.jobId||
    !hash(p.sourceSha256)||p.sourceSha256!==bound.sourceSha256||p.kob1Sha256!==bound.sourceSha256||
    !hash(p.m1Sha256)||!hash(p.mb51Sha256)||!hash(p.collectorSha256)||p.collectorSha256!==trust.collectorSha256||
    new Set([p.collectorSha256,p.kob1Sha256,p.m1Sha256,p.mb51Sha256]).size!==4||
    p.material!==trust.material||!/^\d{3}-\d{3}-\d{4}$/.test(trust.material)||p.plant!==trust.plant||!/^\d{4}$/.test(trust.plant)||
    p.movementSelection!=='ALL'||p.selectionVerified!==true||p.exportComplete!==true||p.kob1DetailRows!==0||p.m1NonzeroRows!==0||
    !count(p.m1ExplicitRows,100000)||!count(p.mb51NativeRows,300)||!Array.isArray(p.rows)||p.rows.length!==p.mb51NativeRows)
   throw new Error('Bukti MB51/KOB1 produksi tidak lengkap atau berbeda lingkup.');
 const postingFrom=iso(new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod-1,1)));
 const postingTo=iso(new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod,0)));
 if(p.postingFrom!==postingFrom||p.postingTo!==postingTo)throw new Error('Rentang MB51 bukan periode job.');
 const seen=new Set<string>();
 const rows=p.rows.map(entry=>{
   const row=record(entry,['rowSha256','material','plant','postingDate','movementType']);
   if(!row||!hash(row.rowSha256)||seen.has(row.rowSha256)||row.material!==trust.material||row.plant!==trust.plant||
      typeof row.postingDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.postingDate)||
      row.postingDate<postingFrom||row.postingDate>postingTo||
      typeof row.movementType!=='string'||!/^\d{3}$/.test(row.movementType)||['261','262'].includes(row.movementType))
     throw new Error('Bukti MB51 mengandung pergerakan GI, duplikat, atau baris di luar lingkup.');
   seen.add(row.rowSha256);
   return {rowSha256:row.rowSha256,material:trust.material,plant:trust.plant,postingDate:row.postingDate,movementType:row.movementType};
 }).sort((a,b)=>a.rowSha256.localeCompare(b.rowSha256));
 return {protocol:1 as const,jobId:bound.jobId,scope,sourceSha256:bound.sourceSha256,collectorSha256:trust.collectorSha256,
   kob1Sha256:p.kob1Sha256,m1Sha256:p.m1Sha256,mb51Sha256:p.mb51Sha256,material:trust.material,
   plant:trust.plant,postingFrom,postingTo,movementSelection:'ALL' as const,selectionVerified:true,exportComplete:true,
   kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:p.m1ExplicitRows,mb51NativeRows:p.mb51NativeRows,rows};
}
export type Tb7000ScopedNoProductionGi=ReturnType<typeof validateScopedNoProductionGi>;
