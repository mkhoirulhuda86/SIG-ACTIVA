import type {NextRequest} from 'next/server';
import {AgentError,body,fail} from '@/lib/hpp/agent-server';
import {artifactAccess,isId,isToken,otaDevice,requireConfig} from '@/lib/desktop-agent/ota-server';
import {signedStageObject} from '@/lib/desktop-agent/ota-signed-object.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 try{
  const cfg=requireConfig(),id=await otaDevice(req,cfg),b=await body(req);
  if(Object.keys(b).sort().join(',')!=='claimToken,protocol,targetId'||b.protocol!==1||!isId(b.targetId)||!isToken(b.claimToken))throw new AgentError('Akses paket tidak sah.',400);
  const m=await artifactAccess(cfg,id,b.targetId,b.claimToken);
  // Preview URL is server-only, short-lived and bound to this exact private object.
  const key=process.env.DESKTOP_AGENT_OTA_STAGING_STORAGE_TOKEN;
  const url=cfg.ownerTrial?signedStageObject(process.env.DESKTOP_AGENT_OTA_STAGING_SIGNED_OBJECTS,cfg.ref,m.releaseId,m.digest):
    (key?'https://'+cfg.ref+'.supabase.co/storage/v1/object/authenticated/desktop-agent-ota/'+m.releaseId+'/'+m.digest+'.zip':null);
  if(!url)throw new AgentError('Penyimpanan staging belum tersedia.',404);
  // Never log a signed URL, including via a fetch exception cause.
  const response=await fetch(url,{headers:cfg.ownerTrial?undefined:{Authorization:'Bearer '+key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)}).catch(()=>null);
  if(!response)throw new AgentError('Penyimpanan staging belum tersedia.',503);
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))!==m.bytes)throw new AgentError('Panjang paket tidak sesuai manifest.',409);
  let bytes=0;
  const checkSize=new TransformStream<Uint8Array,Uint8Array>({
   transform(chunk,ctl){bytes+=chunk.byteLength;if(bytes>m.bytes)ctl.error(new Error('Paket terlalu besar.'));else ctl.enqueue(chunk);},
   flush(ctl){if(bytes!==m.bytes)ctl.error(new Error('Paket terputus.'));}
  });
  return new Response(response.body.pipeThrough(checkSize),{headers:{'Cache-Control':'private, no-store','Content-Type':'application/zip','Content-Length':String(m.bytes),'X-Content-Type-Options':'nosniff'}});
 }catch(e){return fail(e);}
}
