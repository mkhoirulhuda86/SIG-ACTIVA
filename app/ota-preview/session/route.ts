import type {NextRequest} from 'next/server';
import {prisma} from '@/lib/prisma';
import {ownerConfig,ownerReply,ownerSession,sameOwnerOrigin} from '@/lib/desktop-agent/ota-owner-link';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const host=ownerConfig(req),session=ownerSession(req);
 if(!host||!session)return ownerReply({status:'UNAVAILABLE'},404);
 try{const [r]=await prisma.$queryRaw<{status:string}[]>`SELECT desktop_ota.preview_owner_status(${session},${host}) AS status`;
 const status=r?.status??'UNAVAILABLE';
 return ownerReply({status:['READY_1','PENDING_1','READY_2','PENDING_2','COMPLETE','BLOCKED'].includes(status)?status:'UNAVAILABLE'});}
 catch{return ownerReply({status:'UNAVAILABLE'},403);}
}
export async function POST(req:NextRequest){
 const host=ownerConfig(req);
 const session=ownerSession(req);
 if(!host||!session||!sameOwnerOrigin(req,host)||process.env.DESKTOP_AGENT_OTA_ENABLED!=='1')return ownerReply({status:'UNAVAILABLE',reason:'ACCESS'},403);
 if(req.headers.get('content-type')?.split(';')[0]!=='application/json'||!req.body)return ownerReply({status:'UNAVAILABLE',reason:'INVALID_ACTION'},400);
 let ordinal:1|2;
 try{
  const reader=req.body.getReader(),decoder=new TextDecoder();let body='',size=0;
  try{for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>64){await reader.cancel();return ownerReply({status:'UNAVAILABLE',reason:'INVALID_ACTION'},400);}body+=decoder.decode(chunk.value,{stream:true});}body+=decoder.decode();}
  finally{reader.releaseLock();}
  const payload=JSON.parse(body);
  if(!payload||Object.keys(payload).length!==1||(payload.ordinal!==1&&payload.ordinal!==2))return ownerReply({status:'UNAVAILABLE',reason:'INVALID_ACTION'},400);
  ordinal=payload.ordinal;
 }catch{return ownerReply({status:'UNAVAILABLE',reason:'INVALID_ACTION'},400);}
 try{
  const [r]=await prisma.$queryRaw<{accepted:boolean}[]>`SELECT desktop_ota.assign_preview_owner_grant(${session},${host},${ordinal}::integer) AS accepted`;
  if(r?.accepted===true)return ownerReply({status:ordinal===1?'PENDING_1':'PENDING_2'},202);
  return ownerReply({status:'UNAVAILABLE',reason:'NOT_READY'},409);
 }catch(e){
  const code=e&&typeof e==='object'&&'code' in e&&typeof e.code==='string'&&/^P\d{4}$/.test(e.code)?e.code:'UNKNOWN';
  console.error('[OTA preview owner action]',code);
  return ownerReply({status:'UNAVAILABLE',reason:'TEMPORARY'},503);
 }
}
