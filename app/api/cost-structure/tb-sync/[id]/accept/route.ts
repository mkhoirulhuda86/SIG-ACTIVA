import type { NextRequest } from 'next/server';
import { requireCostStructureReview } from '@/lib/cost-structure/auth';
import { acceptTbReview } from '@/lib/cost-structure/agent/accept-tb-review';
import { validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { fail, reply } from '@/lib/hpp/agent-server';

export async function POST(request:NextRequest, context:{params:Promise<{id:string}>}){
  const auth=await requireCostStructureReview(request);
  if('error' in auth)return auth.error;
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
  const {id}=await context.params;
  const payload=await request.json().catch(()=>null);
  if(!validTbId(id)||payload?.confirm!==true)return reply({error:'Konfirmasi hasil TB diperlukan.'},400);
  try { return reply(await acceptTbReview(id,auth.user.uid)); } catch(e) { return fail(e); }
}
