import {createLiveOtaCatalog} from './ota-live-catalog.mjs';
import {permanentSeed,completeSeed,seedLayout} from './ota-permanent-bootstrap.mjs';
import {createHash,createPublicKey} from 'node:crypto';
import {createProdOtaStore} from './ota-prod-store-candidate.mjs';
import {pinnedProdArtifact,verifyProdRelease} from './ota-prod-server-scope-candidate.mjs';
const MAX=8*1024*1024;
const base64=(x,max)=>{
 if(typeof x!=='string'||x.length>4*Math.ceil(max/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(x))throw Error('catalog');
 const b=Buffer.from(x,'base64');if(!b.length||b.length>max||b.toString('base64')!==x)throw Error('catalog');
 return b;
};
export function createProdOtaCatalog({profile,raw,keyId,publicKey,request=fetch,clock=Date.now}){
 if(!profile||typeof raw!=='string'||raw.length>192*1024||typeof keyId!=='string'||!keyId.startsWith(profile.signerPrefix)||!/^[a-f0-9]{12,64}$/.test(keyId.slice(profile.signerPrefix.length)))return null;
 let entries;try{
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails?.modulusLength<3072)return null;
  const x=JSON.parse(raw);
  if(!Array.isArray(x)||x.length<1||x.length>5)return null;
  entries=new Map();const seqs=new Set();
  for(const v of x){
   if(!v||Object.keys(v).sort().join(',')!=='artifactUrl,manifestBase64,signatureBase64')return null;
   const manifest=base64(v.manifestBase64,131072),signature=base64(v.signatureBase64,1024),d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifest));
   if(d.signerKeyId!==undefined&&d.signerKeyId!==keyId)return null;
   if(entries.has(d.releaseId)||seqs.has(d.sequence))return null;
   const row={id:d.releaseId,channel:d.channel,signer:keyId,manifest,signature,manifest_sha:createHash('sha256').update(manifest).digest('hex'),
     package_sha:d.packageSha256,package_bytes:d.packageBytes,seq:d.sequence,version:d.version};
   // Permit future or expired entries in the catalog without admitting them now. Verify against signed notBefore.
   const from=Date.parse(d.notBefore),until=Date.parse(d.expiresAt),url=pinnedProdArtifact(profile,v.artifactUrl,row.id,row.package_sha);
   if(!Number.isFinite(from)||!Number.isFinite(until)||until<=from||!url||!verifyProdRelease(row,keyId,publicKey,from,profile.channel))return null;
   entries.set(row.id,{row,url});seqs.add(row.seq);
  }
 }catch{return null;}
 const valid=(id)=>{const e=entries.get(id);return e&&verifyProdRelease(e.row,keyId,publicKey,clock(),profile.channel)?e:null;};
 async function get(id,sha){const e=valid(id);return e?.row.package_sha===sha?e.url:null;}
 async function verifiedObject(id){
  const e=valid(id);if(!e)return null;
  try{
   const res=await request(e.url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{accept:'application/zip','accept-encoding':'identity'}});
   const bytes=e.row.package_bytes;
   if(res.status!==200||!res.body||!/^application\/(?:zip|x-zip-compressed|octet-stream)(?:;|$)/i.test(res.headers.get('content-type')??'')||
      res.headers.get('content-length')!==String(bytes)||!['','identity'].includes(res.headers.get('content-encoding')??'')){await res.body?.cancel();return null;}
   const read=res.body.getReader(),h=createHash('sha256'),parts=[];let n=0;
   try{for(;;){const part=await read.read();if(part.done)break;n+=part.value.length;if(n>bytes||n>MAX){await read.cancel();return null;}h.update(part.value);parts.push(Buffer.from(part.value));}}finally{read.releaseLock();}
   if(n!==bytes||h.digest('hex')!==e.row.package_sha||!valid(id))return null;
   return {row:{...e.row,manifest:Buffer.from(e.row.manifest),signature:Buffer.from(e.row.signature)},bytes:Buffer.concat(parts,n)};
  }catch{return null;}
 }

 async function lookupVerifiedProductionObject(id){return (await verifiedObject(id))?.row??null;}
 const latestSeed=(min,layout='legacy')=>Array.from(entries.keys()).map(id=>valid(id)?.row).filter(r=>r&&r.seq>min&&seedLayout(r)===layout).sort((a,b)=>b.seq-a.seq)[0]??null;
 // Only release metadata is returned; signed storage URLs remain server-only.
 const listApprovedReleases=()=>Array.from(entries.keys()).flatMap(id=>{
  const r=valid(id)?.row;
  return r?[{id:r.id,version:r.version,sequence:r.seq}]:[];
 }).sort((a,b)=>b.sequence-a.sequence);
 return {objectGrant:{get},ingress:{lookupVerifiedProductionObject,listApprovedReleases},latestSeed,async downloadSeed(id){return (await verifiedObject(id))?.bytes??null;},approvedSeed(x){const v=valid(x.releaseId)?.row;return v&&v.seq===x.sequence&&v.package_sha===x.packageSha256?v:null;}};
}
export function bindProductionOta({profile,env,prisma,verifyProcessProof,request=fetch,clock=Date.now,scheduledDeviceId=/** @type {string|null} */(null)}){
 const canary=profile?.fleet?null:profile?.deviceId;
 if((!canary&&!profile?.fleet)||!prisma||typeof verifyProcessProof!=='function')return {store:null,objectGrant:null};
 const keyId=env.SIG_OTA_SIGNER_ID,publicKey=env.SIG_OTA_SIGNER_PUBLIC_KEY;
 const storage=createProdOtaCatalog({profile,raw:env.SIG_OTA_RELEASE_CATALOG,keyId,publicKey,request,clock});
 const live=env.SIG_OTA_LIVE_CATALOG==='1'?createLiveOtaCatalog({profile,prisma,keyId,publicKey,storageKey:env.SUPABASE_SERVICE_ROLE_KEY,request,clock,makeCatalog:createProdOtaCatalog}):null;
 const durable=permanentSeed({raw:env.SIG_OTA_PERMANENT_BOOTSTRAP,profile,keyId,publicKey,clock});
 const sharedDurable=permanentSeed({raw:env.SIG_OTA_PERMANENT_BOOTSTRAP_SHARED_V3,profile,keyId,publicKey,clock});
 const tbDurable=permanentSeed({raw:env.SIG_OTA_PERMANENT_BOOTSTRAP_TB_SHARED_V3,profile,keyId,publicKey,clock});
 const authorizedSeeds=[durable,sharedDurable,tbDurable].filter(r=>r&&completeSeed(r));
 if(!storage&&!live&&!authorizedSeeds.length)return {store:null,objectGrant:null};
 const ingress=live?{
  eligible:(tx,id,d,baseline)=>live.eligible(tx,id,d,baseline),
  async listApprovedReleases(tx,d,baseline){
   const combined=[...await live.list(tx,d,baseline),...(storage?.ingress.listApprovedReleases()??[])];
   const seen=new Set();
   return combined.sort((a,b)=>b.sequence-a.sequence).filter(x=>!seen.has(x.sequence)&&seen.add(x.sequence));
  },
  async lookupVerifiedProductionObject(id,d){
   const hit=await live.load(id,d);
   return hit.managed?hit.value:await storage?.ingress.lookupVerifiedProductionObject(id)??null;
  }
 }:(storage?.ingress??{listApprovedReleases:()=>[],lookupVerifiedProductionObject:async()=>null});
 const objectGrant=live?{async get(id,sha){
  const hit=await live.object(id,sha);
  return hit.managed?hit.value:await storage?.objectGrant.get(id,sha)??null;
 }}:(storage?.objectGrant??{get:async()=>null});
 const store=createProdOtaStore({prisma,channel:profile.channel,canary,keyId,publicKey,ingress,verifyProcessProof,scheduledDeviceId});
 const seedFloor=layout=>authorizedSeeds.filter(r=>seedLayout(r)===layout).reduce((n,r)=>Math.max(n,r.seq),0);
 const bootstrap=store&&authorizedSeeds.length?{
  latest:(layout='legacy')=>seedFloor(layout)?storage?.latestSeed(seedFloor(layout),layout)??null:null,
  async download(id,hash,layout='legacy'){
   const latest=seedFloor(layout)?storage?.latestSeed(seedFloor(layout),layout):null;
   return latest?.id===id&&latest.manifest_sha===hash?storage.downloadSeed(id):null;
  }
 }:null;
 const approvedSeed=store&&(profile.fleet||canary)&&(authorizedSeeds.length||typeof env.SIG_OTA_BOOTSTRAP_RELEASE_ID==='string')?x=>{
  const durableMatch=authorizedSeeds.find(r=>x.releaseId===r.id&&x.sequence===r.seq&&x.packageSha256===r.package_sha);if(durableMatch)return durableMatch;
  if(x.releaseId===env.SIG_OTA_BOOTSTRAP_RELEASE_ID)return storage?.approvedSeed(x)??null;
  const latest=[bootstrap?.latest('legacy'),bootstrap?.latest('hpp-settlement-v3'),bootstrap?.latest('shared-session-v3')].find(r=>r&&x.releaseId===r.id&&x.sequence===r.seq&&x.packageSha256===r.package_sha);
  return latest??null;
 }:null;
 return {store,objectGrant:store?objectGrant:null,approvedSeed,bootstrap};
}
