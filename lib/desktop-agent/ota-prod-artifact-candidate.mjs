import {createHash} from 'node:crypto';
import {pinnedProdArtifact} from './ota-prod-server-scope-candidate.mjs';
import {otaScope} from './ota-environment.mjs';
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const H=/^[a-f0-9]{64}$/;
const MAX=8*1024*1024;
function limitedJson(req){
 return (async()=>{
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json'||!req.body)throw Error('request');
  const r=req.body.getReader();let bytes=0,parts=[];
  try{for(;;){const x=await r.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>512){await r.cancel();throw Error('request');}parts.push(Buffer.from(x.value));}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,bytes)));
  }finally{r.releaseLock();}
 })();
}
export function makeProdArtifactRoute({profile,device,fail,store,objectGrant,request=fetch}){
 const reply=(status)=>Response.json({error:'Paket OTA tidak tersedia.'},{status,headers:{'Cache-Control':'private, no-store'}});
 return async function POST(req){
  if(!otaScope(profile,req.nextUrl.origin,profile?.deviceId)||!store||!objectGrant)return reply(404);
  let id;try{id=await device(req)}catch(e){return fail(e);}
  if(!otaScope(profile,req.nextUrl.origin,id))return reply(404);
  let data;try{data=await limitedJson(req)}catch{return reply(400);}
  if(!data||Object.keys(data).sort().join(',')!=='claimToken,generation,protocol,targetId'||data.protocol!==1||
    ![data.generation,data.targetId].every(x=>typeof x==='string'&&ID.test(x))||typeof data.claimToken!=='string'||!H.test(data.claimToken))return reply(400);
  try{
   const a=await store.authorizeArtifact(id,data);if(!a||!ID.test(a.id)||!H.test(a.sha)||!Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>MAX)return reply(404);
   const url=pinnedProdArtifact(profile,await objectGrant.get(a.id,a.sha),a.id,a.sha);if(!url)return reply(404);
   // No account token, signed URL only. Never permit redirect or transparent decompression.
   const up=await request(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{accept:'application/zip','accept-encoding':'identity'}});
   if(up.status!==200||!up.body||!/^application\/(?:zip|x-zip-compressed|octet-stream)(?:;|$)/i.test(up.headers.get('content-type')??'')||
      up.headers.get('content-length')!==String(a.bytes)||!['','identity'].includes(up.headers.get('content-encoding')??'')){
    await up.body?.cancel();return reply(502);
   }
   const r=up.body.getReader(),h=createHash('sha256');let n=0,parts=[];
   try{
    for(;;){const x=await r.read();if(x.done)break;n+=x.value.byteLength;if(n>a.bytes){await r.cancel();return reply(502);}
     h.update(x.value);parts.push(Buffer.from(x.value));}
   }finally{r.releaseLock();}
   if(n!==a.bytes||h.digest('hex')!==a.sha)return reply(502);
   // Re-check claim after streaming so a lease hit while fetching cannot serve a stale attempt.
   if(!await store.artifactClaimStillValid(id,data,a))return reply(409);
   return new Response(Buffer.concat(parts,n),{headers:{'Cache-Control':'private, no-store','Content-Type':'application/zip','Content-Length':String(n),'X-Content-Type-Options':'nosniff'}});
  }catch{return reply(503);} // Never log signed URL or fetch cause.
 };
}
