// Production OTA protocol candidate; no live storage/DB adapter included.
import {otaScope} from './ota-environment.mjs';
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PROOF=/^[A-Za-z0-9_-]{86,342}$/;
const HASH=/^[a-f0-9]{64}$/;
const str=(x,re)=>typeof x==='string'&&re.test(x);
const isSeq=x=>Number.isSafeInteger(x)&&x>0&&x<=2147483647;
const exact=(x,keys)=>!!x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).sort().join(',')===keys;
async function tinyJson(req){
 if(req.headers.get('content-type')?.split(';')[0]!=='application/json'||!req.body)throw new Error('body');
 const rr=req.body.getReader(), dec=new TextDecoder('utf-8',{fatal:true});let raw='',len=0;
 try{for(;;){const c=await rr.read();if(c.done)break;len+=c.value.byteLength;if(len>1024){await rr.cancel();throw new Error('body');}raw+=dec.decode(c.value,{stream:true});}return JSON.parse(raw+dec.decode());}finally{rr.releaseLock();}
}
// services.store is a local, reviewed server adapter, never selected by user input or a config value.
// It MUST recheck signed registry references, scoped device, row-lock barrier, and Read Committed transactions.
export function makeProdOtaHandlers({profile,user,device,reply,store,authFailure}){
 const no=()=>reply({error:'OTA Production belum tersedia.'},404);
 const bad=()=>reply({error:'Permintaan OTA tidak sah.'},400);
 const allowed=req=>!!profile&&req.nextUrl.origin===profile.origin;
 const adminDevice=(req)=>profile?.fleet?req.nextUrl.searchParams.get('deviceId'):profile?.deviceId;
 const read=async req=>{
  if(!allowed(req))return no();let actor;
  try{actor=await user(req,false,true);}catch(e){return authFailure(e);}
  const d=adminDevice(req);
  if(!store||!otaScope(profile,req.nextUrl.origin,d))return no();try{return reply(await store.list(d,actor.id));}catch{return reply({error:'Status OTA tidak tersedia.'},503);}
 };
 const adminWrite=async req=>{
  if(!allowed(req))return no();let actor;
  try{actor=await user(req,true,true);}catch(e){return authFailure(e);}
  const d=adminDevice(req);
  if(!store||!otaScope(profile,req.nextUrl.origin,d))return no();let x;
  try{x=await tinyJson(req);}catch{return bad();}
  if(!exact(x,'action,releaseId')||!str(x.releaseId,ID)||!['publish','enqueue'].includes(x.action))return bad();
  try{
   const v=await store[x.action](d,actor.id,x.releaseId);
   return v?reply(v,202):reply({error:'Rilis atau perangkat belum siap.'},409);
  }catch{return reply({error:'Perintah OTA tidak terkonfirmasi.'},503);}
 };
 const machine=async req=>{
  if(!allowed(req))return no();let id;
  try{id=await device(req);}catch(e){return authFailure(e);}
  if(!otaScope(profile,req.nextUrl.origin,id)||!store)return no();let x;
  try{x=await tinyJson(req);}catch{return bad();}
  if(x?.protocol!==1)return bad();
  if(x.action==='idleHeartbeat'){
   if(!exact(x,'action,protocol'))return bad();
   // Device-authenticated transport only. SAP status and business job admission are not changed.
   try{return reply({ok:true,otaIdle:true,deviceId:id,ota:await store.heartbeatHint(id)});}
   catch{return reply({error:'Heartbeat OTA tidak tersedia.'},503);}
  }
  const tuple=()=>str(x.startId,ID)&&isSeq(x.sequence)&&str(x.packageSha256,HASH);
  const obs=()=>tuple()&&x.healthy===true;
  const nonce=()=>str(x.restartNonce,/^[A-Za-z0-9_-]{43}$/)&&Buffer.from(x.restartNonce,'base64url').toString('base64url')===x.restartNonce;
  const lease=()=>str(x.targetId,ID)&&str(x.generation,ID);
  const valid=x.action==='baselineChallenge'&&exact(x,'action,packageSha256,protocol,sequence,startId')&&tuple()||
   x.action==='heartbeat'&&exact(x,'action,healthy,packageSha256,proof,protocol,restartNonce,sequence,startId')&&nonce()&&obs()&&str(x.proof,PROOF)||
   x.action==='claim'&&str(x.claimToken,HASH)&&(
     (exact(x,'action,claimToken,protocol,releaseId,targetId')&&str(x.releaseId,ID)&&str(x.targetId,ID))||
     (profile.channel==='staging'&&exact(x,'action,claimToken,protocol')))||
   x.action==='arm'&&exact(x,'action,claimToken,generation,protocol,restartNonce,targetId')&&lease()&&str(x.claimToken,HASH)&&str(x.restartNonce,HASH)&&x.claimToken!==x.restartNonce||
   x.action==='finish'&&exact(x,'action,attempt,generation,healthy,outcome,packageSha256,proof,protocol,restartNonce,sequence,startId,targetId')&&lease()&&obs()&&isSeq(x.attempt)&&str(x.proof,PROOF)&&str(x.restartNonce,HASH)&&['SUCCEEDED','ROLLED_BACK'].includes(x.outcome);
  if(!valid)return bad();
  try{return reply(await store.machine(id,x));}catch{return reply({error:'Status OTA tidak terkonfirmasi.'},503);}
 };
 return {read,adminWrite,machine};
}
