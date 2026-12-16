import type { NextRequest } from 'next/server';
import { AgentError, body, fail, reply, user } from '@/lib/hpp/agent-server';
import { actualConfig } from '@/lib/settlement/actual-queue';
import { saveSettlementHistoryPreference } from '@/lib/settlement/history-preference';
export const runtime='nodejs';

export async function POST(req:NextRequest){
 try{
  const actor=await user(req,true);
  if(!actualConfig())throw new AgentError('Production Run belum aktif.',404);
  const value=await body(req);
  if(Object.keys(value).join(',')!=='action'||(value.action!=='CLEAR'&&value.action!=='RESTORE'))
   throw new AgentError('Tindakan histori tidak valid.',400);
  return reply(await saveSettlementHistoryPreference(actor.id,value.action));
 }catch(e){return fail(e);}
}
