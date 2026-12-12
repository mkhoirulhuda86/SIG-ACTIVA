import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { enqueueTb,tbEnabled,tbHistory,validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { matchesProductionTbScope, productionTbArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import { parseTbJobScope } from '@/lib/cost-structure/agent/tb-protocol';
import { body,fail,reply } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';

export async function GET(request:NextRequest){
  const config=productionTbArchiveConfig(process.env);
  if(!config||!tbEnabled())return reply({error:'Sinkronisasi TB belum aktif'},404);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const id=request.nextUrl.searchParams.get('deviceId');
  if(id===null) {
    try{
      const devices=await prisma.desktopAgentDevice.findMany({where:{id:config.deviceId,revokedAt:null},select:{id:true,name:true,runtimeState:true,lastSeenAt:true},orderBy:{name:'asc'},take:30});
      const companies=(['7000','2000'] as const).filter(companyCode=>matchesProductionTbScope({companyCode,fiscalYear:2026,fiscalPeriod:11}));
      return reply({devices,companies});
    }catch(e){return fail(e);}
  }
  if(!validTbId(id)||id!==config.deviceId)return reply({error:'Perangkat tidak valid'},400);
  try { return reply({items:await tbHistory(prisma,id)}); } catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  const config=productionTbArchiveConfig(process.env);
  if(!config||!tbEnabled())return reply({error:'Sinkronisasi TB belum aktif'},404);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Invalid request origin'},403);
  try {
    const data=await body(request), scope=parseTbJobScope(data.scope);
    if(!scope||!validTbId(data.deviceId)||data.deviceId!==config.deviceId)return reply({error:'Company, periode, atau perangkat tidak valid'},400);
    return reply({job:await enqueueTb(data.deviceId,auth.user.uid,scope)},201);
  } catch(e){return fail(e);}
}
