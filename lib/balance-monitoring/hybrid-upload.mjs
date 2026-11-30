// Server lifecycle. Raw rows exist only in bounded request memory and private CSV/gzip objects.
import {createHash,randomUUID} from 'node:crypto';
import {encodePartition,decodePartition,ARCHIVE_FIELDS} from './archive-codec.mjs';
import {createSnapshotVerifier} from './snapshot-verifier.mjs';
import {buildMembershipParts} from './membership-index.mjs';
import {amountUnits,decimal,isoDay,coverageKey,monthKey,monthOffset} from './snapshot-model.mjs';
const SHEETS=['AR','OR','AP','Advance','OP ThirdPar','OP RelPar','GRIR','Accrual'];
const MiB=1048576,UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hash=v=>createHash('sha256').update(v).digest('hex');
const day=v=>new Date(isoDay(v)+'T00:00:00Z');const date=v=>v.toISOString().slice(0,10);
const text=(v,n)=>typeof v==='string'&&v===v.trim()&&v.length>0&&v.length<=n&&!/[\u0000-\u001f]/.test(v);
export class HybridError extends Error{constructor(message,status=400){super(message);this.status=status;}}
const require=(v,message,status=400)=>{if(!v)throw new HybridError(message,status);};
const idOf=id=>{require(typeof id==='string'&&UUID.test(id),'Snapshot ID tidak valid');return id;};
const sorted=(a,keys)=>a.sort((x,y)=>keys.map(k=>String(x[k])).join('\u001f').localeCompare(keys.map(k=>String(y[k])).join('\u001f')));
export function normalizeHybridManifest(v){
 require(v?.complete===true&&Array.isArray(v.scopes)&&Array.isArray(v.controls),'Konfirmasi cakupan lengkap wajib');require(v.scopes.length>0&&v.scopes.length<=800&&v.controls.length<=4000,'Cakupan terlalu besar');
 const scopes=sorted(v.scopes.map(s=>{require(s&&SHEETS.includes(s.sheet)&&text(s.companyCode,20)&&Number.isSafeInteger(s.count)&&s.count>=0&&s.count<=1000000,'Scope tidak valid');return {sheet:s.sheet,companyCode:s.companyCode,count:s.count};}),['sheet','companyCode']);
 const companies=[...new Set(scopes.map(s=>s.companyCode))];require(companies.length<=100&&scopes.length===companies.length*SHEETS.length&&SHEETS.every(sheet=>companies.every(companyCode=>scopes.some(s=>s.sheet===sheet&&s.companyCode===companyCode))),'Semua 8 sheet dan company harus dikonfirmasi, termasuk scope nol');
 let coverage;try{coverage=coverageKey({complete:true,scopes});}catch{throw new HybridError('Scope duplikat/tidak valid');}
 const rowCount=scopes.reduce((n,s)=>n+s.count,0);require(rowCount<=1000000,'Maksimum satu juta baris');
 const controls=sorted(v.controls.map(c=>{require(c&&SHEETS.includes(c.sheet)&&text(c.companyCode,20)&&text(c.currency,10)&&Number.isSafeInteger(c.count)&&c.count>0,'Control tidak valid');try{return {sheet:c.sheet,companyCode:c.companyCode,currency:c.currency,count:c.count,signed:decimal(amountUnits(c.signed)),gross:decimal(amountUnits(c.gross))};}catch{throw new HybridError('Nominal control tidak valid');}}),['sheet','companyCode','currency']);
 // Constructor independently checks every count, gross and currency declaration.
 try{createSnapshotVerifier({snapshotId:'00000000-0000-4000-8000-000000000000',asOf:'2000-01-01',manifest:{complete:true,scopes},expectedControls:controls});}catch{throw new HybridError('Control jumlah/nominal tidak cocok dengan scope');}
 return {scopes,controls,rowCount,coverageHash:hash(coverage),manifestHash:hash(JSON.stringify({scopes,controls}))};
}
const lock=async tx=>{await tx.$queryRaw`SELECT pg_advisory_xact_lock(190322611)::text`;};
const transaction=(db,fn)=>db.$transaction(async tx=>{await lock(tx);return fn(tx);},{timeout:60000,maxWait:10000});
const lookup=async(tx,id,uid)=>{const s=await tx.balanceSnapshot.findUnique({where:{id}});require(s&&s.ownerId===uid,'Snapshot tidak ditemukan',404);return s;};
const toDescriptor=p=>({snapshotId:p.snapshotId,partNo:p.partNo,objectKey:p.objectKey,sheet:p.sheet,companyCode:p.companyCode,rowCount:p.rowCount,plainBytes:p.plainBytes,compressedBytes:p.compressedBytes,sha256:p.sha256,totals:p.controls.map(c=>({currency:c.currency,count:c.rowCount,signed:c.signed.toFixed(),gross:c.gross.toFixed()}))});
const stateReply=s=>({id:s.id,state:s.state,rowCount:s.rowCount,uniqueItems:s.uniqueItems,compressedBytes:Number(s.compressedBytes),asOf:date(s.asOf),revision:s.revision,rawAvailable:s.rawAvailable});
export function createHybridUpload({db,storage,moduleBudget=300*MiB,snapshotBudget=30*MiB,databaseBudget=350*MiB,leaseMs=360000,clock=()=>new Date()}){
 async function start(v,uid){const id=idOf(v.requestId);let asOf;try{asOf=day(v.asOf);}catch{throw new HybridError('Tanggal snapshot tidak valid');}require(asOf<=clock(),'Tanggal snapshot di masa depan');require(text(v.sourceName,255),'Nama sumber tidak valid');const m=normalizeHybridManifest(v.manifest);
  await storage.assertPrivate();return transaction(db,async tx=>{
   const old=await tx.balanceSnapshot.findUnique({where:{id}});if(old){require(old.ownerId===uid,'Snapshot tidak ditemukan',404);require(old.manifestHash===m.manifestHash&&+old.asOf===+asOf&&old.sourceName===v.sourceName,'Request ID berbeda manifest',409);return stateReply(old);}
   require(!await tx.balanceSnapshot.findFirst({where:{state:{in:['STAGING','FINALIZING']}},select:{id:true}}),'Import lain masih aktif; selesaikan atau batalkan dahulu',409);
   const latest=await tx.balanceSnapshot.findFirst({where:{state:'READY'},orderBy:[{asOf:'desc'},{revision:'desc'}]});
   require(!latest||latest.coverageHash===m.coverageHash,'Cakupan berbeda dari snapshot sebelumnya; perlu review admin, movement diblokir',409);
   require(!latest||monthKey(v.asOf)>=monthOffset(monthKey(date(latest.asOf)),-11),'Snapshot di luar retensi 12 bulan',409);
   const [size]=await tx.$queryRaw`SELECT pg_database_size(current_database()) AS bytes`;require(Number(size.bytes)<databaseBudget,'Kapasitas database mendekati batas aman',409);
   const used=await tx.balanceArchivePart.aggregate({where:{removedAt:null},_sum:{compressedBytes:true}});require(Number(used._sum.compressedBytes??0)+snapshotBudget<=moduleBudget,'Cadangan kapasitas arsip tidak cukup',409);
   const last=await tx.balanceSnapshot.findFirst({where:{asOf},orderBy:{revision:'desc'},select:{revision:true}});
   const s=await tx.balanceSnapshot.create({data:{id,asOf,revision:(last?.revision??0)+1,sourceName:v.sourceName,ownerId:uid,coverageHash:m.coverageHash,manifestHash:m.manifestHash}});
   await tx.balanceSnapshotScope.createMany({data:m.scopes.map(c=>({snapshotId:id,sheet:c.sheet,companyCode:c.companyCode,expectedRows:c.count}))});
   if(m.controls.length)await tx.balanceSnapshotScopeControl.createMany({data:m.controls.map(c=>({snapshotId:id,sheet:c.sheet,companyCode:c.companyCode,currency:c.currency,expectedRows:c.count,expectedSigned:c.signed,expectedGross:c.gross}))});return stateReply(s);
  });
 }
 async function part(v,uid){const id=idOf(v.id);require(Number.isSafeInteger(v.partNo)&&v.partNo>=0&&v.partNo<1200&&Array.isArray(v.rows)&&v.rows.length>0&&v.rows.length<=5000,'Partisi tidak valid');
  let archive;try{const rows=v.rows.map(r=>{if(!r||typeof r!=='object')throw Error('row');for(const k of ARCHIVE_FIELDS){const a=r[k];if(k==='sourceRow'? !Number.isSafeInteger(a):!(typeof a==='string'||a===null))throw Error('field');}return r;});archive=encodePartition(rows,{snapshotId:id,partNo:v.partNo});}catch{throw new HybridError('Data partisi tidak valid');}
  const {bytes,descriptor:d}=archive;
  const reservation=await transaction(db,async tx=>{const s=await lookup(tx,id,uid);const old=await tx.balanceArchivePart.findUnique({where:{snapshotId_partNo:{snapshotId:id,partNo:d.partNo}}});if(old){require(old.sha256===d.sha256&&old.rowCount===d.rowCount,'Partisi telah digunakan dengan isi berbeda',409);if(old.storedAt)return {done:true};}
   require(s.state==='STAGING','Snapshot tidak bisa diubah',409);if(old)return {done:false};
   const scope=await tx.balanceSnapshotScope.findUnique({where:{snapshotId_sheet_companyCode:{snapshotId:id,sheet:d.sheet,companyCode:d.companyCode}}});require(scope,'Partisi di luar cakupan',409);
   const scoped=await tx.balanceArchivePart.aggregate({where:{snapshotId:id,sheet:d.sheet,companyCode:d.companyCode},_sum:{rowCount:true}});require((scoped._sum.rowCount??0)+d.rowCount<=scope.expectedRows,'Jumlah scope melebihi manifest',409);
   const used=await tx.balanceArchivePart.aggregate({where:{snapshotId:id},_sum:{compressedBytes:true}});require((used._sum.compressedBytes??0)+d.compressedBytes<=snapshotBudget,'Batas ukuran snapshot terlampaui',409);
   const {totals,...data}=d;await tx.balanceArchivePart.create({data});await tx.balanceArchivePartControl.createMany({data:totals.map(c=>({snapshotId:id,partNo:d.partNo,currency:c.currency,rowCount:c.count,signed:c.signed,gross:c.gross}))});return {done:false};
  });
  if(reservation.done)return {accepted:d.rowCount,retry:true};
  try{await storage.upload(d.objectKey,bytes);}catch(e){ // On lost response or immutable conflict, accept only the exact bytes already stored.
   try{const stored=await storage.download(d.objectKey,d.compressedBytes);decodePartition(stored,d);}catch{throw new HybridError('Penyimpanan partisi gagal; ulangi batch yang sama',503);}
  }
  return transaction(db,async tx=>{const s=await lookup(tx,id,uid);require(s.state==='STAGING','Snapshot tidak bisa diubah',409);await tx.balanceArchivePart.update({where:{snapshotId_partNo:{snapshotId:id,partNo:d.partNo}},data:{storedAt:clock()}});return {accepted:d.rowCount};});
 }
 async function finish(v,uid){const id=idOf(v.id),token=randomUUID();const claimed=await transaction(db,async tx=>{const s=await lookup(tx,id,uid);if(s.state==='READY')return {ready:stateReply(s)};
  require(s.state==='STAGING'||s.state==='FINALIZING'&&s.finalizeUntil&&s.finalizeUntil<=clock(),'Finalisasi aktif atau snapshot tidak valid',409);
  const parts=await tx.balanceArchivePart.findMany({where:{snapshotId:id},include:{controls:true},orderBy:{partNo:'asc'}});
  const scopes=await tx.balanceSnapshotScope.findMany({where:{snapshotId:id},include:{controls:true}});require(parts.every((p,i)=>p.storedAt&&p.partNo===i),'Partisi belum tersimpan lengkap',409);
  require(parts.reduce((n,p)=>n+p.rowCount,0)===scopes.reduce((n,s)=>n+s.expectedRows,0),'Jumlah belum lengkap',409);
  await tx.balanceSnapshot.update({where:{id},data:{state:'FINALIZING',finalizeToken:token,finalizeUntil:new Date(+clock()+leaseMs)}});return {s,parts,scopes};
 });if(claimed.ready)return claimed.ready;
 try{const {s,parts,scopes}=claimed,asOf=date(s.asOf);const verifier=createSnapshotVerifier({snapshotId:id,asOf,manifest:{complete:true,scopes:scopes.map(x=>({sheet:x.sheet,companyCode:x.companyCode,count:x.expectedRows}))},expectedControls:scopes.flatMap(x=>x.controls.map(c=>({sheet:x.sheet,companyCode:x.companyCode,currency:c.currency,count:c.expectedRows,signed:c.expectedSigned.toFixed(),gross:c.expectedGross.toFixed()})))});
  // Bounded concurrency; never retain all raw rows. Exact reconciliation is server-derived.
  for(let i=0;i<parts.length;i+=4){const group=parts.slice(i,i+4).map(toDescriptor);const objects=await Promise.all(group.map(d=>storage.download(d.objectKey,d.compressedBytes)));for(let j=0;j<group.length;j++)verifier.consume(group[j],objects[j]);}
  const result=verifier.finish();require(result.aggregates.length<=250000,'Agregasi melebihi batas resource',409);const keyParts=buildMembershipParts(result.keys),keyBytes=keyParts.reduce((n,p)=>n+p.compressedBytes,0);require(keyParts.length<1200&&keyBytes<=8*MiB,'Indeks movement melebihi batas resource',409);
  return await transaction(db,async tx=>{const current=await lookup(tx,id,uid);require(current.state==='FINALIZING'&&current.finalizeToken===token,'Lease finalisasi berubah',409);
   const [size]=await tx.$queryRaw`SELECT pg_database_size(current_database()) AS bytes`;require(Number(size.bytes)+result.aggregates.length*600+keyBytes*2<databaseBudget,'Kapasitas agregasi mendekati batas aman',409);
   // Aggregate and pointer become visible in one DB transaction. Old raw objects are never deleted here.
   for(let i=0;i<result.aggregates.length;i+=500)await tx.balanceSnapshotAggregate.createMany({data:result.aggregates.slice(i,i+500).map(a=>({snapshotId:id,...a}))});
   for(const p of keyParts)await tx.balanceSnapshotKeyPart.create({data:{snapshotId:id,...p}});
   const done=await tx.balanceSnapshot.update({where:{id},data:{state:'READY',reconciled:true,aggregateReady:true,rawAvailable:true,readyAt:clock(),rowCount:result.rowCount,uniqueItems:result.uniqueItems,compressedBytes:BigInt(result.compressedBytes),finalizeToken:null,finalizeUntil:null}});
   const month=monthKey(asOf),old=await tx.balanceSnapshotMonth.findUnique({where:{month},include:{snapshot:true}});
   if(!old||+old.snapshot.asOf<+s.asOf||+old.snapshot.asOf===+s.asOf&&old.snapshot.revision<s.revision){await tx.balanceSnapshotMonth.upsert({where:{month},create:{month,snapshotId:id},update:{snapshotId:id}});if(old)await tx.balanceSnapshot.update({where:{id:old.snapshotId},data:{purgePendingAt:clock()}});}else await tx.balanceSnapshot.update({where:{id},data:{purgePendingAt:clock()}});
   const latest=await tx.balanceSnapshotMonth.findFirst({orderBy:{month:'desc'}});const cutoff=monthOffset(latest.month,-11);const expired=await tx.balanceSnapshotMonth.findMany({where:{month:{lt:cutoff}},select:{snapshotId:true}});if(expired.length)await tx.balanceSnapshot.updateMany({where:{id:{in:expired.map(x=>x.snapshotId)},rawAvailable:true,purgePendingAt:null},data:{purgePendingAt:clock()}});
   return {...stateReply(done),month,aggregateRows:result.aggregates.length,publishedMonthly:!old||+old.snapshot.asOf<+s.asOf||+old.snapshot.asOf===+s.asOf&&old.snapshot.revision<s.revision};
  });
 }catch(e){await transaction(db,async tx=>{await tx.balanceSnapshot.updateMany({where:{id,state:'FINALIZING',finalizeToken:token},data:{state:'STAGING',finalizeToken:null,finalizeUntil:null}});}).catch(()=>{});if(e instanceof HybridError)throw e;throw new HybridError('Finalisasi gagal; arsip atau rekonsiliasi belum valid. Snapshot aktif sebelumnya tidak berubah.',409);}
 }
 async function cancel(v,uid){const id=idOf(v.id);return transaction(db,async tx=>{const s=await lookup(tx,id,uid);if(s.state==='CANCELLED')return stateReply(s);require(s.state==='STAGING'||s.state==='FINALIZING'&&s.finalizeUntil&&s.finalizeUntil<=clock(),'Snapshot sudah aktif atau finalisasi masih berjalan',409);return stateReply(await tx.balanceSnapshot.update({where:{id},data:{state:'CANCELLED',purgePendingAt:clock(),finalizeToken:null,finalizeUntil:null}}));});}
 async function list(uid){const rows=await db.balanceSnapshot.findMany({where:{OR:[{ownerId:uid},{state:'READY'}]},orderBy:[{asOf:'desc'},{revision:'desc'}],take:60,include:{scopes:true,monthly:true}});return {rows:rows.map(s=>({...stateReply(s),sourceName:s.sourceName,baseline:date(s.asOf),movement:date(s.asOf),expected:Object.fromEntries(SHEETS.map(sheet=>[sheet,s.scopes.filter(x=>x.sheet===sheet).reduce((n,x)=>n+x.expectedRows,0)])),monthly:!!s.monthly,purgePending:!!s.purgePendingAt,owner:s.ownerId===uid}))};}
 async function dispatch(v,uid){require(v&&typeof v==='object','Payload tidak valid');switch(v.action){case 'start':return start(v,uid);case 'part':return part(v,uid);case 'finish':return finish(v,uid);case 'cancel':return cancel(v,uid);default:throw new HybridError('Action tidak valid');}}
 return {dispatch,list};
}
