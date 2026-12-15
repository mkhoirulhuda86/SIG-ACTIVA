import type {NextRequest} from 'next/server';
import {AgentError,body,fail,reply} from '@/lib/hpp/agent-server';
import {armUpdate,claimUpdate,finishUpdate,isId,isToken,observation,otaDevice,requireConfig,updateHeartbeat,verifyCanaryHealth} from '@/lib/desktop-agent/ota-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 try{
  const cfg=requireConfig(),id=await otaDevice(req,cfg),b=await body(req),keys=Object.keys(b).sort().join(',');
  if(b.protocol!==1)throw new AgentError('Protokol tidak sah.',400);
  if(b.action==='heartbeat'&&keys==='action,healthy,packageSha256,protocol,sequence,startId,version')return reply(await updateHeartbeat(cfg,id,b));
  if(b.action==='canaryHealth'&&keys==='action,healthy,packageSha256,protocol,sequence,startId,version')return reply(await verifyCanaryHealth(cfg,id,b));
  if(b.action==='claim'&&keys==='action,claimToken,protocol'&&isToken(b.claimToken))return reply(await claimUpdate(cfg,id,b.claimToken));
  if(b.action==='arm'&&keys==='action,claimToken,protocol,restartNonce,targetId'&&isId(b.targetId)&&isToken(b.claimToken)&&isToken(b.restartNonce))
   return reply(await armUpdate(cfg,id,b.targetId,b.claimToken,b.restartNonce));
  if(b.action==='finish'&&keys==='action,healthy,outcome,packageSha256,protocol,restartNonce,sequence,startId,targetId,version'&&isId(b.targetId)&&isToken(b.restartNonce)&&(b.outcome==='SUCCEEDED'||b.outcome==='ROLLED_BACK'))
   return reply(await finishUpdate(id,b.targetId,b.restartNonce,b.outcome,observation(b),cfg));
  throw new AgentError('Aksi tidak sah.',400);
 }catch(e){return fail(e);}
}
