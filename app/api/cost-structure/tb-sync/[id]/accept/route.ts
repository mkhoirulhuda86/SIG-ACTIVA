import type { NextRequest } from 'next/server';
import { requireCostStructureReview } from '@/lib/cost-structure/auth';
import { acceptTbReview,keepActiveTbReview } from '@/lib/cost-structure/agent/accept-tb-review';
import { validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { fail, reply } from '@/lib/hpp/agent-server';

export async function POST(request:NextRequest, context:{params:Promise<{id:string}>}){
  const auth=await requireCostStructureReview(request);
  if('error' in auth)return auth.error;
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
  const {id}=await context.params;
  const payload=await request.json().catch(()=>null);
  if(!validTbId(id)||payload?.confirm!==true)return reply({error:'Konfirmasi hasil TB diperlukan.'},400);
  const replace=payload?.replace;
  if(replace!==undefined&&(!replace||!Number.isSafeInteger(replace.runId)||replace.runId<1||
    !Number.isSafeInteger(replace.uploadId)||replace.uploadId<1))
    return reply({error:'Versi pengganti tidak valid.'},400);
  if(payload?.decision!==undefined&&payload.decision!=='KEEP_CURRENT')return reply({error:'Keputusan review tidak valid.'},400);
  if(payload?.decision==='KEEP_CURRENT'&&!replace)return reply({error:'Versi aktif harus ditentukan.'},400);
  try {
    return reply(payload?.decision==='KEEP_CURRENT'?await keepActiveTbReview(id,auth.user.uid,replace):await acceptTbReview(id,auth.user.uid,replace));
  } catch(e) { return fail(e); }
}
