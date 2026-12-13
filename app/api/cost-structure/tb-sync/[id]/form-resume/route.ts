import {validateScopedNoProductionGi} from '@/lib/cost-structure/agent/tb7000-scoped-no-production-gi';
import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import { loadDesktopMaster } from '@/lib/cost-structure/agent/desktop-master';
import { desktopMasterHashes } from '@/lib/cost-structure/agent/desktop-workbook';
import { buildTb7000ResumeSnapshot } from '@/lib/cost-structure/agent/tb7000-form-resume';
import { appendTb7000FormAdjustment,tb7000FormAdjustmentTargets } from '@/lib/cost-structure/agent/tb7000-form-adjustment';
import { validateTb7000DmoInactivity } from '@/lib/cost-structure/agent/tb7000-dmo-inactivity';
import {TB7000_SIMULATED_DMO,permitsTb7000Simulation} from '@/lib/cost-structure/agent/tb7000-simulation';
import {validateNoProductionGi} from '@/lib/cost-structure/agent/tb7000-no-production-gi';
import { sameDmoMaterial } from '@/lib/cost-structure/dmo/draft';
import { tb7000FormPilot } from '@/lib/cost-structure/agent/tb7000-form-pilot';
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
    const [row]=await prisma.$queryRaw<{sourceSha256:string;simulationMode:string|null;scopedForm:boolean|null;dmoInactivity:unknown;dmoNoProductionGi:unknown}[]>`SELECT
      j.summary#>>'{formCapture,sourceSha256}' as "sourceSha256", j.summary#>'{formCapture,dmoInactivity}' as "dmoInactivity", j.summary#>'{formCapture,dmoNoProductionGi}' as "dmoNoProductionGi", j."compactPlan"->>'simulationMode' as "simulationMode", (j."compactPlan"->'scopedForm'='true'::jsonb) as "scopedForm"
      FROM public.cost_tb_agent_jobs j JOIN public.desktop_agent_devices d ON j."deviceId"=d.id
      WHERE j.id=${id}::uuid AND j."deviceId"=${config.deviceId} AND d."revokedAt" IS NULL
       AND j."requestedById"=${auth.user.uid} AND j."companyCode"='7000'
       AND j."fiscalYear"=${config.scope.fiscalYear} AND j."fiscalPeriod"=${config.scope.fiscalPeriod} AND j.status='WAITING_FORM'`;
    if(!row||Boolean(row.scopedForm)!==config.scopedForm)return reply({error:'Job belum menunggu form atau sudah diteruskan.'},409);
    if(config.scopedForm&&(row.simulationMode||row.dmoInactivity))
      throw new AgentError('Bukti simulasi atau pengecualian bukan bagian dari form periode umum.',409);
    const master=await loadDesktopMaster(prisma,config.scope);
    if(!master)return reply({error:'Master periode belum tersedia.'},409);
    const inactivity=row.dmoInactivity==null?undefined:validateTb7000DmoInactivity(row.dmoInactivity,
      {jobId:id,scope:config.scope,sourceSha256:row.sourceSha256},config.materials,config.dmoCollectorSha256);
    const inactiveMaterials=inactivity?.materials.map(entry=>entry.material)??[];
    const noProductionGi=row.dmoNoProductionGi==null?undefined:config.scopedForm?
      validateScopedNoProductionGi(row.dmoNoProductionGi,{jobId:id,scope:config.scope,sourceSha256:row.sourceSha256},config.scopedNoProductionGi):
      validateNoProductionGi(row.dmoNoProductionGi,{jobId:id,scope:config.scope,sourceSha256:row.sourceSha256},config.noProductionGi);
    const inactiveSet=new Set([...inactiveMaterials,...(noProductionGi?[noProductionGi.material]:[])].map(sameDmoMaterial));
    return reply({sourceSha256:row.sourceSha256,inactiveMaterials,noProductionGiMaterial:noProductionGi?.material,simulatedDmo:row.simulationMode===TB7000_SIMULATED_DMO,approvedAdjustments:master.adjustments.length,materials:config.materials.filter(m=>!inactiveSet.has(sameDmoMaterial(m))),simulateAdjustment:config.simulateAdjustment,adjustmentTargets:config.simulateAdjustment?[]:tb7000FormAdjustmentTargets(master)});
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
      const [job]=await tx.$queryRaw<{sourceSha256:string;capturedAt:string;simulationMode:string|null;scopedForm:boolean|null;dmoInactivity:unknown;dmoNoProductionGi:unknown}[]>`SELECT
        summary#>>'{formCapture,sourceSha256}' as "sourceSha256",summary#>>'{formCapture,capturedAt}' as "capturedAt",
        summary#>'{formCapture,dmoInactivity}' as "dmoInactivity", summary#>'{formCapture,dmoNoProductionGi}' as "dmoNoProductionGi", "compactPlan"->>'simulationMode' as "simulationMode",
        ("compactPlan"->'scopedForm'='true'::jsonb) as "scopedForm"
        FROM public.cost_tb_agent_jobs WHERE id=${id}::uuid AND "deviceId"=${device.id}
        AND "requestedById"=${actor} AND "companyCode"='7000' AND "fiscalYear"=${config.scope.fiscalYear} AND "fiscalPeriod"=${config.scope.fiscalPeriod}
        AND status='WAITING_FORM' FOR UPDATE`;
      if(!job||Boolean(job.scopedForm)!==config.scopedForm)throw new AgentError('Job belum menunggu form atau sudah diteruskan.',409);
      if(config.scopedForm&&(job.simulationMode||job.dmoInactivity))
        throw new AgentError('Bukti simulasi atau pengecualian bukan bagian dari form periode umum.',409);
      if(job.simulationMode&&(job.simulationMode!==TB7000_SIMULATED_DMO||!permitsTb7000Simulation(config.scope)))
        throw new AgentError('Simulasi DMO tidak aktif.',403);
      const master=await loadDesktopMaster(tx,config.scope);
      if(!master)throw new AgentError('Master periode belum tersedia.',409);
      let inputMaster=master;
      if(!config.simulateAdjustment&&form.simulateHppAdjustment===true)throw new AgentError('Simulasi adjustment tidak aktif.',422);
      if(config.simulateAdjustment){
        if(form.jobAdjustment!=null)throw new AgentError('Penyesuaian job terpisah dari mode simulasi.',422);
        if(form.simulateHppAdjustment!==true)throw new AgentError('Konfirmasi adjustment khusus simulasi diperlukan.',422);
        const adjustmentAmount=typeof form.adjustmentAmount==='string'?form.adjustmentAmount.trim():'';
        if(!/^[1-9]\d{0,6}$/.test(adjustmentAmount))throw new AgentError('Masukkan nominal simulasi rupiah bulat (1 sampai 9.999.999).',422);
        if(master.adjustments.length)throw new AgentError('Uji memerlukan periode staging tanpa adjustment aktif.',409);
        const matches=master.natures.filter(n=>n.active&&n.groupCode==='HPP'&&n.natureCode==='H01');
        if(matches.length!==1)throw new AgentError('Subgrup bahan baku tidak unik pada master Oktober.',409);
        const [target]=matches;
        // One private simulation, never an official cost_adjustments record.
        inputMaster={...master,adjustments:[{
          adjustmentId:1,impactKind:'HPP_BASIS_AND_NATURE' as const,costGroupId:target.costGroupId,
          natureId:target.natureId,groupCode:target.groupCode,natureCode:target.natureCode,coaId:null,
          amount:adjustmentAmount+'.00',reason:'SIMULASI: penyesuaian Bahan Baku',reference:'UJI-7000-2026-10',
          targetActive:true,natureCalculationType:target.calculationType,
        }]};
      }
      if(Object.hasOwn(form,'dmoInactivity')||Object.hasOwn(form,'inactiveMaterials')||Object.hasOwn(form,'dmoNoProductionGi')||Object.hasOwn(form,'noProductionGiMaterial'))
        throw new AgentError('Status material hanya dapat berasal dari tangkapan SAP.',422);
      let snapshot;
      try {
        if(!config.simulateAdjustment)inputMaster=appendTb7000FormAdjustment(master,form.jobAdjustment);
        const inactivity=job.dmoInactivity==null?undefined:validateTb7000DmoInactivity(job.dmoInactivity,
          {jobId:id,scope:config.scope,sourceSha256:job.sourceSha256},config.materials,config.dmoCollectorSha256);
        const noProductionGi=job.dmoNoProductionGi==null?undefined:config.scopedForm?
          validateScopedNoProductionGi(job.dmoNoProductionGi,{jobId:id,scope:config.scope,sourceSha256:job.sourceSha256},config.scopedNoProductionGi):
          validateNoProductionGi(job.dmoNoProductionGi,{jobId:id,scope:config.scope,sourceSha256:job.sourceSha256},config.noProductionGi);
        snapshot=buildTb7000ResumeSnapshot({jobId:id,scope:config.scope,sourceSha256:job.sourceSha256,capturedAt:Number(job.capturedAt)},
          inputMaster,{dmo:form.dmo,giRule:form.giRule,giReference:form.giReference,submittedAt:Date.now()},
          desktopMasterHashes(master).adjustmentSha256,config.materials,inactivity,job.simulationMode===TB7000_SIMULATED_DMO,noProductionGi);
      } catch(e) {throw new AgentError(e instanceof Error?e.message:'Input form tidak valid.',422);}
      const [written]=config.scopedForm?await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_scoped_resume_form(
        ${id}::uuid,${device.id}::varchar,${actor}::int,${job.sourceSha256}::text,
        ${config.scope.fiscalYear}::int,${config.scope.fiscalPeriod}::int,${JSON.stringify(snapshot)}::jsonb) AS ok`:
        await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_resume_form(${id}::uuid,
        ${device.id}::varchar,${actor}::integer,${job.sourceSha256}::text,${JSON.stringify(snapshot)}::jsonb) AS ok`;
      if(!written?.ok)throw new AgentError('Job berubah, muat ulang formulir.',409);
      return {id,status:'QUEUED',phase:'FORM_RESUME'};
    });
    return reply(result);
  }catch(e){return fail(e);}
}
