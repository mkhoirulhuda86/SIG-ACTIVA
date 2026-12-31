import {createHash,createPublicKey,verify} from 'node:crypto';
import {verifyProdRelease} from './ota-prod-server-scope-candidate.mjs';
const SHA=/^[0-9a-f]{64}$/;
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const digest=b=>createHash('sha256').update(b).digest('hex');
const keys=(x,k)=>x&&Object.keys(x).sort().join(',')===k;
const b64=(s,max)=>{if(typeof s!=='string'||s.length>Math.ceil(max/3)*4)throw Error('size');const b=Buffer.from(s,'base64');if(!b.length||b.length>max||b.toString('base64')!==s)throw Error('encoding');return b;};
export const FULL_SEED=['Run-DesktopAgent.ps1','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py'];
export const SHARED_SEED=["Run-DesktopAgent.ps1","Run-SettlementActual.ps1","settlement/settlement_actual_adapter.py","settlement/settlement_test_adapter.py","settlement/settlement_koc4_parallel.py","Shared-SapLease.ps1","settlement/shared_sap_lease.py","Ensure-SapSession.ps1","SapSessionGate.vbs","StayOnlinePreference.ps1","AgentControlPanel.ps1","Return-HppSapHome.vbs","HppExistingScript.ps1","hpp/HppManagedScript.ps1","hpp/Run-HppEngine.ps1","hpp/COOIS_COGM.vbs","hpp/CKM3N_Worker.vbs","hpp/ckm3n_parallel.py","Ensure-LegacyTbSapSession.ps1","LegacyTbSapSessionGate.vbs"];
export const TB_SHARED_SEED=[...SHARED_SEED,"tb-live/Prepare-TbSessionOverlay.py","tb-live/Run-ManagedTbLiveAdapter.ps1","tb-live/TbSessionBinding.vbs","tb-live/Test-TbSessionBinding.vbs","tb-live/TbParallelCollector.py","tb-live/Capture-Tb7000Excel.ps1"];
export function seedLayout(row){
 try{
  const p=JSON.parse(Buffer.from(row.manifest).toString('utf8')).files.map(f=>f.path);
  if(new Set(p).size!==p.length||!FULL_SEED.every(x=>p.includes(x)))return null;
  if(p.includes('Shared-SapLease.ps1')){
   if(p.length===SHARED_SEED.length&&SHARED_SEED.every(x=>p.includes(x)))return 'hpp-settlement-v3';
   if(p.length===TB_SHARED_SEED.length&&TB_SHARED_SEED.every(x=>p.includes(x)))return 'shared-session-v3';
   return null;
  }
  const legacy=[...FULL_SEED,'AgentControlPanel.ps1','Run-SettlementPilot.ps1'];
  return p.every(x=>legacy.includes(x))?'legacy':null;
 }catch{return null;}
}
export function completeSeed(row){return seedLayout(row)!==null;}
export function permanentSeed({raw,profile,keyId,publicKey,clock=Date.now}){
 if(typeof keyId!=='string'||!keyId.startsWith(profile?.signerPrefix??'INVALID')||!profile?.fleet||profile.channel!=='production'||profile.origin!=='https://sigactiva.vercel.app'||typeof raw!=='string'||raw.length>196608)return null;
 try{
  const j=JSON.parse(raw);
  if(!keys(j,'authorizationBase64,authorizationSignatureBase64,manifestBase64,signatureBase64'))return null;
  const a=b64(j.authorizationBase64,4096),as=b64(j.authorizationSignatureBase64,1024),m=b64(j.manifestBase64,65536),ms=b64(j.signatureBase64,1024),key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails?.modulusLength<3072||!verify('RSA-SHA256',a,key,as))return null;
  const auth=JSON.parse(a.toString('utf8')),d=JSON.parse(m.toString('utf8'));
  if(!keys(auth,'channel,manifestSha256,origin,packageSha256,purpose,releaseId,schemaVersion,sequence,version')||auth.schemaVersion!==1||auth.purpose!=='desktop-agent-permanent-seed'||auth.channel!==profile.channel||auth.origin!==profile.origin||!ID.test(auth.releaseId)||!SHA.test(auth.packageSha256)||auth.manifestSha256!==digest(m)||auth.releaseId!==d.releaseId||auth.sequence!==d.sequence||auth.version!==d.version||auth.packageSha256!==d.packageSha256)return null;
  const row={id:d.releaseId,channel:d.channel,signer:keyId,manifest:m,signature:ms,manifest_sha:digest(m),package_sha:d.packageSha256,package_bytes:d.packageBytes,seq:d.sequence,version:d.version};
  const from=Date.parse(d.notBefore),until=Date.parse(d.expiresAt);
  // Normal OTA release validity stays unchanged. This distinct signed authorization
  // permits only initial pairing of this exact complete seed, never a general update.
  if(!Number.isFinite(from)||!Number.isFinite(until)||from>clock()||until<=from||until-from>30*86400000||!verifyProdRelease(row,keyId,publicKey,from,profile.channel)||!completeSeed(row))return null;
  return row;
 }catch{return null;}
}
export function makeInstallerBootstrap({profile,prisma,device,fail,reply,bootstrap}){
 const closed=()=>reply({error:'Bootstrap tidak tersedia.'},404);
 return async(req)=>{
  if(!profile?.fleet||profile.channel!=='production'||req.nextUrl.origin!==profile.origin||!bootstrap)return closed();
  let id;try{id=await device(req);}catch(e){return fail(e);}
  if(!ID.test(id??''))return closed();
  try{
   const [fresh]=await prisma.$queryRaw`SELECT id FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL AND "lastSeenAt">clock_timestamp()-interval '2 minutes'
     AND NOT EXISTS(SELECT 1 FROM desktop_ota.paired_device_proof WHERE device_id=${id})`;
   if(!fresh)return closed();
   const q=req.nextUrl.searchParams,rel=q.get('releaseId'),hash=q.get('manifestSha256');
   // Legacy permanent installers cannot verify hpp-settlement-v3. They
   // continue to receive the compatible baseline, never an unreadable ZIP.
   const layout=q.get('layout')??'legacy';
   if(!['legacy','hpp-settlement-v3','shared-session-v3'].includes(layout)||q.getAll('layout').length>1)return closed();
   const count=[...q].length-(q.has('layout')?1:0);
   if(count===0){
    const latest=bootstrap.latest(layout);
    return latest?reply({status:'UPDATE',releaseId:latest.id,sequence:latest.seq,manifestSha256:latest.manifest_sha,manifestBase64:latest.manifest.toString('base64'),signatureBase64:latest.signature.toString('base64')}):reply({status:'BASELINE'});
   }
   if(count!==2||!ID.test(rel??'')||!SHA.test(hash??''))return closed();
   const data=await bootstrap.download(rel,hash,layout);
   if(!data)return closed();
   return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(data));c.close();}}),{headers:{'content-type':'application/zip','content-length':String(data.length),'cache-control':'private, no-store'}});
  }catch{return reply({error:'Bootstrap belum tersedia.'},503);}
 };
}
