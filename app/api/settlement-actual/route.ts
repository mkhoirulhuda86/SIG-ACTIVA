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
    const devices=await prisma.desktopAgentDevice.findMany({
        where:{revokedAt:null},
        select:{id:true,name:true,revokedAt:true},
        orderBy:{name:'asc'},
    });
    const jobs=await readActual(devices.map(d=>d.id),preference.hiddenBefore);
    return reply({postingEnabled:true,defaultDeviceId:devices.some(d=>d.id===cfg.deviceId)?cfg.deviceId:(devices[0]?.id??''),companies:cfg.companies,devices,jobs,history:{...preference,canClear:jobs.some(job=>job.historyClearable)}});
  }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
  try {
    const cfg=config(), actor=await user(req, true), value=await body(req);
    const keys=Object.keys(value).sort().join(',');
    if(!['ack,company,period,year','ack,company,deviceId,period,year'].includes(keys)||value.ack!=='POST'||
      (value.company!=='2000'&&value.company!=='7000')||typeof value.year!=='number'||typeof value.period!=='number'||
      (value.deviceId!==undefined&&typeof value.deviceId!=='string'))
      throw new AgentError('Pilih company dan periode Settlement yang valid.',400);
    let deviceId=typeof value.deviceId==='string'?value.deviceId:undefined;
    if(deviceId===undefined){
      const since=new Date(Date.now()-45000);
      const preferred=cfg.preferredDeviceId?await prisma.desktopAgentDevice.findFirst({where:{id:cfg.preferredDeviceId,revokedAt:null,runtimeState:'READY',lastSeenAt:{gt:since}},select:{id:true}}):null;
      const ready=preferred??await prisma.desktopAgentDevice.findFirst({where:{revokedAt:null,runtimeState:'READY',lastSeenAt:{gt:since}},orderBy:[{lastSeenAt:'desc'},{id:'asc'}],select:{id:true}});
      const fallback=ready??await prisma.desktopAgentDevice.findFirst({where:{revokedAt:null},orderBy:[{lastSeenAt:{sort:'desc',nulls:'last'}},{id:'asc'}],select:{id:true}});
      if(!fallback)throw new AgentError('Pasangkan Desktop Agent terlebih dahulu.',409);
      deviceId=fallback.id;
    }
    const target=scopeSettlementDevice(cfg,deviceId);
    if(!target)throw new AgentError('Perangkat tidak diizinkan untuk Settlement.',403);
    return reply({job:await enqueueActual(target,actor.id,{company:value.company,year:value.year,period:value.period})},201);
  }catch(e){return fail(e);}
}
