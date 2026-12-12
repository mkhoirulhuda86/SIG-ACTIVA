import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { compactTbEnabled,validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { fail,reply } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';
import { createHash } from 'node:crypto';

export async function GET(req:NextRequest,ctx:{params:Promise<{id:string}>}){
  if(!compactTbEnabled())return reply({error:'Compact TB belum aktif'},404);
  const auth=await requireCostStructurePrepare(req);
  if('error' in auth)return auth.error;
  const {id}=await ctx.params;
  if(!validTbId(id))return reply({error:'Permintaan tidak ditemukan'},404);
  try{
    const row=await prisma.costTbAgentJob.findFirst({where:{id,requestedById:auth.user.uid,status:'REVIEW'},
      select:{compactPacket:true,resultHash:true}});
    if(!row?.compactPacket||createHash('sha256').update(row.compactPacket).digest('hex')!==row.resultHash)
      return reply({error:'Hasil compact belum tersedia'},404);
    return new Response(row.compactPacket,{headers:{'Content-Type':'application/json','Content-Disposition':'attachment; filename="TB-compact.json"',
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }catch(e){return fail(e);}
}
