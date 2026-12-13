import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { loadDesktopMaster } from '@/lib/cost-structure/agent/desktop-master';
import { desktopMasterHashes } from '@/lib/cost-structure/agent/desktop-workbook';
import { buildTb7000ResumeSnapshot } from '@/lib/cost-structure/agent/tb7000-form-resume';
import { tb7000FormPilot,tb7000PilotScope } from '@/lib/cost-structure/agent/tb7000-form-pilot';
import {validTbId} from '@/lib/cost-structure/agent/tb-queue';
import {body,fail,reply,AgentError} from '@/lib/hpp/agent-server';
import {prisma} from '@/lib/prisma';

export async function GET(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const config=tb7000FormPilot();
  if(!config)return reply({error:'Uji lanjutan TB belum aktif.'},404);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const {id}=await params;
  if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
  try{
    const [row]=await prisma.$queryRaw<{sourceSha256:string}[]>`SELECT
      j.summary#>>'{formCapture,sourceSha256}' as "sourceSha256"
      FROM public.cost_tb_agent_jobs j JOIN public.desktop_agent_devices d ON j."deviceId"=d.id
      WHERE j.id=${id}::uuid AND j."deviceId"=${config.deviceId} AND d."revokedAt" IS NULL
       AND j."requestedById"=${auth.user.uid} AND j."companyCode"='7000'
       AND j."fiscalYear"=2026 AND j."fiscalPeriod"=10 AND j.status='WAITING_FORM'`;
    if(!row)return reply({error:'Job belum menunggu form atau sudah diteruskan.'},409);
    const master=await loadDesktopMaster(prisma,tb7000PilotScope);
    if(!master)return reply({error:'Master periode belum tersedia.'},409);
    return reply({sourceSha256:row.sourceSha256,approvedAdjustments:master.adjustments.length,materials:config.materials});
  }catch(e){return fail(e);}
}

export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
  const config=tb7000FormPilot();
  if(!config)return reply({error:'Uji lanjutan TB belum aktif.'},404);
  if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
  const auth=await requireCostStructurePrepare(request);
  if('error' in auth)return auth.error;
  const {id}=await params;
  if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
  const actor=auth.user.uid;
  try{
    const form=await body(request);
    const result=await prisma.$transaction(async tx=>{
      const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
        WHERE id=${config.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
      if(!device)throw new AgentError('Perangkat staging belum siap.',409);
      const [job]=await tx.$queryRaw<{sourceSha256:string;capturedAt:string}[]>`SELECT
        summary#>>'{formCapture,sourceSha256}' as "sourceSha256",summary#>>'{formCapture,capturedAt}' as "capturedAt"
        FROM public.cost_tb_agent_jobs WHERE id=${id}::uuid AND "deviceId"=${device.id}
        AND "requestedById"=${actor} AND "companyCode"='7000' AND "fiscalYear"=2026 AND "fiscalPeriod"=10
        AND status='WAITING_FORM' FOR UPDATE`;
      if(!job)throw new AgentError('Job belum menunggu form atau sudah diteruskan.',409);
      const master=await loadDesktopMaster(tx,tb7000PilotScope);
      if(!master)throw new AgentError('Master periode belum tersedia.',409);
      if(form.simulateHppAdjustment!==true)throw new AgentError('Konfirmasi adjustment khusus simulasi diperlukan.',422);
      const adjustmentAmount=typeof form.adjustmentAmount==='string'?form.adjustmentAmount.trim():'';
      if(!/^[1-9]\d{0,6}$/.test(adjustmentAmount))throw new AgentError('Masukkan nominal simulasi rupiah bulat (1 sampai 9.999.999).',422);
      if(master.adjustments.length)throw new AgentError('Uji memerlukan periode staging tanpa adjustment aktif.',409);
      const matches=master.natures.filter(n=>n.active&&n.groupCode==='HPP'&&n.natureCode==='H01');
      if(matches.length!==1)throw new AgentError('Subgrup bahan baku tidak unik pada master Oktober.',409);
      const [target]=matches;
      // One private simulation, never an official cost_adjustments record.
      const testMaster={...master,adjustments:[{
        adjustmentId:1,impactKind:'HPP_BASIS_AND_NATURE' as const,costGroupId:target.costGroupId,
        natureId:target.natureId,groupCode:target.groupCode,natureCode:target.natureCode,coaId:null,
        amount:adjustmentAmount+'.00',reason:'SIMULASI: penyesuaian Bahan Baku',reference:'UJI-7000-2026-10',
        targetActive:true,natureCalculationType:target.calculationType,
      }]};
      let snapshot;
      try {
        snapshot=buildTb7000ResumeSnapshot({jobId:id,scope:tb7000PilotScope,sourceSha256:job.sourceSha256,capturedAt:Number(job.capturedAt)},
          testMaster,{dmo:form.dmo,giRule:form.giRule,giReference:form.giReference,submittedAt:Date.now()},
          desktopMasterHashes(master).adjustmentSha256,config.materials);
      } catch(e) {throw new AgentError(e instanceof Error?e.message:'Input form tidak valid.',422);}
      const [written]=await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_resume_form(${id}::uuid,
        ${device.id}::varchar,${actor}::integer,${job.sourceSha256}::text,${JSON.stringify(snapshot)}::jsonb) AS ok`;
      if(!written?.ok)throw new AgentError('Job berubah, muat ulang formulir.',409);
      return {id,status:'QUEUED',phase:'FORM_RESUME'};
    });
    return reply(result);
  }catch(e){return fail(e);}
}
