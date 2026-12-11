import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { enqueueTb,tbEnabled,tbHistory,validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { parseTbJobScope } from '@/lib/cost-structure/agent/tb-preview';
import { body,fail,reply } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';

export async function GET(request:NextRequest){
  if(!tbEnabled())return reply({error:'TB Sync belum aktif di staging'},404);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const id=request.nextUrl.searchParams.get('deviceId');
  if(id===null) {
    try{
      const devices=await prisma.desktopAgentDevice.findMany({where:{revokedAt:null},select:{id:true,name:true,runtimeState:true,lastSeenAt:true},orderBy:{name:'asc'},take:30});
      return reply({devices});
    }catch(e){return fail(e);}
  }
  if(!validTbId(id))return reply({error:'Perangkat tidak valid'},400);
  try { return reply({items:await tbHistory(prisma,id)}); } catch(e){return fail(e);}
}
export async function POST(request:NextRequest){
  if(!tbEnabled())return reply({error:'TB Sync belum aktif di staging'},404);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Invalid request origin'},403);
  try {
    const data=await body(request), scope=parseTbJobScope(data.scope);
    if(!scope||!validTbId(data.deviceId))return reply({error:'Company, periode, atau perangkat tidak valid'},400);
    return reply({job:await enqueueTb(data.deviceId,auth.user.uid,scope)},201);
  } catch(e){return fail(e);}
}
