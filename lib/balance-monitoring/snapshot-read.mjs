import {randomUUID} from 'node:crypto';
import {decodePartition} from './archive-codec.mjs';
import {monthOffset,itemKey} from './snapshot-model.mjs';
import {HybridError} from './hybrid-upload.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(s,status=409)=>{throw new HybridError(s,status);};
const lock=async tx=>{await tx.$queryRaw`SELECT pg_advisory_xact_lock(190322611)::text`;};
const transaction=(db,fn)=>db.$transaction(async tx=>{await lock(tx);return fn(tx);},{timeout:20000,maxWait:10000});
const day=d=>d.toISOString().slice(0,10);
const descriptor=p=>({snapshotId:p.snapshotId,partNo:p.partNo,objectKey:p.objectKey,sheet:p.sheet,companyCode:p.companyCode,rowCount:p.rowCount,plainBytes:p.plainBytes,compressedBytes:p.compressedBytes,sha256:p.sha256,totals:p.controls.map(c=>({currency:c.currency,count:c.rowCount,signed:c.signed.toFixed(),gross:c.gross.toFixed()}))});
export function createSnapshotReader({db,storage,clock=()=>new Date(),leaseMs=360000}){
 if(!Number.isInteger(leaseMs)||leaseMs<1||leaseMs>360000)throw Error('Invalid lease duration');
 async function acquire(ids){if(!Array.isArray(ids)||!ids.length||ids.length>2||ids.some(id=>typeof id!=='string'||!UUID.test(id)))fail('Snapshot ID tidak valid',400);const unique=[...new Set(ids)];
  return transaction(db,async tx=>{const now=clock();await tx.balanceSnapshotReadLease.deleteMany({where:{expiresAt:{lte:now}}});const rows=await tx.balanceSnapshot.findMany({where:{id:{in:unique}},include:{monthly:true}});const latest=await tx.balanceSnapshotMonth.findFirst({orderBy:{month:'desc'}});const cutoff=latest?monthOffset(latest.month,-11):'';
   if(rows.length!==unique.length||rows.some(s=>s.state!=='READY'||!s.reconciled||!s.aggregateReady||!s.rawAvailable||s.purgePendingAt||!s.monthly||s.monthly.month<cutoff))fail('Raw snapshot tidak tersedia dalam retensi; pilih snapshot bulanan aktif',410);
   const expiresAt=new Date(+now+leaseMs),leases=rows.map(s=>({id:randomUUID(),snapshotId:s.id,expiresAt}));await tx.balanceSnapshotReadLease.createMany({data:leases});return {leases,rows,expiresAt};});
 }
 async function release(lease){await db.balanceSnapshotReadLease.deleteMany({where:{id:{in:lease.leases.map(l=>l.id)}}});}
 function check(lease,id){if(+lease.expiresAt<=+clock()||!lease.leases.some(l=>l.snapshotId===id))fail('Lease pembacaan berakhir',409);}
 async function* stream(lease,id,{companyCode}={}){check(lease,id);const snapshot=lease.rows.find(s=>s.id===id);const parts=await db.balanceArchivePart.findMany({where:{snapshotId:id,removedAt:null,...(companyCode?{companyCode}:{})},include:{controls:true},orderBy:{partNo:'asc'}});if(parts.some(p=>!p.storedAt))fail('Arsip belum lengkap');if(!companyCode&&parts.reduce((n,p)=>n+p.rowCount,0)!==snapshot.rowCount)fail('Jumlah partisi tidak cocok');
  for(let i=0;i<parts.length;i+=4){check(lease,id);const group=parts.slice(i,i+4).map(descriptor);const objects=await Promise.all(group.map(d=>storage.download(d.objectKey,d.compressedBytes)));check(lease,id);for(let j=0;j<group.length;j++)for(const row of decodePartition(objects[j],group[j]))yield row;}check(lease,id);
 }
 // Bounded random access by descriptor ID only; object paths are never provided by a browser.
 async function readParts(lease,id,partNos,{companyCode}={}){check(lease,id);if(!Array.isArray(partNos)||!partNos.length||partNos.length>4||new Set(partNos).size!==partNos.length||partNos.some(n=>!Number.isSafeInteger(n)||n<0||n>=1200))fail('Partisi tidak valid',400);const parts=await db.balanceArchivePart.findMany({where:{snapshotId:id,partNo:{in:partNos},removedAt:null,...(companyCode?{companyCode}:{})},include:{controls:true},orderBy:{partNo:'asc'}});if(parts.length!==partNos.length||parts.some(p=>!p.storedAt))fail('Partisi tidak tersedia',410);const desc=parts.map(descriptor),objects=await Promise.all(desc.map(d=>storage.download(d.objectKey,d.compressedBytes)));check(lease,id);return desc.flatMap((d,i)=>decodePartition(objects[i],d));}
 // A pending snapshot cannot acquire new readers. Existing readers keep the immutable objects until expiry/release.
 // Only READY superseded/expired snapshots are eligible, never in-flight/cancelled staging reservations.
 async function purge({limit=16}={}){if(!Number.isInteger(limit)||limit<1||limit>32)fail('Batas cleanup 1–32',400);
  const claim=await transaction(db,async tx=>{const now=clock();await tx.balanceSnapshotReadLease.deleteMany({where:{expiresAt:{lte:now}}});const latest=await tx.balanceSnapshotMonth.findFirst({orderBy:{month:'desc'}});if(!latest)return null;const cutoff=monthOffset(latest.month,-11);const rows=await tx.balanceSnapshot.findMany({where:{state:'READY',reconciled:true,aggregateReady:true,purgePendingAt:{not:null}},include:{monthly:true},orderBy:{purgePendingAt:'asc'},take:100});
   for(const s of rows){if(s.monthly&&s.monthly.month>=cutoff)continue;if(await tx.balanceSnapshotReadLease.count({where:{snapshotId:s.id,expiresAt:{gt:now}}}))continue;await tx.balanceSnapshot.update({where:{id:s.id},data:{rawAvailable:false}});const parts=await tx.balanceArchivePart.findMany({where:{snapshotId:s.id,removedAt:null},orderBy:{partNo:'asc'},take:limit});return {id:s.id,parts};}return null;
  });if(!claim)return {snapshotId:null,removed:0,complete:true};let removed=0;
  for(const p of claim.parts){await storage.remove(p.objectKey);await db.balanceArchivePart.updateMany({where:{snapshotId:p.snapshotId,partNo:p.partNo,removedAt:null},data:{removedAt:clock()}});removed++;}
  const complete=await transaction(db,async tx=>{const n=await tx.balanceArchivePart.count({where:{snapshotId:claim.id,removedAt:null}});if(n===0)await tx.balanceSnapshot.update({where:{id:claim.id},data:{purgePendingAt:null}});return n===0;});return {snapshotId:claim.id,removed,complete};
 }
 return {acquire,release,stream,readParts,purge};
}
