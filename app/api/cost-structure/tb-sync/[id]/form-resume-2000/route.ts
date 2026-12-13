import type {NextRequest} from 'next/server';
import {requireCostStructurePrepare} from '@/lib/cost-structure/auth';
import {loadDesktopMaster} from '@/lib/cost-structure/agent/desktop-master';
import {desktopMasterHashes} from '@/lib/cost-structure/agent/desktop-workbook';
import {buildTb2000ResumeSnapshot,tb2000FormAdjustmentTargets} from '@/lib/cost-structure/agent/tb2000-form-resume';
import {tb2000FormPilot} from '@/lib/cost-structure/agent/tb2000-form-pilot';
import {validTbId} from '@/lib/cost-structure/agent/tb-queue';
import {body,fail,reply,AgentError} from '@/lib/hpp/agent-server';
import {prisma} from '@/lib/prisma';

type Params={params:Promise<{id:string}>};
export async function GET(request:NextRequest,{params}:Params){
 const config=tb2000FormPilot();
 if(!config)return reply({error:'Uji lanjutan TB 2000 belum aktif.'},404);
 const auth=await requireCostStructurePrepare(request);
 if('error' in auth)return auth.error;
 const {id}=await params;
 if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
 try{
  const [job]=await prisma.$queryRaw<{sourceSha256:string}[]>`SELECT
   j.summary#>>'{formCapture,sourceSha256}' AS "sourceSha256"
   FROM public.cost_tb_agent_jobs j JOIN public.desktop_agent_devices d ON j."deviceId"=d.id
   WHERE j.id=${id}::uuid AND j."deviceId"=${config.deviceId} AND d."revokedAt" IS NULL
     AND j."requestedById"=${auth.user.uid} AND j."companyCode"='2000'
     AND j."fiscalYear"=${config.scope.fiscalYear} AND j."fiscalPeriod"=${config.scope.fiscalPeriod}
     AND j.status='WAITING_FORM'`;
  if(!job)return reply({error:'Job belum menunggu penyesuaian atau sudah diteruskan.'},409);
  const master=await loadDesktopMaster(prisma,config.scope);
  if(!master)return reply({error:'Master periode belum tersedia.'},409);
  return reply({sourceSha256:job.sourceSha256,approvedAdjustments:master.adjustments.length,
   materials:[],simulateAdjustment:false,adjustmentTargets:tb2000FormAdjustmentTargets(master)});
 }catch(e){return fail(e);}
}

export async function POST(request:NextRequest,{params}:Params){
 const config=tb2000FormPilot();
 if(!config)return reply({error:'Uji lanjutan TB 2000 belum aktif.'},404);
 if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
 const auth=await requireCostStructurePrepare(request);
 if('error' in auth)return auth.error;
 const actor=auth.user.uid,{id}=await params;
 if(!validTbId(id))return reply({error:'Job tidak valid.'},400);
 try{
  const form=await body(request);
  return reply(await prisma.$transaction(async tx=>{
   const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
     WHERE id=${config.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
   if(!device)throw new AgentError('Perangkat staging belum siap.',409);
   const [job]=await tx.$queryRaw<{sourceSha256:string;capturedAt:string}[]>`SELECT
    summary#>>'{formCapture,sourceSha256}' AS "sourceSha256",summary#>>'{formCapture,capturedAt}' AS "capturedAt"
    FROM public.cost_tb_agent_jobs WHERE id=${id}::uuid AND "deviceId"=${device.id}
     AND "requestedById"=${actor} AND "companyCode"='2000' AND "fiscalYear"=${config.scope.fiscalYear}
     AND "fiscalPeriod"=${config.scope.fiscalPeriod} AND status='WAITING_FORM' FOR UPDATE`;
   if(!job)throw new AgentError('Job belum menunggu penyesuaian atau sudah diteruskan.',409);
   const master=await loadDesktopMaster(tx,config.scope);
   if(!master)throw new AgentError('Master periode belum tersedia.',409);
   let snapshot;
   try{
    snapshot=buildTb2000ResumeSnapshot({jobId:id,scope:config.scope,sourceSha256:job.sourceSha256,capturedAt:Number(job.capturedAt)},
      master,form,Date.now(),desktopMasterHashes(master).adjustmentSha256);
   }catch(e){throw new AgentError(e instanceof Error?e.message:'Penyesuaian tidak valid.',422);}
   const [saved]=await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb2000_resume_form(${id}::uuid,
     ${device.id}::varchar,${actor}::integer,${job.sourceSha256}::text,${JSON.stringify(snapshot)}::jsonb) AS ok`;
   if(!saved?.ok)throw new AgentError('Job berubah, muat ulang formulir.',409);
   return {id,status:'QUEUED',phase:'FORM_RESUME'};
  }));
 }catch(e){return fail(e);}
}
