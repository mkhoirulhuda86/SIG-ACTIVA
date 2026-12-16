import type { NextRequest } from 'next/server';
import { AgentError, body, fail, reply, user } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';
import { actualConfig, enqueueActual, readActual } from '@/lib/settlement/actual-queue';
import { readSettlementHistoryPreference } from '@/lib/settlement/history-preference';
import { scopeSettlementDevice } from '@/lib/settlement/actual-device-policy';

export const runtime='nodejs';
// Settlement shares the finance operator policy: Admin System and Staff Accounting.
function config(){
  const value=actualConfig();
  if(!value)throw new AgentError('Production Run belum aktif.',404);
  return value;
}
export async function GET(req:NextRequest){
  try {
    if(process.env.VERCEL==='1'&&process.env.VERCEL_ENV==='preview'&&process.env.NEXT_PUBLIC_SETTLEMENT_DEVICE_PICKER_PREVIEW==='1'){
      await user(req);
      return reply({postingEnabled:false,defaultDeviceId:'preview-agent-a',companies:['2000','7000'],devices:[
        {id:'preview-agent-a',name:'Agent SAP A · contoh',revokedAt:null},
        {id:'preview-agent-b',name:'Agent SAP B · contoh',revokedAt:null},
      ],jobs:[]});
    }
    const cfg=config();
    const viewer=await user(req);
    const preference=await readSettlementHistoryPreference(viewer.id);
    const [devices,jobs]=await Promise.all([
      prisma.desktopAgentDevice.findMany({
        where:{id:{in:cfg.eligibleDeviceIds}},
        select:{id:true,name:true,revokedAt:true},
        orderBy:{name:'asc'},
      }),
      readActual(cfg,preference.hiddenBefore),
    ]);
    return reply({postingEnabled:true,defaultDeviceId:cfg.deviceId,companies:cfg.companies,devices,jobs,history:{...preference,canClear:jobs.some(job=>job.historyClearable)}});
  }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  try {
    const cfg=config(), actor=await user(req, true), value=await body(req);
    if(Object.keys(value).sort().join(',')!=='ack,company,deviceId,period,year'||value.ack!=='POST'||
      (value.company!=='2000'&&value.company!=='7000')||typeof value.year!=='number'||typeof value.period!=='number'||
      typeof value.deviceId!=='string')
      throw new AgentError('Konfirmasi posting, perangkat dan cakupan periode wajib diisi.',400);
    const target=scopeSettlementDevice(cfg,value.deviceId);
    if(!target)throw new AgentError('Perangkat tidak diizinkan untuk Settlement.',403);
    return reply({job:await enqueueActual(target,actor.id,{company:value.company,year:value.year,period:value.period})},201);
  }catch(e){return fail(e);}
}
