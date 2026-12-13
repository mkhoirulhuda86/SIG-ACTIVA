import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { tb7000CaptureRecoveryPilot,tb7000FullCaptureRecoveryJob } from '@/lib/cost-structure/agent/tb7000-form-pilot';
import { validTbId } from '@/lib/cost-structure/agent/tb-queue';
import { body, fail, reply, AgentError } from '@/lib/hpp/agent-server';
import { prisma } from '@/lib/prisma';

// Explicit staging operator action, never automatically retry a failed SAP job.
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const config=tb7000CaptureRecoveryPilot();
  if(!config)return reply({error:'Pemulihan job uji belum aktif.'},404);
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const {id}=await params;
  if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
  try{
    const form=await body(request);
    const sha=form.checkpointSha256;
    const full=form.checkpointKind==='FULL_NATIVE';
    const native=form.nativeCheckpointSha256;
    if(Object.keys(form).length!==(full?3:1)||typeof sha!=='string'||!/^[a-f0-9]{64}$/.test(sha)||
       (full&&(typeof native!=='string'||!/^[a-f0-9]{64}$/.test(native)||native===sha)))
      throw new AgentError('Sertakan bukti checkpoint dari agent yang terdaftar.',422);
    const pinnedFullJob=tb7000FullCaptureRecoveryJob();
    if(!full&&pinnedFullJob===id)
      throw new AgentError('Job ini memerlukan bukti checkpoint lengkap.',422);
    if(full&&pinnedFullJob!==id)
      throw new AgentError('Pemulihan checkpoint lengkap tidak tersedia untuk job ini.',403);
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
      if(full){
        const binding=JSON.stringify({checkpointKind:'FULL_NATIVE',nativeCheckpointSha256:native});
        const saved=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs
          SET summary=jsonb_set(summary,'{captureRecovery}',(summary->'captureRecovery')||${binding}::jsonb)
          WHERE id=${id}::uuid AND "deviceId"=${device.id} AND "requestedById"=${auth.user.uid}
            AND status='QUEUED' AND summary#>>'{captureRecovery,checkpointSha256}'=${sha}`;
        if(saved!==1)throw new AgentError('Checkpoint lengkap belum dapat diikat ke job ini.',409);
      }
      return reply({id,status:'QUEUED',phase:'SAP_CAPTURE_RECOVERY',...(full?{checkpointKind:'FULL_NATIVE'}:{})});
    });
  }catch(e){return fail(e);}
}
