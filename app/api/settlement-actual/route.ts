import type { NextRequest } from 'next/server';
import { AgentError, body, fail, reply, user } from '@/lib/hpp/agent-server';
import { actualConfig, enqueueActual, readActual } from '@/lib/settlement/actual-queue';

export const runtime='nodejs';
function config(){
  const value=actualConfig();
  if(!value)throw new AgentError('Production Run belum aktif.',404);
  return value;
}
export async function GET(req:NextRequest){
  try {const cfg=config();await user(req,false,true);return reply({companies:cfg.companies,jobs:await readActual(cfg)});}
  catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  try {
    const cfg=config(), actor=await user(req,true,true), value=await body(req);
    if(Object.keys(value).sort().join(',')!=='ack,company,period,year'||value.ack!=='POST'||
      (value.company!=='2000'&&value.company!=='7000')||typeof value.year!=='number'||typeof value.period!=='number')
      throw new AgentError('Konfirmasi posting dan cakupan periode wajib diisi.',400);
    return reply({job:await enqueueActual(cfg,actor.id,{company:value.company,year:value.year,period:value.period})},201);
  }catch(e){return fail(e);}
}
