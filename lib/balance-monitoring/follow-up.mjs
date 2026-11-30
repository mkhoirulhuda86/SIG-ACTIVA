import {createHash} from 'node:crypto';
import {HybridError} from './hybrid-upload.mjs';
const fail=(message,status=400)=>{throw new HybridError(message,status);};
const fields=['pic','reasonLo','actionLo','reasonAb','actionAb'];
export function normalizeFollowUp(input){
 if(!input||typeof input.category!=='string'||!input.category.trim()||input.category.length>250||/[\u0000-\u001f]/.test(input.category)||input.category.trim()==='TOTAL')fail('Kategori tidak valid');
 if(input.revision!==null&&(!Number.isSafeInteger(input.revision)||input.revision<1))fail('Revisi tidak valid');
 const result={category:input.category.trim(),revision:input.revision};for(const k of fields){const v=input[k];if(typeof v!=='string'||v.length>(k==='pic'?150:2000)||v.includes('\u0000'))fail('Catatan tidak valid');result[k]=v.trim();}
 return result;
}
export async function saveFollowUp(db,input,uid){
 const {category,revision,...values}=normalizeFollowUp(input);
 return db.$transaction(async tx=>{
  // Serialize just note saves, not expensive raw reads/imports.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(190322612)::text`;
  const old=await tx.balanceFollowUp.findUnique({where:{category}});
  if((old?.revision??null)!==revision)fail('Catatan sudah berubah; refresh report',409);
  const data={...values,updatedBy:uid,updatedAt:new Date(),revision:(revision??0)+1};
  const next=old?await tx.balanceFollowUp.update({where:{category},data}):await tx.balanceFollowUp.create({data:{category,...data}});
  const audit=r=>r?{category:r.category,...Object.fromEntries(fields.map(k=>[k,r[k]])),revision:r.revision}:null;
  await tx.balanceMasterAudit.create({data:{kind:'follow-up',code:createHash('sha256').update(category).digest('hex'),...(old?{before:audit(old)}:{}),after:audit(next),actorId:uid}});
  return next;
 },{timeout:10000,maxWait:5000});
}
