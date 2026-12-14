import type {NextRequest} from 'next/server';
import {AgentError,body,device,fail} from '@/lib/hpp/agent-server';
import {artifactAccess,isId,isToken,requireConfig} from '@/lib/desktop-agent/ota-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 try{
  const cfg=requireConfig(),id=await device(req),b=await body(req);
  if(Object.keys(b).sort().join(',')!=='claimToken,protocol,targetId'||b.protocol!==1||!isId(b.targetId)||!isToken(b.claimToken))throw new AgentError('Akses paket tidak sah.',400);
  const m=await artifactAccess(cfg,id,b.targetId,b.claimToken);
  const key=process.env.DESKTOP_AGENT_OTA_STAGING_STORAGE_TOKEN;
  if(!key)throw new AgentError('Penyimpanan staging belum tersedia.',404);
  // Pinned isolated staging project and deterministic content-addressed object, never a supplied URL.
  const url='https://'+cfg.ref+'.supabase.co/storage/v1/object/authenticated/desktop-agent-ota/'+m.releaseId+'/'+m.digest+'.zip';
  const response=await fetch(url,{headers:{Authorization:'Bearer '+key},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(120000)});
  if(!response.ok||!response.body||Number(response.headers.get('content-length'))!==m.bytes)throw new AgentError('Panjang paket tidak sesuai manifest.',409);
  let bytes=0;
  const checkSize=new TransformStream<Uint8Array,Uint8Array>({
   transform(chunk,ctl){bytes+=chunk.byteLength;if(bytes>m.bytes)ctl.error(new Error('Paket terlalu besar.'));else ctl.enqueue(chunk);},
   flush(ctl){if(bytes!==m.bytes)ctl.error(new Error('Paket terputus.'));}
  });
  return new Response(response.body.pipeThrough(checkSize),{headers:{'Cache-Control':'private, no-store','Content-Type':'application/zip','Content-Length':String(m.bytes),'X-Content-Type-Options':'nosniff'}});
 }catch(e){return fail(e);}
}
