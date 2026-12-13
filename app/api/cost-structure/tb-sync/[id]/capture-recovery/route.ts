import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { tb7000FormPilot } from '@/lib/cost-structure/agent/tb7000-form-pilot';
import { validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { body, fail, reply, AgentError } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';

// Explicit staging operator action, never automatically retry a failed SAP job.
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const config=tb7000FormPilot();
  if(!config)return reply({error:'Pemulihan job uji belum aktif.'},404);
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const {id}=await params;
  if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
  try{
    const form=await body(request);
    const sha=form.checkpointSha256;
    if(typeof sha!=='string'||!/^[a-f0-9]{64}$/.test(sha))
      throw new AgentError('Sertakan bukti checkpoint dari agent yang terdaftar.',422);
    return await prisma.$transaction(async tx=>{
      const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
        WHERE id=${config.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
      if(!device)throw new AgentError('Agent staging belum terdaftar.',409);
      const [job]=await tx.$queryRaw<{completedAt:string}[]>`SELECT "completedAt"::text AS "completedAt"
        FROM public.cost_tb_agent_jobs WHERE id=${id}::uuid AND status='FAILED' AND "deviceId"=${device.id}
          AND "requestedById"=${auth.user.uid} AND "companyCode"=${config.scope.companyCode}
          AND "fiscalYear"=${config.scope.fiscalYear} AND "fiscalPeriod"=${config.scope.fiscalPeriod} FOR UPDATE`;
      if(!job?.completedAt)throw new AgentError('Job asal tidak dapat dilanjutkan.',409);
      const [row]=await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_request_capture_recovery(
        ${id}::uuid,${device.id}::varchar,${auth.user.uid}::integer,${job.completedAt}::timestamptz,${sha}::text) AS ok`;
      if(!row?.ok)throw new AgentError('Job sudah dipulihkan, kedaluwarsa, atau bentrok dengan antrean.',409);
      return reply({id,status:'QUEUED',phase:'SAP_CAPTURE_RECOVERY'});
    });
  }catch(e){return fail(e);}
}
