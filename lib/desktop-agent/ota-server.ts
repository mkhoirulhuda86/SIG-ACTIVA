import { isExactOtaPreview, isOtaPreviewLocked } from './ota-stage-safety.mjs';
import type {NextRequest} from 'next/server';
import {createHash,createPublicKey,randomUUID,verify} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {AgentError,sha,equalHash,device} from '@/lib/hpp/agent-server';

type Tx=Pick<Prisma.TransactionClient,'$queryRaw'|'$executeRaw'>;
type Release={id:string;seq:number;version:string;signer:string;manifest:Uint8Array;signature:Uint8Array;manifest_sha:string;package_sha:string;package_bytes:number;ready:boolean};
type Target={id:string;release_id:string;state:string;attempt:number;claim_hash:string|null;restart_hash:string|null;live:boolean;old_seq:number|null;old_version:string|null;old_sha:string|null;old_start:string|null;new_start:string|null};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HASH=/^[0-9a-f]{64}$/;
export const isId=(s:unknown):s is string=>typeof s==='string'&&UUID.test(s);
export const isToken=(s:unknown):s is string=>typeof s==='string'&&HASH.test(s);
const bound=(candidate:string,stored:string|null)=>!!stored&&equalHash(sha(candidate),stored);
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>0&&n<=2147483647;
const Version=/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[A-Za-z0-9.-]{1,50})?$/;
const prod='qkduwopjxagzcdvzsddf';
const canaryDb='hrphqahroytajufkfkxg';
type Config={admin:number|null;ref:string;keyId:string;publicKey:string;canaryDevices:string[];ownerTrial?:boolean};
export function otaConfig(env=process.env):Config|null{
 // This development package is deliberately incapable of activating against production.
 if(env.VERCEL!=='1'||env.VERCEL_ENV!=='preview'||env.DESKTOP_AGENT_OTA_ENABLED!=='1')return null;
 const ref=env.DESKTOP_AGENT_OTA_STAGING_REF??'',admin=Number(env.DESKTOP_AGENT_OTA_ADMIN_UID);
 const ownerTrial=env.DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED==='1';
 if(ownerTrial&&(!isExactOtaPreview(env)||isOtaPreviewLocked(env)))return null;
 const keyId=env.DESKTOP_AGENT_OTA_KEY_ID??'',publicKey=env.DESKTOP_AGENT_OTA_PUBLIC_KEY??'';
 if(ref===prod||!/^[a-z0-9]{20}$/.test(ref)||(!ownerTrial&&!positive(admin))||!/^[a-zA-Z0-9_-]{1,64}$/.test(keyId)||!publicKey.startsWith('-----BEGIN PUBLIC KEY-----'))return null;
 try{
  const d=new URL(env.DATABASE_URL??'');
  if(d.protocol!=='postgresql:'&&d.protocol!=='postgres:')return null;
  if(d.hostname!=='db.'+ref+'.supabase.co'&&!(d.hostname.endsWith('.pooler.supabase.com')&&decodeURIComponent(d.username).endsWith('.'+ref)))return null;
 }catch{return null;}
 const requested=(env.DESKTOP_AGENT_OTA_CANARY_DEVICES??'').split(',').filter(Boolean);
 const canaryDevices=ref===canaryDb&&requested.length<=2&&requested.every(isId)?[...new Set(requested)]:[];
 if(ownerTrial&&canaryDevices.length!==1)return null;
 return {admin:ownerTrial?null:admin,ref,keyId,publicKey,canaryDevices,ownerTrial};
}
export function requireConfig():Config{
 const cfg=otaConfig();if(!cfg?.ownerTrial||!isExactOtaPreview(process.env))throw new AgentError('Pembaruan agen belum tersedia.',404);return cfg;
}
export async function otaDevice(req:NextRequest,cfg:Config){
 if(!cfg.ownerTrial)return device(req);
 if(req.headers.has('origin')||req.headers.has('sec-fetch-site'))throw new AgentError('Machine endpoint only',403);
 const raw=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
 const id=cfg.canaryDevices[0];
 const host=process.env.VERCEL_URL;
 if(!raw||!id||!host||req.nextUrl.origin!=='https://'+host)throw new AgentError('Unauthorized',401);
 const [row]=await prisma.$queryRaw<{accepted:boolean}[]>`SELECT desktop_ota.authenticate_preview_canary(${id},${sha(raw)}) AS accepted`;
 if(row?.accepted!==true)throw new AgentError('Unauthorized',401);
 return id;
}
export function verifiedRelease(cfg:Config,r:Release):boolean{
 try{
  const bytes=Buffer.from(r.manifest),sign=Buffer.from(r.signature);
  const pinned=createPublicKey(cfg.publicKey);
  if(!r.ready||r.signer!==cfg.keyId||pinned.asymmetricKeyType!=='rsa'||(pinned.asymmetricKeyDetails?.modulusLength??0)<2048||
    !equalHash(createHash('sha256').update(bytes).digest('hex'),r.manifest_sha)||!verify('RSA-SHA256',bytes,pinned,sign))return false;
  const m=JSON.parse(bytes.toString('utf8'));
  return m?.schemaVersion===1&&m.platform==='windows'&&m.architecture==='x64'&&m.channel==='staging'&&
    m.releaseId===r.id&&m.version===r.version&&m.sequence===r.seq&&m.packageSha256===r.package_sha&&m.packageBytes===r.package_bytes&&
    Array.isArray(m.files)&&m.files.length>0&&m.files.length<=500&&Date.parse(m.notBefore)<=Date.now()&&Date.parse(m.expiresAt)>Date.now();
 }catch{return false;}
}
async function lockDevice(tx:Tx,id:string,cfg?:Config){
 if(cfg?.ownerTrial){
  const [row]=await tx.$queryRaw<{ready:boolean;isolated:boolean}[]>`SELECT * FROM desktop_ota.lock_preview_canary(${id})`;
  if(!row?.isolated)throw new AgentError('Perangkat uji tidak aktif.',403);
  return row;
 }
 const [d]=await tx.$queryRaw<{ready:boolean;isolated:boolean}[]>`SELECT ("runtimeState"='READY' AND "lastSeenAt">now()-interval '45 seconds') AS ready,
 ("runtimeState" IS NULL AND "lastSeenAt" IS NULL) AS isolated
 FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL FOR UPDATE`;
 if(!d)throw new AgentError('Perangkat tidak aktif.',403);return d;
}
const isCanary=(cfg:Config,id:string)=>cfg.ref===canaryDb&&!!cfg.canaryDevices?.includes(id);
async function otaReady(tx:Tx,cfg:Config,id:string,d:{ready:boolean;isolated:boolean}){
 if(!isCanary(cfg,id))return d.ready;
 if(!d.isolated)return false;
 const [r]=await tx.$queryRaw<{ready:boolean}[]>`SELECT checked_at>now()-interval '45 seconds' AS ready
  FROM desktop_ota.canary_health WHERE device_id=${id}`;
 return r?.ready===true;
}
async function readRelease(tx:Tx,id:string){
 const [r]=await tx.$queryRaw<Release[]>`SELECT id::text,seq,version,signer,manifest,signature,manifest_sha,package_sha,package_bytes,
 (revoked_at IS NULL AND not_before<=now() AND expires_at>now()) AS ready FROM desktop_ota.release WHERE id=${id}::uuid`;
 return r;
}
async function current(tx:Tx,id:string,targetId?:string){
 return (await tx.$queryRaw<Target[]>`SELECT id::text,release_id::text,state,attempt,claim_hash,restart_hash,
 lease_until>now() AS live,old_seq,old_version,old_sha,old_start::text,new_start::text FROM desktop_ota.target
 WHERE device_id=${id} AND ((${targetId??null}::uuid IS NOT NULL AND id=${targetId??null}::uuid)
 OR (${targetId??null}::uuid IS NULL AND state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN'))) FOR UPDATE`)[0];
}
async function event(tx:Tx,target:string,attempt:number,state:string){
 await tx.$executeRaw`INSERT INTO desktop_ota.event(target_id,attempt,state) VALUES (${target}::uuid,${attempt},${state}) ON CONFLICT DO NOTHING`;
}
async function recordUnknown(tx:Tx,t:Target|undefined){
 if(t?.state!=='INSTALLING'||t.live)return false;
 await tx.$executeRaw`UPDATE desktop_ota.target SET state='UNKNOWN',claim_hash=NULL WHERE id=${t.id}::uuid`;
 await event(tx,t.id,t.attempt,'UNKNOWN');
 return true;
}
export async function queueUpdate(cfg:Config,actor:number,ids:string[],releaseId:string){
 const deviceIds=[...ids].sort();
 if(!deviceIds.length||deviceIds.length>10||new Set(deviceIds).size!==deviceIds.length||!deviceIds.every(isId))
  throw new AgentError('Pilih 1–10 perangkat yang unik.',400);
 return prisma.$transaction(async tx=>{
  // Deterministic globally ordered lock acquisition avoids cross-batch deadlocks.
  for(const id of deviceIds)await lockDevice(tx,id,cfg);
  const r=await readRelease(tx,releaseId);if(!r||!verifiedRelease(cfg,r))throw new AgentError('Rilis tidak valid atau belum aktif.',409);
  const targets:{id:string;deviceId:string;state:string}[]=[];
  for(const id of deviceIds){
   const [existing]=await tx.$queryRaw<{id:string;state:string}[]>`SELECT id::text,state FROM desktop_ota.target WHERE release_id=${releaseId}::uuid AND device_id=${id}`;
   if(existing){targets.push({...existing,deviceId:id});continue;}
   const [p]=await tx.$queryRaw<{highest_seq:number}[]>`SELECT highest_seq FROM desktop_ota.presence WHERE device_id=${id} AND checked_at>now()-interval '45 seconds'`;
   if(!p||p.highest_seq>=r.seq)throw new AgentError('Ada perangkat yang belum siap untuk rilis ini. Tidak ada target baru dibuat.',409);
   const target=randomUUID();
   const n=await tx.$executeRaw`INSERT INTO desktop_ota.target(id,release_id,device_id,requested_by)
    VALUES (${target}::uuid,${releaseId}::uuid,${id},${actor}) ON CONFLICT DO NOTHING`;
   if(!n)throw new AgentError('Ada perangkat yang masih memiliki pembaruan. Tidak ada target baru dibuat.',409);
   await event(tx,target,0,'QUEUED');targets.push({id:target,deviceId:id,state:'QUEUED'});
  }
  return {targets};
 });
}
export async function listUpdates(cfg:Config){
 const [releases,devices,progress]=await Promise.all([
  prisma.$queryRaw<Release[]>`SELECT id::text,seq,version,signer,manifest,signature,manifest_sha,package_sha,package_bytes,true AS ready
   FROM desktop_ota.release WHERE revoked_at IS NULL AND not_before<=now() AND expires_at>now() ORDER BY seq DESC LIMIT 20`,
  prisma.$queryRaw`SELECT d.id,d.name,p.version,p.highest_seq AS "highestSequence",COALESCE(d."lastSeenAt">now()-interval '2 minutes' OR p.checked_at>now()-interval '45 seconds'
   OR (d."runtimeState" IS NULL AND d."lastSeenAt" IS NULL AND c.checked_at>now()-interval '45 seconds'),false) AS online,
   COALESCE(p.checked_at>now()-interval '45 seconds' AND NOT EXISTS(SELECT 1 FROM desktop_ota.target t
    WHERE t.device_id=d.id AND t.state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN')),false) AS eligible
   FROM public.desktop_agent_devices d LEFT JOIN desktop_ota.presence p ON p.device_id=d.id LEFT JOIN desktop_ota.canary_health c ON c.device_id=d.id WHERE d."revokedAt" IS NULL ORDER BY d.name LIMIT 100`,
  prisma.$queryRaw`SELECT t.device_id AS "deviceId",d.name AS "deviceName",t.release_id::text AS "releaseId",r.version AS "releaseVersion",
   CASE WHEN t.state='INSTALLING' AND t.lease_until<=now() THEN 'UNKNOWN'
        WHEN t.state='INSTALLING' THEN 'RESTARTING'
        WHEN t.state='CLAIMED' THEN 'DOWNLOADING'
        WHEN t.state='SUCCEEDED' THEN 'VERIFIED'
        WHEN t.state='CANCELLED' THEN 'EXPIRED' ELSE t.state END AS state
   FROM desktop_ota.target t JOIN desktop_ota.release r ON r.id=t.release_id
   JOIN public.desktop_agent_devices d ON d.id=t.device_id ORDER BY t.created_at DESC LIMIT 100`
 ]);
 return {releases:releases.filter(r=>verifiedRelease(cfg,r)).map(r=>({id:r.id,version:r.version,sequence:r.seq})),devices,progress};
}
type Observation={startId:string;sequence:number;version:string;packageSha256:string;healthy:true};
export function observation(x:Record<string,unknown>):Observation{
 if(!isId(x.startId)||!positive(x.sequence)||typeof x.version!=='string'||!Version.test(x.version)||!isToken(x.packageSha256)||x.healthy!==true)throw new AgentError('Bukti agent tidak sah.',400);
 return {startId:x.startId,sequence:x.sequence,version:x.version,packageSha256:x.packageSha256,healthy:true};
}
// Canary health is deliberately separate from all business worker endpoints.
export async function verifyCanaryHealth(cfg:Config,id:string,b:Record<string,unknown>){
 if(!isCanary(cfg,id))throw new AgentError('Canary belum tersedia.',404);
 const o=observation(b);
 return prisma.$transaction(async tx=>{
  const d=await lockDevice(tx,id,cfg);
  if(!d.isolated)throw new AgentError('Perangkat canary tidak terisolasi.',409);
  const [work]=cfg.ownerTrial?await tx.$queryRaw<{busy:boolean}[]>`SELECT desktop_ota.preview_canary_busy(${id}) AS busy`:await tx.$queryRaw<{busy:boolean}[]>`SELECT EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=${id} AND status IN ('QUEUED','RUNNING'))
   OR EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status IN ('QUEUED','RUNNING'))
   OR EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${id} AND status IN ('QUEUED','RUNNING','POSTING','UNVERIFIED'))
   OR EXISTS(SELECT 1 FROM public."SettlementPilotJob" WHERE "deviceId"=${id} AND status IN ('QUEUED','RUNNING','UNVERIFIED'))
   OR EXISTS(SELECT 1 FROM public.desktop_agent_sap_login WHERE device_id=${id} AND state IN ('QUEUED','RUNNING')) AS busy`;
  if(work?.busy!==false)throw new AgentError('Perangkat canary mempunyai antrean kerja.',409);
  const [seed]=await tx.$queryRaw<{id:string}[]>`SELECT id::text FROM desktop_ota.release
   WHERE seq=${o.sequence} AND version=${o.version} AND package_sha=${o.packageSha256}`;
  const release=seed&&await readRelease(tx,seed.id);
  if(!release||!verifiedRelease(cfg,release))throw new AgentError('Rilis canary tidak terverifikasi.',409);
  // Never mark the regular desktop agent READY or touch business eligibility.
  await tx.$executeRaw`INSERT INTO desktop_ota.canary_health(device_id) VALUES (${id})
   ON CONFLICT (device_id) DO UPDATE SET checked_at=now()`;
  return {ok:true};
 });
}
export async function updateHeartbeat(cfg:Config,id:string,b:Record<string,unknown>){
 const value=observation(b);
 return prisma.$transaction(async tx=>{
  await lockDevice(tx,id,cfg);
  const t=await current(tx,id);
  if(await recordUnknown(tx,t)||t?.state==='INSTALLING'||t?.state==='UNKNOWN')return {pending:false};
  const [p]=await tx.$queryRaw<{version:string;seq:number;package_sha:string}[]>`SELECT version,seq,package_sha FROM desktop_ota.presence WHERE device_id=${id}`;
  if(p){
   if(p.version!==value.version||p.seq!==value.sequence||p.package_sha!==value.packageSha256)throw new AgentError('Versi agent harus dikonfirmasi melalui hasil pembaruan.',409);
   await tx.$executeRaw`UPDATE desktop_ota.presence SET start_id=${value.startId}::uuid,checked_at=now() WHERE device_id=${id}`;
  }else{
   // Baseline is explicit and signed in the isolated release registry, not trusted from a heartbeat alone.
   const [seed]=await tx.$queryRaw<{id:string}[]>`SELECT id::text FROM desktop_ota.release WHERE seq=${value.sequence} AND version=${value.version} AND package_sha=${value.packageSha256}`;
   const release=seed&&await readRelease(tx,seed.id);
   if(!release||!verifiedRelease(cfg,release))throw new AgentError('Baseline agent belum disertifikasi.',409);
   await tx.$executeRaw`INSERT INTO desktop_ota.presence(device_id,seq,highest_seq,version,package_sha,start_id)
    VALUES (${id},${value.sequence},${value.sequence},${value.version},${value.packageSha256},${value.startId}::uuid)`;
  }
  return {pending:!!t&&(t.state==='QUEUED'||t.state==='CLAIMED')};
 });
}
export async function claimUpdate(cfg:Config,id:string,token:string){
 return prisma.$transaction(async tx=>{
  const d=await lockDevice(tx,id,cfg);const t=await current(tx,id);
  if(await recordUnknown(tx,t)||!await otaReady(tx,cfg,id,d)||!t||!['QUEUED','CLAIMED'].includes(t.state))return {target:null};
  const r=await readRelease(tx,t.release_id);
  if(!r||!verifiedRelease(cfg,r))return {target:null};
  const [p]=await tx.$queryRaw<{highest_seq:number}[]>`SELECT highest_seq FROM desktop_ota.presence WHERE device_id=${id} AND checked_at>now()-interval '45 seconds'`;
  if(!p||p.highest_seq>=r.seq)return {target:null};
  if(t.state==='CLAIMED'&&t.live){
   if(!bound(token,t.claim_hash))return {target:null};
  }else{
   await tx.$executeRaw`UPDATE desktop_ota.target SET state='CLAIMED',attempt=attempt+1,claim_hash=${sha(token)},lease_until=now()+interval '2 minutes' WHERE id=${t.id}::uuid`;
   await event(tx,t.id,t.attempt+1,'CLAIMED');
  }
  return {target:{id:t.id,releaseId:r.id,keyId:r.signer,manifestBase64:Buffer.from(r.manifest).toString('base64'),
   signatureBase64:Buffer.from(r.signature).toString('base64'),artifactPath:'/api/desktop-agent/ota/artifact'}};
 });
}
export async function armUpdate(cfg:Config,id:string,targetId:string,token:string,restart:string){
 return prisma.$transaction(async tx=>{
  const d=await lockDevice(tx,id,cfg);const t=await current(tx,id,targetId);
  if(await recordUnknown(tx,t)||!t?.live||!bound(token,t.claim_hash))return {armed:false};
  if(t.state==='INSTALLING')return {armed:bound(restart,t.restart_hash)};
  const r=await readRelease(tx,t.release_id);if(t.state!=='CLAIMED'||!await otaReady(tx,cfg,id,d)||!r||!verifiedRelease(cfg,r)||token===restart)return {armed:false};
  const [p]=await tx.$queryRaw<{seq:number;highest_seq:number;version:string;package_sha:string;start_id:string}[]>`SELECT seq,highest_seq,version,package_sha,start_id::text
   FROM desktop_ota.presence WHERE device_id=${id} AND checked_at>now()-interval '45 seconds'`;
  const [work]=cfg.ownerTrial?await tx.$queryRaw<{busy:boolean}[]>`SELECT desktop_ota.preview_canary_busy(${id}) AS busy`:await tx.$queryRaw<{busy:boolean}[]>`SELECT EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=${id} AND status='RUNNING')
   OR EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='RUNNING')
   OR EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${id} AND status IN ('RUNNING','POSTING','UNVERIFIED'))
   OR EXISTS(SELECT 1 FROM public."SettlementPilotJob" WHERE "deviceId"=${id} AND status IN ('RUNNING','UNVERIFIED'))
   OR EXISTS(SELECT 1 FROM public.desktop_agent_sap_login WHERE device_id=${id} AND state='RUNNING') AS busy`;
  if(!p||p.highest_seq>=r.seq||work?.busy!==false)return {armed:false};
  await tx.$executeRaw`UPDATE desktop_ota.target SET state='INSTALLING',restart_hash=${sha(restart)},lease_until=now()+interval '10 minutes',
   old_seq=${p.seq},old_version=${p.version},old_sha=${p.package_sha},old_start=${p.start_id}::uuid WHERE id=${t.id}::uuid`;
  await event(tx,t.id,t.attempt,'INSTALLING');return {armed:true};
 });
}
export async function finishUpdate(id:string,targetId:string,restart:string,outcome:'SUCCEEDED'|'ROLLED_BACK',value:Observation,cfg?:Config){
 return prisma.$transaction(async tx=>{
  await lockDevice(tx,id,cfg);const t=await current(tx,id,targetId);
  if(await recordUnknown(tx,t)||!t||!bound(restart,t.restart_hash))return {status:'UNVERIFIED'};
  const r=await readRelease(tx,t.release_id);
  if(!r)return {status:'UNVERIFIED'};
  const expect=outcome==='SUCCEEDED'?[r.seq,r.version,r.package_sha]:[t.old_seq,t.old_version,t.old_sha];
  if(value.startId===t.old_start||value.sequence!==expect[0]||value.version!==expect[1]||value.packageSha256!==expect[2])return {status:'UNVERIFIED'};
  if(t.state===outcome&&t.new_start===value.startId)return {status:outcome};
  if(t.state!=='INSTALLING'||!t.live)return {status:'UNVERIFIED'};
  await tx.$executeRaw`UPDATE desktop_ota.presence SET seq=${value.sequence},highest_seq=greatest(highest_seq,${r.seq}),
   version=${value.version},package_sha=${value.packageSha256},start_id=${value.startId}::uuid,checked_at=now() WHERE device_id=${id}`;
  await tx.$executeRaw`UPDATE desktop_ota.target SET state=${outcome},finished_at=now(),new_start=${value.startId}::uuid,claim_hash=NULL WHERE id=${t.id}::uuid`;
  await event(tx,t.id,t.attempt,outcome);return {status:outcome};
 });
}
export async function artifactAccess(cfg:Config,id:string,targetId:string,token:string){
 return prisma.$transaction(async tx=>{
  await lockDevice(tx,id,cfg);const t=await current(tx,id,targetId);
  if(!t?.live||t.state!=='CLAIMED'||!bound(token,t.claim_hash))throw new AgentError('Akses paket berakhir atau tidak sah.',403);
  const r=await readRelease(tx,t.release_id);
  if(!r||!verifiedRelease(cfg,r))throw new AgentError('Rilis tidak tersedia.',404);
  return {releaseId:r.id,bytes:r.package_bytes,digest:r.package_sha};
 });
}
