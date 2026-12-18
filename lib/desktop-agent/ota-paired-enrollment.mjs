// A newly paired device may bind exactly one proof key to an approved seed package.
// No extra operator approval is needed after admin pairing. This grants no SAP permissions.
import {createHash,createPublicKey,randomBytes,verify} from 'node:crypto';
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const B64URL=/^[a-zA-Z0-9_-]+$/;
const has=(v,re)=>typeof v==='string'&&re.test(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
function b64(v,n){
 if(!has(v,B64URL)||v.length>Math.ceil(n*4/3))return null;
 const b=Buffer.from(v,'base64url');
 return b.length>0&&b.length<=n&&b.toString('base64url')===v?b:null;
}
function enrollmentKey(publicKey){
 const b=b64(publicKey,154);if(!b)return null;
 try{
  const k=createPublicKey({key:b,format:'der',type:'spki'});
  if(k.asymmetricKeyType!=='ec'||k.asymmetricKeyDetails?.namedCurve!=='prime256v1'||
     !k.export({format:'der',type:'spki'}).equals(b))return null;
  return {key:k,der:b,fingerprint:sha(b)};
 }catch{return null;}
}
const matches=(row,x,k)=>row?.release_id===x.releaseId&&row?.seq===x.sequence&&
 row?.package_sha===x.packageSha256&&row?.boot_id===x.startId&&row?.key_sha===k.fingerprint;
async function json(req){
 if(!req.body||req.headers.get('content-type')?.split(';')[0]!=='application/json')return null;
 const reader=req.body.getReader();let size=0;const parts=[];
 try{
  for(;;){const v=await reader.read();if(v.done)break;size+=v.value.length;
   if(size>1536){await reader.cancel();return null;}
   parts.push(Buffer.from(v.value));
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size)));
 }catch{return null;}finally{reader.releaseLock();}
}
export function makePairedOtaEnrollment({prisma,profile,device,approvedSeed,reply,fail}){
 const closed=()=>reply({error:'Pendaftaran OTA belum tersedia.'},404);
 const invalid=()=>reply({error:'Data pendaftaran OTA tidak sah.'},400);
 return async(req)=>{
  if(!profile||req.nextUrl.origin!==profile.origin||!approvedSeed)return closed();
  let id;try{id=await device(req);}catch(e){return fail(e);}
  if(!has(id,ID)||(!profile.fleet&&id!==profile.deviceId))return closed();
  const x=await json(req);
  if(!x||Object.getPrototypeOf(x)!==Object.prototype||x.protocol!==1||!['challenge','confirm'].includes(x.action)||
     !has(x.releaseId,ID)||!has(x.startId,ID)||!has(x.packageSha256,HEX)||
     !Number.isSafeInteger(x.sequence)||x.sequence<1||x.sequence>2147483647)return invalid();
  const shape=x.action==='challenge'?'action,packageSha256,protocol,publicKey,releaseId,sequence,startId':'action,nonce,packageSha256,proof,protocol,publicKey,releaseId,sequence,startId';
  if(Object.keys(x).sort().join(',')!==shape)return invalid();
  const k=enrollmentKey(x.publicKey);if(!k)return invalid();
  const seed=approvedSeed(x);
  if(!seed||seed.id!==x.releaseId||seed.seq!==x.sequence||seed.package_sha!==x.packageSha256||seed.channel!==profile.channel)return closed();
  let digest=null;
  if(x.action==='confirm'){
   const nonce=b64(x.nonce,32), proof=b64(x.proof,64);if(nonce?.length!==32||proof?.length!==64)return invalid();
   const message=Buffer.from(JSON.stringify(['sigactiva-ota-paired-enrollment-v1',id,profile.channel,x.releaseId,x.sequence,x.packageSha256,x.startId,k.fingerprint,x.nonce]),'utf8');
   if(!verify('sha256',message,{key:k.key,dsaEncoding:'ieee-p1363'},proof))return invalid();
   digest=sha(nonce);
  }
  try{return await prisma.$transaction(async tx=>{
   const [paired]=await tx.$queryRaw`SELECT id FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL
     AND "lastSeenAt">clock_timestamp()-interval '2 minutes' AND "runtimeState" IN ('READY','WAITING_LOGIN') FOR UPDATE`;
   if(!paired)return closed();
   const [bound]=await tx.$queryRaw`SELECT key_sha FROM desktop_ota.paired_device_proof WHERE device_id=${id}`;
   if(bound)return bound.key_sha===k.fingerprint?reply({status:'ALREADY_ENROLLED'}):reply({error:'Kunci perangkat sudah ditetapkan. Hubungi admin SIG Activa untuk pairing ulang.'},409);
   const [pending]=await tx.$queryRaw`SELECT release_id::text,seq,package_sha,boot_id::text,key_sha,nonce_sha,expires_at>clock_timestamp() AS live
      FROM desktop_ota.paired_enrollment_challenge WHERE device_id=${id} FOR UPDATE`;
   if(x.action==='challenge'){
    if(pending?.live)return reply({error:'Tunggu tantangan sebelumnya kedaluwarsa.'},409);
    const bytes=randomBytes(32);
    await tx.$executeRaw`INSERT INTO desktop_ota.paired_enrollment_challenge(device_id,release_id,seq,package_sha,boot_id,key_sha,nonce_sha,expires_at)
       VALUES(${id},${x.releaseId}::uuid,${x.sequence},${x.packageSha256},${x.startId}::uuid,${k.fingerprint},${sha(bytes)},clock_timestamp()+interval '45 seconds')
       ON CONFLICT(device_id) DO UPDATE SET release_id=EXCLUDED.release_id,seq=EXCLUDED.seq,package_sha=EXCLUDED.package_sha,boot_id=EXCLUDED.boot_id,key_sha=EXCLUDED.key_sha,nonce_sha=EXCLUDED.nonce_sha,expires_at=EXCLUDED.expires_at`;
    return reply({nonce:bytes.toString('base64url')});
   }
   if(!pending?.live||pending.nonce_sha!==digest||!matches(pending,x,k))return reply({error:'Tantangan pendaftaran tidak berlaku.'},409);
   const n=await tx.$executeRaw`INSERT INTO desktop_ota.paired_device_proof(device_id,key_sha,public_key_der) VALUES(${id},${k.fingerprint},${k.der})`;
   if(n!==1)throw Error('enrollment key not inserted');
   const p=await tx.$executeRaw`INSERT INTO desktop_ota.presence(device_id,seq,highest_seq,version,package_sha,start_id,checked_at)
      VALUES(${id},${x.sequence},${x.sequence},${seed.version},${x.packageSha256},${x.startId}::uuid,'-infinity'::timestamptz)`;
   const b=await tx.$executeRaw`INSERT INTO desktop_ota.production_device_barrier(device_id) VALUES(${id})`;
   const d=await tx.$executeRaw`DELETE FROM desktop_ota.paired_enrollment_challenge WHERE device_id=${id} AND nonce_sha=${digest} AND expires_at>clock_timestamp()`;
   if(p!==1||b!==1||d!==1)throw Error('enrollment incomplete');
   return reply({status:'ENROLLED'});
  },{isolationLevel:'ReadCommitted',timeout:5000});}
  catch{return reply({error:'Pendaftaran OTA belum terkonfirmasi.'},503);}
 };
}
