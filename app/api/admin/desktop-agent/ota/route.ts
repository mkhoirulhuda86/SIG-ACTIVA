import type {NextRequest} from 'next/server';
import {AgentError,body,fail,reply,user} from '@/lib/hpp/agent-server';
import {isId,listUpdates,queueUpdate,requireConfig} from '@/lib/desktop-agent/ota-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 try{const cfg=requireConfig(),actor=await user(req,false,true);if(actor.id!==cfg.admin)throw new AgentError('Akses ditolak.',403);return reply(await listUpdates(cfg));}
 catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
 try{
  const cfg=requireConfig(),actor=await user(req,true,true);
  if(actor.id!==cfg.admin)throw new AgentError('Akses ditolak.',403);
  const b=await body(req);
  if(Object.keys(b).sort().join(',')!=='action,deviceIds,releaseId'||b.action!=='assign'||!Array.isArray(b.deviceIds)||!b.deviceIds.every(isId)||!isId(b.releaseId))
   throw new AgentError('Pilih rilis dan perangkat yang sah.',400);
  return reply(await queueUpdate(cfg,actor.id,b.deviceIds,b.releaseId),202);
 }catch(e){return fail(e);}
}
