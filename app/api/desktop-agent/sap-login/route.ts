import type {NextRequest} from 'next/server';
import {AgentError,body,device,fail,reply} from '@/lib/hpp/agent-server';
import {isDesktopId,isSapLoginClaim,isSapLoginOutcome,remoteSapLoginConfig} from '@/lib/desktop-agent/sap-login-policy';
import {claimSapLogin,finishSapLogin} from '@/lib/desktop-agent/sap-login-server';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 if(!remoteSapLoginConfig())return reply({error:'Disabled'},404);
 try{
  const id=await device(req),b=await body(req);
  if(b.protocol!==1)throw new AgentError('Invalid protocol',400);
  if(b.action==='claim'&&Object.keys(b).length===2)return reply(await claimSapLogin(id));
  if(b.action==='finish'&&Object.keys(b).length===5&&isDesktopId(b.jobId)&&isSapLoginClaim(b.claim)&&isSapLoginOutcome(b.outcome))
   return reply(await finishSapLogin(id,b.jobId,b.claim,b.outcome));
  throw new AgentError('Invalid action',400);
 }catch(e){return fail(e);}
}
