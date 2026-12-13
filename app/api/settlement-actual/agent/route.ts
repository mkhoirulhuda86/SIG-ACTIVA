import type { NextRequest } from 'next/server';
import { AgentError, body, device, fail, reply } from '@/lib/hpp/agent-server';
import { actualConfig, claimActual, finishActual, heartbeatActual, permitPosting } from '@/lib/settlement/actual-queue';
import { scopeSettlementDevice } from '@/lib/settlement/actual-device-policy';

export const runtime='nodejs';
export async function POST(req:NextRequest){
  try {
    const main=actualConfig();
    if(!main)throw new AgentError('Production Run belum aktif.',404);
    const cfg=scopeSettlementDevice(main,await device(req));
    if(!cfg)throw new AgentError('Perangkat tidak diizinkan untuk Settlement.',403);
    const b=await body(req);
    if(b.protocol!==1)throw new AgentError('Protokol tidak sah.',400);
    if(b.action==='heartbeat') return reply({ok:true,...await heartbeatActual(cfg)});
    if(b.action==='poll' && b.state==='READY') return reply({job:await claimActual(cfg)});
    if(typeof b.jobId!=='string'||typeof b.lease!=='string')throw new AgentError('Job dan lease wajib diisi.',400);
    if(b.action==='authorize' && typeof b.manifest==='string' && typeof b.orderCount==='number')
      return reply(await permitPosting(cfg,b.jobId,b.lease,b.manifest,b.orderCount));
    if(b.action==='complete') return reply(await finishActual(cfg,b.jobId,b.lease,b.result));
    throw new AgentError('Aksi tidak sah.',400);
  }catch(e){return fail(e);}
}
