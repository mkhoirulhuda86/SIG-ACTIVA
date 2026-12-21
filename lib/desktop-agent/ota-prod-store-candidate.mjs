// Offline only; assumes reviewed barrier migration, independent process proof provider,
// and vetted prod artifact registry. Do not bind to deployed route without these.
import {randomUUID,randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {replayFinish} from './ota-prod-receipt-replay-candidate.mjs';
import {verifyProdRelease} from './ota-prod-server-scope-candidate.mjs';
const OPEN=['QUEUED','CLAIMED','INSTALLING','UNKNOWN'];
const hash=x=>createHash('sha256').update(x).digest('hex');
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const generation=(t,attempt,claimHash)=>{
 const x=hash('sig-prod-ota-v1:'+t+':'+attempt+':'+claimHash);
 return x.slice(0,8)+'-'+x.slice(8,12)+'-'+x.slice(12,16)+'-'+x.slice(16,20)+'-'+x.slice(20,32);
};
export function createProdOtaStore({prisma,channel='production',canary,keyId,publicKey,ingress,verifyProcessProof,scheduledDeviceId=null}){
 if(!['staging','production'].includes(channel)||!prisma||!keyId||!publicKey||!ingress||typeof verifyProcessProof!=='function')return null;
 const txn=fn=>prisma.$transaction(fn,{isolationLevel:'ReadCommitted',timeout:5000});
 async function lock(tx,d){
  if(canary&&d!==canary)return null;
  const [device]=await tx.$queryRaw`SELECT id FROM public.desktop_agent_devices WHERE id=${d} AND "revokedAt" IS NULL FOR UPDATE`;
  if(!device)return null;
  return (await tx.$queryRaw`SELECT phase,generation::text,target_id::text,baseline_start_id::text,baseline_package_sha FROM desktop_ota.production_device_barrier WHERE device_id=${d} FOR UPDATE`)[0]??null;
 }
 const stillAdmin=async (tx,id)=>{
  const u=await tx.user.findUnique({where:{id},select:{role:true,isApproved:true}});
  return u?.role==='ADMIN_SYSTEM'&&u.isApproved===true;
 };
 const target=async(tx,d)=> (await tx.$queryRaw`SELECT id::text,release_id::text,state,attempt,claim_hash,restart_hash,
 lease_until>clock_timestamp() AS live,old_seq,old_version,old_sha,old_start::text,new_start::text
 FROM desktop_ota.target WHERE device_id=${d} AND state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN') FOR UPDATE`)[0];
 const present=async(tx,d)=> (await tx.$queryRaw`SELECT seq,version,highest_seq,start_id::text,package_sha,
 checked_at>clock_timestamp()-interval '45 seconds' AS fresh FROM desktop_ota.presence WHERE device_id=${d} FOR UPDATE`)[0];
 async function release(tx,id){
  const r=(await tx.$queryRaw`SELECT id::text,channel,signer,manifest,signature,manifest_sha,package_sha,package_bytes,seq,version
   FROM desktop_ota.release WHERE id=${id}::uuid AND channel=${channel} AND revoked_at IS NULL AND not_before<=clock_timestamp() AND expires_at>clock_timestamp() FOR SHARE`)[0];
  return r&&verifyProdRelease(r,keyId,publicKey,Date.now(),channel)?r:null;
 }
 const event=(tx,t,a,s)=>tx.$executeRaw`INSERT INTO desktop_ota.event(target_id,attempt,state) VALUES(${t}::uuid,${a},${s})`;
 const busy=async(tx,d)=>{
  if((await tx.$queryRaw`SELECT desktop_ota.production_device_busy(${d}) AS busy`)[0]?.busy!==false)return true;
  if(d!==scheduledDeviceId)return false;
  const [pending]=await tx.$queryRaw`SELECT EXISTS (
    SELECT 1 FROM public."SettlementDailyIntent"
     WHERE status='QUEUED' AND "workDate"=(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
       AND EXISTS(SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused)
   ) AS busy`;
  return pending?.busy!==false;
 };
 async function list(d,actor){return txn(async tx=>{
  if(!await stillAdmin(tx,actor))return {device:null,releases:[],progress:[]};
  const b=await lock(tx,d);if(!b)return {device:null,releases:[],progress:[]};
  const p=await present(tx,d);
  const recent=await tx.$queryRaw`SELECT id::text,release_id::text,state,attempt FROM desktop_ota.target WHERE device_id=${d} ORDER BY created_at DESC LIMIT 20`;
  const rs=await tx.$queryRaw`SELECT id::text,channel,signer,manifest,signature,manifest_sha,package_sha,package_bytes,seq,version FROM desktop_ota.release WHERE channel=${channel} AND revoked_at IS NULL AND not_before<=clock_timestamp() AND expires_at>clock_timestamp() ORDER BY seq DESC LIMIT 20`;
  const releases=rs.filter(r=>verifyProdRelease(r,keyId,publicKey,Date.now(),channel)).map(r=>({id:r.id,version:r.version,sequence:r.seq}));
  let available=null;
  if(p)for(const r of releases){
   if(r.sequence>p.highest_seq&&(!ingress.eligible||await ingress.eligible(tx,r.id,d,p.package_sha))){available=r;break;}
  }
  const running=recent.find(t=>OPEN.includes(t.state));
  let candidate=null;
  if(p&&ingress.listApprovedReleases){
   for(const item of await ingress.listApprovedReleases(tx,d,p.package_sha)){
    if(item.sequence<=Math.max(p.highest_seq,available?.sequence??0))break;
    // A revoked or previously published ID is not a new candidate.
    const [known]=await tx.$queryRaw`SELECT id FROM desktop_ota.release WHERE id=${item.id}::uuid OR (channel=${channel} AND seq=${item.sequence}) LIMIT 1`;
    if(!known){candidate={id:item.id,version:item.version};break;}
   }
  }
  return {device:{id:d,installedVersion:p?.version??null,availableRelease:available?{id:available.id,version:available.version}:null,...(candidate?{candidateRelease:candidate}:{}),eligible:b.phase==='IDLE'&&p?.fresh===true&&(available!==null||candidate!==null)&&!running&&!await busy(tx,d),state:b.phase==='UNKNOWN'?'UNKNOWN':running?.state??recent[0]?.state??'IDLE'},releases,progress:recent};
 });}
 // Non-user-selectable vetted ingress reads one immutable envelope and verified object.
 // Never accepts a URL or package bytes from the admin browser.
 async function publish(d,actor,id){
  if(canary&&d!==canary)return null;
  const r=await ingress.lookupVerifiedProductionObject(id,d);
  const signed=r?.id===id&&verifyProdRelease(r,keyId,publicKey,Date.now(),channel);
  if(!signed)return null;
  return txn(async tx=>{
   if(!await stillAdmin(tx,actor)||!await lock(tx,d))return null;
   const n=await tx.$executeRaw`INSERT INTO desktop_ota.release(id,channel,signer,manifest,signature,manifest_sha,package_sha,package_bytes,seq,version,not_before,expires_at,approved_by)
     VALUES(${id}::uuid,${channel},${keyId},${r.manifest},${r.signature},${r.manifest_sha},${r.package_sha},${r.package_bytes},${r.seq},${r.version},${signed.notBefore}::timestamptz,${signed.expiresAt}::timestamptz,${actor}) ON CONFLICT DO NOTHING`;
   if(n!==1)return null;return {id,state:'PUBLISHED'};
  });
 }
 async function enqueue(d,actor,id){return txn(async tx=>{
  if(!await stillAdmin(tx,actor)||(await lock(tx,d))?.phase!=='IDLE'||await busy(tx,d))return null;
  if(await target(tx,d))return null;
  const r=await release(tx,id),p=await present(tx,d);
  if(!r||!p?.fresh||r.seq<=p.highest_seq||(ingress.eligible&&!await ingress.eligible(tx,id,d,p.package_sha)))return null;
  const t=randomUUID();
  const n=await tx.$executeRaw`INSERT INTO desktop_ota.target(id,release_id,device_id,requested_by) VALUES(${t}::uuid,${id}::uuid,${d},${actor}) ON CONFLICT DO NOTHING`;
  if(n!==1)return null;await event(tx,t,0,'QUEUED');return {id:t,state:'QUEUED'};
 });}
 async function authorizeArtifact(d,x){return txn(async tx=>{
  if((await lock(tx,d))?.phase!=='IDLE')return null;
  const t=await target(tx,d);
  if(!t||t.id!==x.targetId||t.state!=='CLAIMED'||!t.live||!eq(hash(x.claimToken),t.claim_hash)||
     generation(t.id,t.attempt,t.claim_hash)!==x.generation)return null;
  const r=await release(tx,t.release_id);
  return r?{id:r.id,sha:r.package_sha,bytes:r.package_bytes,attempt:t.attempt}:null;
 });}
 async function artifactClaimStillValid(d,x,prev){
  const next=await authorizeArtifact(d,x);return !!next&&next.id===prev.id&&next.sha===prev.sha&&next.bytes===prev.bytes&&next.attempt===prev.attempt;
 }
 async function machine(d,x){return txn(async tx=>{
  const b=await lock(tx,d);if(!b)return {status:'UNAVAILABLE'};
  // Receipt replay performs no mutations, including after the barrier was cleared.
  const proofDigest=x.action==='finish'?hash('sig-prod-ota-proof-v1:'+x.proof):null;
  if(proofDigest){
   const [cached]=await tx.$queryRaw`SELECT target_id::text,device_id,generation::text,attempt,restart_hash,proof_digest,outcome,start_id::text,seq,package_sha
   FROM desktop_ota.production_finish_receipt WHERE target_id=${x.targetId}::uuid AND device_id=${d}`;
   if(cached)return replayFinish(cached,d,x,proofDigest,hash)??{status:'UNVERIFIED'};
  }
  const t=await target(tx,d);
  if(t?.state==='INSTALLING'&&!t.live){
   await tx.$executeRaw`UPDATE desktop_ota.target SET state='UNKNOWN',claim_hash=NULL WHERE id=${t.id}::uuid`;
   const n=await tx.$executeRaw`UPDATE desktop_ota.production_device_barrier SET phase='UNKNOWN' WHERE device_id=${d} AND phase='ARMED' AND target_id=${t.id}::uuid`;
   if(n!==1)throw new Error('barrier inconsistent');
   await event(tx,t.id,t.attempt,'UNKNOWN');return {status:'UNVERIFIED'};
  }
  if(b.phase==='UNKNOWN')return {status:'UNVERIFIED'};
  const p=await present(tx,d);
  if(x.action==='baselineChallenge'){
   if(b.phase!=='IDLE'||!p||p.seq!==x.sequence||!eq(p.package_sha,x.packageSha256))return {status:'UNVERIFIED'};
   const nonce=randomBytes(32), digest=hash(nonce);
   const [issued]=await tx.$queryRaw`SELECT desktop_ota.issue_production_baseline_challenge(${d},${digest},${x.startId}::uuid,${p.seq}::integer,${p.package_sha}) AS issued`;
   return issued?.issued===true?{restartNonce:nonce.toString('base64url')}:{status:'UNAVAILABLE'};
  }
  if(x.action==='heartbeat'){
   if(b.phase!=='IDLE'||!p||p.seq!==x.sequence||!eq(p.package_sha,x.packageSha256)||
      !await verifyProcessProof({tx,d,mode:'baseline',request:x,presence:p}))return {status:'UNVERIFIED'};
   const digest=hash(Buffer.from(x.restartNonce,'base64url'));
   const [used]=await tx.$queryRaw`SELECT desktop_ota.consume_production_baseline_challenge(${d},${digest},${x.startId}::uuid,${p.seq}::integer,${p.package_sha}) AS consumed_at`;
   if(!used?.consumed_at)return {status:'UNVERIFIED'};
   const touched=await tx.$executeRaw`UPDATE desktop_ota.presence SET checked_at=${used.consumed_at},start_id=${x.startId}::uuid WHERE device_id=${d} AND start_id=${p.start_id}::uuid AND seq=${p.seq} AND package_sha=${p.package_sha}`;
   if(touched!==1)throw Error('baseline compare-and-set rejected');
   return {pending:!!t&&['QUEUED','CLAIMED'].includes(t.state)};
  }
  if(!t||!OPEN.includes(t.state))return {target:null};
  const r=await release(tx,t.release_id);if(!r)return {status:'UNVERIFIED'};
  if(x.action==='claim'){
   if(b.phase!=='IDLE'||!p?.fresh||r.seq<=p.highest_seq||!['QUEUED','CLAIMED'].includes(t.state))return {target:null};
   if(channel==='production'&&(x.targetId!==t.id||x.releaseId!==t.release_id))return {target:null};
   const c=hash(x.claimToken);let a=t.attempt;
   if(t.state==='CLAIMED'&&t.live){if(!eq(c,t.claim_hash))return {target:null};}
   else{
    ++a;
    await tx.$executeRaw`UPDATE desktop_ota.target SET state='CLAIMED',attempt=${a},claim_hash=${c},lease_until=clock_timestamp()+interval '2 minutes' WHERE id=${t.id}::uuid`;
    await event(tx,t.id,a,'CLAIMED');
   }
   return {target:{id:t.id,releaseId:r.id,attempt:a,generation:generation(t.id,a,c),keyId,manifestBase64:Buffer.from(r.manifest).toString('base64'),signatureBase64:Buffer.from(r.signature).toString('base64'),artifactPath:'/api/desktop-agent/ota/artifact'}};
  }
  if(t.id!==x.targetId||!t.live)return {status:'UNVERIFIED'};
  if(x.action==='arm'){
   if(t.state!=='CLAIMED'||!p?.fresh||r.seq<=p.highest_seq||b.phase!=='IDLE'||!eq(hash(x.claimToken),t.claim_hash)||
      generation(t.id,t.attempt,t.claim_hash)!==x.generation)return {armed:false};
   const [a]=await tx.$queryRaw`SELECT desktop_ota.arm_production_device(${d},${x.generation}::uuid,${p.start_id}::uuid,${p.package_sha},${t.id}::uuid) AS armed`;
   if(a?.armed!==true)return {armed:false};
   const n=await tx.$executeRaw`UPDATE desktop_ota.target SET state='INSTALLING',restart_hash=${hash(x.restartNonce)},old_seq=${p.seq},old_version=${p.version},old_sha=${p.package_sha},old_start=${p.start_id}::uuid,lease_until=clock_timestamp()+interval '10 minutes' WHERE id=${t.id}::uuid AND state='CLAIMED'`;
   if(n!==1)throw new Error('target inconsistent');await event(tx,t.id,t.attempt,'INSTALLING');return {armed:true};
  }
  if(x.action!=='finish'||t.state!=='INSTALLING'||x.attempt!==t.attempt||b.phase!=='ARMED'||b.target_id!==t.id||b.generation!==x.generation||
     b.baseline_start_id!==t.old_start||!eq(b.baseline_package_sha,t.old_sha)||x.startId===t.old_start||!eq(hash(x.restartNonce),t.restart_hash))return {status:'UNVERIFIED'};
  const applied=x.outcome==='SUCCEEDED',seq=applied?r.seq:t.old_seq,digest=applied?r.package_sha:t.old_sha,version=applied?r.version:t.old_version;
  if(!p||x.sequence!==seq||!eq(x.packageSha256,digest)||!await verifyProcessProof({tx,d,mode:'finish',attempt:t.attempt,requestedSeq:r.seq,target:t.id,baselineBoot:t.old_start,request:x}))return {status:'UNVERIFIED'};
  const ackN=await tx.$executeRaw`INSERT INTO desktop_ota.production_finish_receipt(target_id,device_id,generation,attempt,restart_hash,proof_digest,outcome,start_id,seq,package_sha)
    VALUES(${t.id}::uuid,${d},${x.generation}::uuid,${t.attempt},${t.restart_hash},${proofDigest},${x.outcome},${x.startId}::uuid,${seq},${digest})`;
  const pN=await tx.$executeRaw`UPDATE desktop_ota.presence SET seq=${seq},version=${version},highest_seq=greatest(highest_seq,${r.seq}),package_sha=${digest},start_id=${x.startId}::uuid,checked_at=clock_timestamp() WHERE device_id=${d}`;
  const tN=await tx.$executeRaw`UPDATE desktop_ota.target SET state=${x.outcome},finished_at=clock_timestamp(),new_start=${x.startId}::uuid,claim_hash=NULL WHERE id=${t.id}::uuid AND state='INSTALLING'`;
  const bN=await tx.$executeRaw`UPDATE desktop_ota.production_device_barrier SET phase='IDLE',generation=NULL,target_id=NULL,baseline_start_id=NULL,baseline_package_sha=NULL,armed_at=NULL WHERE device_id=${d} AND phase='ARMED' AND generation=${x.generation}::uuid AND target_id=${t.id}::uuid`;
  if(ackN!==1||pN!==1||tN!==1||bN!==1)throw new Error('finalization inconsistent');await event(tx,t.id,t.attempt,x.outcome);return {status:x.outcome};
 });}
 // Return only a bounded hint. Neither discovery nor ordinary heartbeat grants or renews an OTA lease.
 async function heartbeatHint(d){
  if(canary&&d!==canary)return null;
  const [row]=await prisma.$queryRaw`SELECT b.phase,p.seq,p.highest_seq,p.checked_at>clock_timestamp()-interval '25 seconds' AS fresh,
      t.state,t.id::text AS target_id,t.release_id::text
    FROM public.desktop_agent_devices a
    LEFT JOIN desktop_ota.production_device_barrier b ON b.device_id=a.id
    LEFT JOIN desktop_ota.presence p ON p.device_id=a.id
    LEFT JOIN desktop_ota.target t ON t.device_id=a.id AND t.state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN')
    WHERE a.id=${d} AND a."revokedAt" IS NULL LIMIT 1`;
  if(!row)return null;
  if(!row.phase)return {protocol:1,baseline:'ENROLL',assigned:false};
  if(row.phase!=='IDLE'||row.seq==null)return null;
  const r=['QUEUED','CLAIMED'].includes(row.state)&&row.release_id
    ?await txn(tx=>release(tx,row.release_id)):null;
  const assigned=!!r&&r.seq>row.highest_seq&&typeof row.target_id==='string';
  return {protocol:1,baseline:row.fresh?'READY':'RENEW',assigned,...(assigned?{targetId:row.target_id,releaseId:r.id}:{})};
 }
 return {list,publish,enqueue,machine,authorizeArtifact,artifactClaimStillValid,heartbeatHint};
}
