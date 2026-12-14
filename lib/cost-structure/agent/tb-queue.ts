import {restoreTb2000AdditiveRetry,tb2000AdditiveRetryPin,TB2000_ADDITIVE_RETRY} from './tb2000-form-retry';
import {supportsScopedNoProductionGi,validateScopedNoProductionGi,type Tb7000ScopedNoProductionGi} from './tb7000-scoped-no-production-gi';
import {bindTbFormArtifacts,readPublishableTbForm,sameTbFormArtifacts} from './tb-form-publication';
import {deriveTb7000MaterializePlan,matchesMaterializeProof,materializeProof,tb7000MaterializePin,type Tb7000MaterializePin} from './tb7000-materialize';
import { compareTbToActive } from './tb-active-comparison';
import {matchesNativeTbFiscalScope} from './tb-workbook-period';
import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { AgentError, equalHash, secret, sha } from '@/lib/hpp/agent-server';
import { parseWorkbook } from '@/lib/cost-structure/parsers';
import { costStructureStorage } from '@/lib/cost-structure/storage/supabase-storage';
import { parseTbSourceMode, parseTbJobScope, TB_EXTRACT_KIND, type TbJobScope } from './tb-protocol';

import { matchesProductionTbScope, tbRuntimeArchiveConfig, tbScopeKey } from './tb-production-release';

import {tb2000JanuaryStageJobPin,usesTbStagingDatabase} from './tb-staging-database';
import {matchesTb7000ScopedCaptureWindow,tb7000ScopedCaptureWindow,canResumeTb7000Form,tb7000CaptureRecoveryPilot,tb7000FullCaptureRecoveryJob,tb7000FormPilot} from './tb7000-form-pilot';
import {canResumeTb2000Form,tb2000FormPilot} from './tb2000-form-pilot';
import { TB7000_SIMULATED_DMO,canReportTb7000Simulation,permitsTb7000Simulation } from './tb7000-simulation';
import {supportsNoProductionGi,validateNoProductionGi,type Tb7000NoProductionGi} from './tb7000-no-production-gi';
import {validateTb7000DmoInactivity,type Tb7000DmoInactivity} from './tb7000-dmo-inactivity';
import { selectablePairedTbScopes } from './tb-period-capability';

type Queryable = Pick<typeof prisma,'$queryRaw'|'$executeRaw'>;
type Pending = TbJobScope & {id:string;createdAt:Date};
import {archiveTbEnabled, signTbWorkbookDownload, signTbWorkbookUpload, tbArchivePath, verifyTbWorkbook} from './tb-archive';
import type { DesktopMaster } from './desktop-workbook';
type Revision = {baseId:string;sourceSha256:string;sourceMode:'SAP_LIVE'|'LOCAL_FIXTURE';key:string};
type FormResume={provenance?:typeof TB7000_SIMULATED_DMO;inputsSha256:string;sourceSha256:string;dmoInactivity?:Tb7000DmoInactivity;dmoNoProductionGi?:Tb7000NoProductionGi|Tb7000ScopedNoProductionGi;baselineAdjustmentSha256?:string;adjustments:DesktopMaster['adjustments']};
type TbMaster = DesktopMaster & {simulationMode?:typeof TB7000_SIMULATED_DMO;workbookRevision?:Revision;needsForm?:true;scopedForm?:true;formResume?:FormResume};
type Result = Pending & {requestedById:number;status:string; leaseHash:string|null; leaseUntil:Date|null; resultHash:string|null; compactPlan:TbMaster|null; summary:unknown};
type ArchivedWorkbook = { sha256:string; size:number; sourceWithSeparateAdjustments:boolean; revised?:boolean };
function mergeFormMaster(plan:TbMaster|null,summary:unknown):TbMaster|null{
  const form=plan?.needsForm&&(summary as {formResume?:FormResume}|null)?.formResume;
  return plan&&form?{...plan,adjustments:form.adjustments,formResume:form}:plan;
}

export const compactTbEnabled=()=>archiveTbEnabled();
export const tbEnabled=()=>compactTbEnabled();
export const validTbId=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);

export async function tbState(tx:Queryable,id:string,compactCapable=false,revisionCapable=false,revisionOnly=false,scopes: readonly TbJobScope[]=[],formResumeCapable=false,captureRecoveryCapable=false,dmoCollectorSha256='',form2000Capable=false,form2000RetryCapable=false,form7000SimulationCapable=false,noProductionGiCollectorSha256='',fullCaptureRecoveryJob='',form7000RetryJob='',scopedForm7000=false) {
  const [row]=await tx.$queryRaw<{active:boolean;oldest:Date|null;revisionQueued:boolean;resume2000Queued:boolean}[]>`SELECT
    EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil">now()) AS active,
    (SELECT min("createdAt") FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='QUEUED'
      AND ((NOT ${compactTbEnabled()} AND "compactPlan" IS NULL) OR (${compactCapable} AND "compactPlan" IS NOT NULL))
      AND (${revisionCapable} OR NOT COALESCE("compactPlan" ? 'workbookRevision',false))
      AND (${formResumeCapable} OR NOT COALESCE("compactPlan" ? 'needsForm', false))
      AND ("companyCode"<>'7000' OR NOT COALESCE("compactPlan" ? 'needsForm',false) OR
           COALESCE("compactPlan"->'scopedForm'='true'::jsonb,false)=${scopedForm7000})
      AND (${captureRecoveryCapable} OR NOT COALESCE(summary ? 'captureRecovery', false))
      AND (summary#>>'{captureRecovery,checkpointKind}' IS NULL OR
           (summary#>>'{captureRecovery,checkpointKind}'='FULL_NATIVE' AND id::text=${fullCaptureRecoveryJob}))
      AND NOT COALESCE(summary ? 'form7000Materialize',false)
      AND (NOT COALESCE(summary ? 'form7000Retry',false) OR id::text=${form7000RetryJob})
      AND (${form2000RetryCapable} OR NOT COALESCE(summary ? 'formRetry',false))
      AND (${form7000SimulationCapable} OR NOT COALESCE("compactPlan" ? 'simulationMode',false))
      AND (summary#>'{formResume,dmoInactivity}' IS NULL OR
           summary#>>'{formResume,dmoInactivity,collectorSha256}'=${dmoCollectorSha256})
      AND (summary#>'{formResume,dmoNoProductionGi}' IS NULL OR
           summary#>>'{formResume,dmoNoProductionGi,collectorSha256}'=${noProductionGiCollectorSha256})
      AND concat("companyCode",':',"fiscalYear",'-',lpad("fiscalPeriod"::text,2,'0'))=ANY(${scopes.map(tbScopeKey)}::text[])
      AND (NOT ${revisionOnly} OR "compactPlan" ? 'workbookRevision')) AS oldest,
    EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='QUEUED' AND concat("companyCode",':',"fiscalYear",'-',lpad("fiscalPeriod"::text,2,'0'))=ANY(${scopes.map(tbScopeKey)}::text[]) AND "compactPlan" ? 'workbookRevision') AS "revisionQueued",
    EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE ${form2000Capable} AND "deviceId"=${id}
      AND status='QUEUED' AND "companyCode"='2000' AND "compactPlan"->'needsForm'='true'::jsonb
      AND summary ? 'formResume' AND (${form2000RetryCapable} OR NOT COALESCE(summary ? 'formRetry',false)) AND concat("companyCode",':',"fiscalYear",'-',lpad("fiscalPeriod"::text,2,'0'))=ANY(${scopes.map(tbScopeKey)}::text[])) AS "resume2000Queued"`;
  return row??{active:false,oldest:null,revisionQueued:false,resume2000Queued:false};
}

export function tbRevisionEnabled() {
  return compactTbEnabled()&&archiveTbEnabled()&&process.env.COST_TB_REVISION_ENABLED==='true';
}

export async function enqueueTbRevisionForPeriod(periodId:number,actor:number,source?:{id:string;sha256:string}) {
  if(!tbRevisionEnabled())return {status:'NOT_ENABLED' as const};
  const period=await prisma.costPeriod.findUnique({where:{id:periodId},select:{company:{select:{companyCode:true}},fiscalYear:true,fiscalPeriod:true}});
  const scope=period?parseTbJobScope({companyCode:period.company.companyCode,fiscalYear:period.fiscalYear,fiscalPeriod:period.fiscalPeriod}):null;
  if(!scope)return {status:'WAITING_SOURCE' as const};
  return enqueueTbRevision(scope,actor,source);
}

export async function enqueueTbRevision(scope:TbJobScope,actor:number,source?:{id:string;sha256:string}) {
  if(!tbRevisionEnabled()||!matchesProductionTbScope(scope))return {status:'NOT_ENABLED' as const};
  const [base]=await prisma.$queryRaw<{id:string;deviceId:string;digest:string;mode:unknown}[]>`SELECT j.id,j."deviceId",j.summary#>>'{workbook,sha256}' AS digest,j.summary->>'sourceMode' AS mode
    FROM public.cost_tb_agent_jobs j JOIN public.desktop_agent_devices d ON d.id=j."deviceId" AND d."revokedAt" IS NULL
    WHERE j."companyCode"=${scope.companyCode} AND j."fiscalYear"=${scope.fiscalYear} AND j."fiscalPeriod"=${scope.fiscalPeriod} AND j."requestedById"=${actor}
    AND j.status='REVIEW' AND NOT COALESCE(j."compactPlan" ? 'simulationMode',false)
    AND j.summary->>'sourceMode'='SAP_LIVE' AND j.summary->>'kind'='compact' AND j.summary->'workbook' IS NOT NULL
    AND (NOT ${!!source} OR (j.id::text=${source?.id??''} AND j.summary#>>'{workbook,sha256}'=${source?.sha256??''}))
    AND NOT COALESCE(j."compactPlan" ? 'workbookRevision',false) ORDER BY (j.summary->>'sourceMode'='SAP_LIVE') DESC NULLS LAST,j."completedAt" DESC,j.id LIMIT 1`;
  const mode=parseTbSourceMode(base?.mode);
  if(!base||mode!=='SAP_LIVE'||!validTbId(base.id)||!validDigest(base.digest))return {status:'WAITING_SOURCE' as const};
  return prisma.$transaction(async tx=>{
    // Uses the same lock order as worker claim and completion.
    const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices WHERE id=${base.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
    if(!device || !(await selectablePairedTbScopes(tx,base.deviceId)).some(item=>tbScopeKey(item)===tbScopeKey(scope)))
      return {status:'WAITING_AGENT' as const};
    const {loadDesktopMaster}=await import('./desktop-master');
    const current=await loadDesktopMaster(tx,scope);
    if(!current?.adjustments.length)return {status:'WAITING_SOURCE' as const};
    const {desktopMasterHashes}=await import('./desktop-workbook');
    const pinned=desktopMasterHashes(current);
    const revision:Revision={baseId:base.id,sourceSha256:base.digest,sourceMode:mode,key:sha([base.id,base.digest,pinned.mappingSha256,pinned.adjustmentSha256].join(':'))};
    const [same]=await tx.$queryRaw<{id:string;status:string}[]>`SELECT id,status FROM public.cost_tb_agent_jobs
      WHERE "deviceId"=${base.deviceId} AND "requestedById"=${actor} AND "compactPlan"#>>'{workbookRevision,key}'=${revision.key} AND status IN ('REVIEW','RUNNING','QUEUED') LIMIT 1`;
    if(same)return {status:same.status==='REVIEW'?'READY' as const:'QUEUED' as const,jobId:same.id};
    // Newer adjustments supersede only pending revision jobs, never a SAP extract or archived review.
    await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),summary='{"reason":"REVISION_SUPERSEDED"}'::jsonb
      WHERE "deviceId"=${base.deviceId} AND "requestedById"=${actor} AND "companyCode"=${scope.companyCode}
      AND "fiscalYear"=${scope.fiscalYear} AND "fiscalPeriod"=${scope.fiscalPeriod} AND status='QUEUED' AND "compactPlan" ? 'workbookRevision'`;
    const plan=JSON.stringify({...current,workbookRevision:revision});
    if(Buffer.byteLength(plan)>1_000_000)return {status:'RETRY_REQUIRED' as const};
    const [job]=await tx.$queryRaw<{id:string}[]>`INSERT INTO public.cost_tb_agent_jobs (id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod","compactPlan")
      VALUES (${randomUUID()}::uuid,${base.deviceId},${actor},${scope.companyCode},${scope.fiscalYear},${scope.fiscalPeriod},${plan}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id`;
    return job?{status:'QUEUED' as const,jobId:job.id}:{status:'WAITING_AGENT' as const};
  });
}

const validDigest=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);

export async function tbHistory(tx:Queryable,id:string){
  return tx.$queryRaw<(Pending & {status:string; summary:unknown})[]>`SELECT id,"companyCode","fiscalYear","fiscalPeriod",status,"createdAt",
    CASE WHEN "compactPlan" ? 'simulationMode' THEN
      COALESCE(summary,'{}'::jsonb)-'formCapture'-'formResume'-'captureRecovery'-'form7000Retry'-'form7000Materialize'-'formArtifacts'||jsonb_build_object('simulationMode',"compactPlan"->'simulationMode')
      ELSE summary-'formCapture'-'formResume'-'captureRecovery'-'form7000Retry'-'form7000Materialize'-'formArtifacts' END AS summary FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} ORDER BY "createdAt" DESC LIMIT 60`;
}

export async function enqueueTb(id:string, actor:number, scope:TbJobScope,simulated=false){
  if(simulated&&!permitsTb7000Simulation(scope))throw new AgentError('Simulasi DMO tidak tersedia untuk periode ini.',403);
  if(!matchesProductionTbScope(scope)||!tbEnabled())throw new AgentError('Tarikan SAP belum tersedia untuk company dan periode tersebut.',400);
  if(tbRuntimeArchiveConfig(process.env)?.deviceId!==id)throw new AgentError('Desktop Agent belum diizinkan.',403);
  const january=scope.companyCode==='2000'&&scope.fiscalYear===2026&&scope.fiscalPeriod===1;
  const stageId=january?tb2000JanuaryStageJobPin(process.env):null;
  if(january&&!stageId)throw new AgentError('ID satu kali untuk uji Januari belum dikonfigurasi.',409);
  const pilot2000=scope.companyCode==='2000'?tb2000FormPilot():null;
  const needsForm=usesTbStagingDatabase(process.env)&&(scope.companyCode==='7000'||process.env.COST_TB2000_FORM_PILOT_ENABLED==='true');
  const pilot=needsForm?(scope.companyCode==='7000'?tb7000FormPilot():pilot2000):null;
  if(needsForm&&(!pilot||pilot.deviceId!==id||tbScopeKey(scope)!==tbScopeKey(pilot.scope)))throw new AgentError('Konfigurasi form uji belum lengkap; job tidak dibuat.',409);
  return prisma.$transaction(async tx=>{
    const [paired]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL FOR UPDATE`;
    if(!paired)throw new AgentError('Perangkat belum aktif.',409);
    const ready=await selectablePairedTbScopes(tx,id);
    if(!ready.some(item=>tbScopeKey(item)===tbScopeKey(scope)))throw new AgentError('Desktop Agent belum mendukung periode ini. Perbarui paket dan tunggu status tersambung.',409);
    const company=await tx.costCompany.findFirst({where:{companyCode:scope.companyCode,active:true},select:{id:true}});
    if(!company)throw new AgentError('Company belum tersedia.',409);
    const key={companyId:company.id,fiscalYear:scope.fiscalYear,fiscalPeriod:scope.fiscalPeriod};
    // The requested slot is initialized without touching any existing period data.
    if(!usesTbStagingDatabase(process.env))await tx.costPeriod.upsert({where:{companyId_fiscalYear_fiscalPeriod:key},update:{},create:{...key,
      periodStart:new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod-1,1)),
      periodEnd:new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod,0)),status:'NOT_STARTED'}});
    const compact=compactTbEnabled();
    const loaded=compact?await (await import('./desktop-master')).loadDesktopMaster(tx,scope):null;
    const scopedForm=scope.companyCode==='7000'&&((pilot as ReturnType<typeof tb7000FormPilot>)?.scopedForm===true);
    if(scopedForm&&simulated)throw new AgentError('Form periode umum tidak menerima simulasi.',409);
    const master=loaded&&needsForm?{...loaded,needsForm:true,...(scopedForm?{scopedForm:true}:{}),...(simulated?{simulationMode:TB7000_SIMULATED_DMO}:{})}:loaded;
    if(compact&&(!master||Buffer.byteLength(JSON.stringify(master),'utf8')>1_000_000))
      throw new AgentError('Master mapping belum siap untuk company/periode ini.',409);
    const [out]=await tx.$queryRaw<Pending[]>`INSERT INTO public.cost_tb_agent_jobs (id,"deviceId","requestedById","companyCode","fiscalYear","fiscalPeriod","compactPlan")
      SELECT ${stageId??randomUUID()}::uuid,d.id,${actor},${scope.companyCode},${scope.fiscalYear},${scope.fiscalPeriod},${master?JSON.stringify(master):null}::jsonb
      FROM public.desktop_agent_devices d JOIN public.cost_companies c ON c."companyCode"=${scope.companyCode} AND c.active
      WHERE d.id=${id} AND d."revokedAt" IS NULL ON CONFLICT DO NOTHING
      RETURNING id,"companyCode","fiscalYear","fiscalPeriod","createdAt"`;
    if(!out)throw new AgentError('Perangkat belum aktif, company tidak tersedia, atau periode sudah ada di antrean.',409);
    return out;
  });
}

export async function claimTb(tx:Queryable & Pick<typeof prisma,'costPeriod'|'costCoa'|'costCoaMapping'>,id:string,compactCapable=false,revisionCapable=false,revisionOnly=false,scopes: readonly TbJobScope[]=[],formResumeCapable=false,captureRecoveryCapable=false,dmoCollectorSha256='',resume2000Only=false,form2000RetryCapable=false,form7000SimulationCapable=false,noProductionGiCollectorSha256='',fullCaptureRecoveryJob='',form7000RetryJob='',materializePin:Tb7000MaterializePin|null=null,scopedForm7000=false){
  const materializeJob=materializePin?.jobId??'';
  const additiveRetryPin=resume2000Only&&form2000RetryCapable?tb2000AdditiveRetryPin():null;
  const additiveRetryJob=additiveRetryPin?.config.deviceId===id?additiveRetryPin.jobId:'';
  // The caller already holds the shared desktop_agent_devices row lock.
  await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED', "completedAt"=now(),"leaseUntil"=NULL,
    summary=COALESCE(summary,'{}'::jsonb)||'{"reason":"LEASE_EXPIRED"}'::jsonb WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil"<=now()
    AND (${form7000RetryJob}='' OR id::text=${form7000RetryJob})
    AND (${materializeJob}='' OR id::text=${materializeJob})`;
  const lease=secret(),leaseUntil=new Date(Date.now()+25*60_000);
  const [row]=await tx.$queryRaw<(Pending & {requestedById:number;compactPlan:TbMaster|null;summary:unknown})[]>`UPDATE public.cost_tb_agent_jobs SET status='RUNNING',"leaseHash"=${sha(lease)},"leaseUntil"=${leaseUntil}
    WHERE id=(SELECT id FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='QUEUED' AND ((NOT ${compactTbEnabled()} AND "compactPlan" IS NULL) OR (${compactCapable} AND "compactPlan" IS NOT NULL))
       AND (${revisionCapable} OR NOT COALESCE("compactPlan" ? 'workbookRevision',false))
      AND (${formResumeCapable} OR NOT COALESCE("compactPlan" ? 'needsForm', false))
      AND ("companyCode"<>'7000' OR NOT COALESCE("compactPlan" ? 'needsForm',false) OR
           COALESCE("compactPlan"->'scopedForm'='true'::jsonb,false)=${scopedForm7000})
      AND (${captureRecoveryCapable} OR NOT COALESCE(summary ? 'captureRecovery', false))
      AND (summary#>>'{captureRecovery,checkpointKind}' IS NULL OR
           (summary#>>'{captureRecovery,checkpointKind}'='FULL_NATIVE' AND id::text=${fullCaptureRecoveryJob}))
      AND ((${materializeJob}<>'' AND id::text=${materializeJob} AND summary ? 'form7000Materialize'
             AND summary ? 'form7000Retry' AND ${form7000RetryJob}=''
             AND (summary#>>'{form7000Materialize,previousFailureAt}')::timestamptz>statement_timestamp()-interval '2 hours') OR
           (${materializeJob}='' AND NOT COALESCE(summary ? 'form7000Materialize',false) AND
            ((${form7000RetryJob}='' AND NOT COALESCE(summary ? 'form7000Retry',false)) OR
             (${form7000RetryJob}<>'' AND id::text=${form7000RetryJob} AND summary ? 'form7000Retry'))))
      AND (${form2000RetryCapable} OR NOT COALESCE(summary ? 'formRetry',false))
      AND (COALESCE(summary#>>'{formRetry,protocol}','')<>${TB2000_ADDITIVE_RETRY} OR
        (id::text=${additiveRetryJob} AND (summary#>>'{formRetry,previousFailureAt}')::timestamptz>statement_timestamp()-interval '2 hours'))
      AND (${additiveRetryJob}='' OR (id::text=${additiveRetryJob} AND summary#>>'{formRetry,protocol}'=${TB2000_ADDITIVE_RETRY}))
      AND (${form7000SimulationCapable} OR NOT COALESCE("compactPlan" ? 'simulationMode',false))
      AND (summary#>'{formResume,dmoInactivity}' IS NULL OR
           summary#>>'{formResume,dmoInactivity,collectorSha256}'=${dmoCollectorSha256})
      AND (summary#>'{formResume,dmoNoProductionGi}' IS NULL OR
           summary#>>'{formResume,dmoNoProductionGi,collectorSha256}'=${noProductionGiCollectorSha256})
       AND concat("companyCode",':',"fiscalYear",'-',lpad("fiscalPeriod"::text,2,'0'))=ANY(${scopes.map(tbScopeKey)}::text[])
       AND (NOT ${revisionOnly} OR "compactPlan" ? 'workbookRevision')
      AND (NOT ${resume2000Only} OR ("companyCode"='2000' AND "compactPlan"->'needsForm'='true'::jsonb AND summary ? 'formResume'))
      AND NOT EXISTS (
        SELECT 1 FROM public.cost_tb_agent_jobs active
        WHERE active."deviceId"=${id} AND active.status='RUNNING'
      )
      ORDER BY "createdAt",id LIMIT 1)
    RETURNING id,"requestedById","companyCode","fiscalYear","fiscalPeriod","createdAt","compactPlan",summary`;
  if(!row)return null;
  if(materializePin){
    const current=await (await import('./desktop-master')).loadDesktopMaster(tx,materializePin.config.scope);
    const plan=current&&deriveTb7000MaterializePlan({plan:row.compactPlan,summary:row.summary,current,pin:materializePin,actor:row.requestedById});
    if(!plan)throw new AgentError('Master materialisasi tidak sesuai.',409);
    row.compactPlan=plan as TbMaster;
  }
  if((row.summary as {formRetry?:{protocol?:string}}|null)?.formRetry?.protocol===TB2000_ADDITIVE_RETRY){
    const current=additiveRetryPin&&await (await import('./desktop-master')).loadDesktopMaster(tx,additiveRetryPin.config.scope);
    const plan=current&&additiveRetryPin&&restoreTb2000AdditiveRetry({id:row.id,scope:{companyCode:row.companyCode,fiscalYear:row.fiscalYear,
      fiscalPeriod:row.fiscalPeriod},deviceId:id,actor:row.requestedById,plan:row.compactPlan,summary:row.summary,current,pin:additiveRetryPin});
    if(!plan)throw new AgentError('Master pemulihan TB 2000 tidak sesuai.',409);
    row.compactPlan=plan;
  }
  row.compactPlan=mergeFormMaster(row.compactPlan,row.summary);
  if(row.compactPlan?.simulationMode&&(!form7000SimulationCapable||row.compactPlan.simulationMode!==TB7000_SIMULATED_DMO||
     !permitsTb7000Simulation(row)||row.compactPlan.needsForm!==true||row.compactPlan.workbookRevision))
    throw new AgentError('Simulasi DMO tidak tersedia untuk job ini.',409);
  const recovery=(row.summary as {captureRecovery?:{checkpointSha256?:string;checkpointKind?:string;nativeCheckpointSha256?:string}}|null)?.captureRecovery;
  const scopedPhase=row.compactPlan?.formResume?'FORM_RESUME':recovery?'SAP_CAPTURE_RECOVERY':'SAP_CAPTURE';
  const audit=(row.summary as {formRetry?:Record<string,unknown>}|null)?.formRetry;
  const restored=row.compactPlan?.formResume;
  const materialize=(row.summary as {form7000Materialize?:unknown}|null)?.form7000Materialize;
  if(materialize&&(!materializePin||materializeJob!==row.id||materializePin.config.deviceId!==id||
    tbScopeKey(materializePin.config.scope)!==tbScopeKey(row)||scopedPhase!=='FORM_RESUME'||
    !usesTbStagingDatabase(process.env)||!restored||!matchesMaterializeProof(materialize,materializePin)||
    restored.sourceSha256!==materializePin.sourceSha256||restored.inputsSha256!==materializePin.inputsSha256||
    (await import('./desktop-workbook')).desktopMasterHashes(row.compactPlan!).mappingSha256!==materializePin.mappingSha256))
    throw new AgentError('Bukti materialisasi TB 7000 tidak sesuai.',409);
  const form7000Materialize=materialize&&materializePin?{attempt:1,...materializeProof(materializePin)}:null;
  if(audit&&(!form2000RetryCapable||row.companyCode!=='2000'||scopedPhase!=='FORM_RESUME'||
    !usesTbStagingDatabase(process.env)||!restored||audit.reason!=='INVALID_OUTPUT'||
    !validDigest(audit.sourceSha256)||audit.sourceSha256!==restored.sourceSha256||
    !validDigest(audit.inputsSha256)||audit.inputsSha256!==restored.inputsSha256||
    !validDigest(audit.beforeMappingSha256)||!validDigest(audit.mappingSha256)))
    throw new AgentError('Bukti retry TB 2000 tidak sesuai.',409);
  const formRetry=audit?{attempt:1,sourceSha256:audit.sourceSha256,inputsSha256:audit.inputsSha256,
    beforeMappingSha256:audit.beforeMappingSha256,mappingSha256:audit.mappingSha256}:null;
  const retry7000=(row.summary as {form7000Retry?:Record<string,unknown>}|null)?.form7000Retry;
  if(retry7000&&((!form7000Materialize&&form7000RetryJob!==row.id)||row.companyCode!=='7000'||row.fiscalYear!==2026||row.fiscalPeriod!==10||
    scopedPhase!=='FORM_RESUME'||!usesTbStagingDatabase(process.env)||!restored||retry7000.reason!=='SCRIPT_FAILED'||
    !validDigest(retry7000.sourceSha256)||retry7000.sourceSha256!==restored.sourceSha256||
    !validDigest(retry7000.inputsSha256)||retry7000.inputsSha256!==restored.inputsSha256))
    throw new AgentError('Bukti retry TB 7000 tidak sesuai.',409);
  const form7000Retry=retry7000&&!form7000Materialize?{attempt:1,sourceSha256:retry7000.sourceSha256,inputsSha256:retry7000.inputsSha256}:null;
  const fullRecovery=recovery?.checkpointKind==='FULL_NATIVE';
  if(recovery&&(!captureRecoveryCapable||!validDigest(recovery.checkpointSha256)||
    (fullRecovery&&(fullCaptureRecoveryJob!==row.id||!validDigest(recovery.nativeCheckpointSha256)||
      recovery.nativeCheckpointSha256===recovery.checkpointSha256))))throw new AgentError('Bukti recovery tidak sesuai.',409);
  return {id:row.id, kind:TB_EXTRACT_KIND, parameters:{companyCode:row.companyCode,fiscalYear:row.fiscalYear,fiscalPeriod:row.fiscalPeriod,...(row.compactPlan?.needsForm===true?{phase:form7000Materialize?'MATERIALIZE_ONLY':scopedPhase,...(form7000Materialize?{form7000Materialize}:{}),...(formRetry?{formRetry}:{}),...(form7000Retry?{form7000Retry}:{}),...(scopedPhase==='SAP_CAPTURE_RECOVERY'?{recoveryPlanSha256:recovery!.checkpointSha256,...(fullRecovery?
      {recoveryCheckpointKind:'FULL_NATIVE',recoveryNativeCheckpointSha256:recovery!.nativeCheckpointSha256}:{})}:{})}:{}),...(row.compactPlan?{compactPlan:row.compactPlan,...(archiveTbEnabled()?{archiveRequired:true}:{})}:{})},lease,leaseUntil:leaseUntil.toISOString()};
}

function scopedHash(bytes:Buffer){return createHash('sha256').update(bytes).digest('hex');}
const MAX_TB=2*1024*1024;

export async function handleTbAgent(id:string,b:Record<string,unknown>){
  if(!validTbId(b.jobId)||typeof b.lease!=='string'||! /^[a-f0-9]{64}$/.test(b.lease))throw new AgentError('Invalid TB job or lease',400);
  const jobId=b.jobId, leaseHash=sha(b.lease);
  let followup:{scope:TbJobScope;actor:number}|undefined;
  const answer=await prisma.$transaction(async tx=>{
    const current=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:new Date()}});
    if(current.count!==1)throw new AgentError('Unauthorized',401);
    const [row]=await tx.$queryRaw<Result[]>`SELECT * FROM public.cost_tb_agent_jobs WHERE id=${jobId}::uuid AND "deviceId"=${id} FOR UPDATE`;
    if(!row?.leaseHash||!equalHash(row.leaseHash,leaseHash)||!matchesProductionTbScope(row))throw new AgentError('Invalid TB job or lease',409);
    const form2000=row.compactPlan?.needsForm===true&&row.companyCode==='2000'?tb2000FormPilot():null;
    const form7000=row.compactPlan?.needsForm===true&&row.companyCode==='7000'?tb7000FormPilot():null;
    const formConfig=form2000??form7000;
    const simulated=row.compactPlan?.simulationMode===TB7000_SIMULATED_DMO;
    if(row.compactPlan?.simulationMode&&(!simulated||!form7000||!permitsTb7000Simulation(row)||!canReportTb7000Simulation(b,row)))
      throw new AgentError('Simulasi DMO tidak tersedia untuk job ini.',409);
    const formConfigMatches=!!formConfig&&formConfig.deviceId===id&&tbScopeKey(formConfig.scope)===tbScopeKey(row);
    const additiveRetry=(row.summary as {formRetry?:{protocol?:string}}|null)?.formRetry?.protocol===TB2000_ADDITIVE_RETRY;
    if(additiveRetry&&(b.action==='captureForForm'||b.action==='defer'))
      throw new AgentError('Pemulihan TB 2000 hanya memproses kembali workbook asli sekali pakai.',409);
    if(additiveRetry&&(b.action==='prepareWorkbook'||b.action==='complete')){
      const pin=tb2000AdditiveRetryPin();
      const master=pin&&await (await import('./desktop-master')).loadDesktopMaster(tx,pin.config.scope);
      const plan=pin&&master&&restoreTb2000AdditiveRetry({id:jobId,scope:{companyCode:row.companyCode,fiscalYear:row.fiscalYear,
        fiscalPeriod:row.fiscalPeriod},deviceId:id,actor:row.requestedById,plan:row.compactPlan,summary:row.summary,current:master,pin});
      if(!plan)throw new AgentError('Master pemulihan TB 2000 tidak sesuai.',409);
      row.compactPlan=plan;
    }
    if(b.action==='captureForForm'){
      if((row.summary as {form7000Materialize?:unknown}|null)?.form7000Materialize)throw new AgentError('Job materialisasi tidak boleh menarik SAP.',409);
      const recovery=(row.summary as {captureRecovery?:{checkpointSha256?:string;checkpointKind?:string;nativeCheckpointSha256?:string}}|null)?.captureRecovery;
      const fullRecovery=recovery?.checkpointKind==='FULL_NATIVE';
      if(recovery?(
        row.companyCode!=='7000'||tb7000CaptureRecoveryPilot()?.deviceId!==id||
        b.tbCaptureRecoveryCapable!==true||!validDigest(recovery.checkpointSha256)||
        recovery.checkpointSha256!==b.recoveryPlanSha256 ||
        (fullRecovery?(
          tb7000FullCaptureRecoveryJob()!==jobId||b.tbFullCaptureRecoveryCapable!==true||
          b.recoveryCheckpointKind!=='FULL_NATIVE'||!validDigest(recovery.nativeCheckpointSha256)||
          recovery.nativeCheckpointSha256!==b.recoveryNativeCheckpointSha256||
          !Object.hasOwn(b,'dmoNoProductionGi')||!supportsNoProductionGi(b,row,form7000?.noProductionGi)
        ):Object.hasOwn(b,'recoveryCheckpointKind')||Object.hasOwn(b,'recoveryNativeCheckpointSha256'))
      ):['recoveryPlanSha256','recoveryCheckpointKind','recoveryNativeCheckpointSha256'].some(key=>Object.hasOwn(b,key)))
        throw new AgentError('Bukti recovery tidak sesuai dengan lease job asli.',409);
      if(!formConfigMatches||!formConfig||!(form2000?canResumeTb2000Form(b,form2000.scope):form7000&&canResumeTb7000Form(b,form7000.scope,form7000.scopedForm))||row.compactPlan?.needsForm!==true||row.status!=='RUNNING'||
         !row.leaseUntil||row.leaseUntil.valueOf()<=Date.now()||
         !validDigest(b.sourceSha256)||b.tbFormResumeCapable!==true)
        throw new AgentError('Job tidak dapat menunggu form.',409);
      let inactivity, noProductionGi;
      if(simulated&&(b.mode!=='SAP_LIVE'||Object.hasOwn(b,'dmoInactivity')||Object.hasOwn(b,'dmoNoProductionGi')))
        throw new AgentError('Tarikan asli SAP diperlukan; simulasi tidak mengganti bukti material.',409);
      if(Object.hasOwn(b,'dmoInactivity')){
        try{
          if(!form7000)throw new Error('TB 2000 has no DMO input.');
          inactivity=validateTb7000DmoInactivity(b.dmoInactivity,{jobId,scope:form7000.scope,sourceSha256:b.sourceSha256},
            form7000.materials,form7000.dmoCollectorSha256);
        }catch{throw new AgentError('Bukti native material DMO tidak diterima.',422);}
      }
      if(Object.hasOwn(b,'dmoNoProductionGi')){
        if(inactivity||simulated||b.mode!=='SAP_LIVE'||!form7000)
          throw new AgentError('Bukti GI produksi SAP tidak diterima.',422);
        const bound={jobId,scope:row,sourceSha256:b.sourceSha256};
        try{
          if(form7000.scopedForm){
            if(!supportsScopedNoProductionGi(b,form7000.scope,form7000.scopedNoProductionGi))throw new Error();
            noProductionGi=validateScopedNoProductionGi(b.dmoNoProductionGi,bound,form7000.scopedNoProductionGi);
          }else{
            if(!supportsNoProductionGi(b,row,form7000.noProductionGi))throw new Error();
            noProductionGi=validateNoProductionGi(b.dmoNoProductionGi,bound,form7000.noProductionGi);
          }
        }catch{throw new AgentError('Bukti GI produksi SAP tidak diterima.',422);}
      }
      const scope:TbJobScope={companyCode:row.companyCode,fiscalYear:row.fiscalYear,fiscalPeriod:row.fiscalPeriod};
      const scopedForm=form7000?.scopedForm===true;
      const window=scopedForm?tb7000ScopedCaptureWindow(scope):null;
      if(scopedForm!==Boolean(row.compactPlan?.scopedForm)||
         (scopedForm&&(!window||recovery||simulated||inactivity||b.mode!=='SAP_LIVE'||
            !matchesTb7000ScopedCaptureWindow(b.tb7000CapturePeriod,scope))))
        throw new AgentError('Bukti rentang SAP tidak sesuai dengan periode job.',422);
      const [capture]=form2000?await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb2000_hold_for_form(
        ${jobId}::uuid,${id}::varchar,${leaseHash}::text,${b.sourceSha256}::text) as ok`:
        window?await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_scoped_hold_for_form(
          ${jobId}::uuid,${id}::varchar,${leaseHash}::text,${b.sourceSha256}::text,
          ${scope.fiscalYear}::int,${scope.fiscalPeriod}::int,${window.postingFrom}::text,${window.postingTo}::text) AS ok`:
        await tx.$queryRaw<{ok:boolean}[]>`SELECT public.tb7000_hold_for_form(
        ${jobId}::uuid,${id}::varchar,${leaseHash}::text,${b.sourceSha256}::text) as ok`;
      if(!capture?.ok)throw new AgentError('Hasil tarikan tidak bisa dikaitkan ke form.',409);
      if(inactivity){
        const persisted=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET
          summary=jsonb_set(summary,'{formCapture,dmoInactivity}',${JSON.stringify(inactivity)}::jsonb)
          WHERE id=${jobId}::uuid AND "deviceId"=${id} AND status='WAITING_FORM'
            AND summary#>>'{formCapture,sourceSha256}'=${b.sourceSha256}`;
        if(persisted!==1)throw new AgentError('Bukti native tidak tersimpan pada job yang sama.',409);
      }
      if(noProductionGi){
        const persisted=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET
          summary=jsonb_set(summary,'{formCapture,dmoNoProductionGi}',${JSON.stringify(noProductionGi)}::jsonb)
          WHERE id=${jobId}::uuid AND "deviceId"=${id} AND status='WAITING_FORM'
            AND summary#>>'{formCapture,sourceSha256}'=${b.sourceSha256}`;
        if(persisted!==1)throw new AgentError('Bukti GI produksi tidak tersimpan pada job yang sama.',409);
      }
      return {id:jobId,status:'WAITING_FORM'};
    }
    const materialize=(row.summary as {form7000Materialize?:unknown}|null)?.form7000Materialize;
    if(materialize&&(b.action==='prepareWorkbook'||b.action==='complete')){
      const pin=tb7000MaterializePin();
      if(!pin||pin.jobId!==jobId||pin.config.deviceId!==id||tbScopeKey(pin.config.scope)!==tbScopeKey(row))
        throw new AgentError('Izin materialisasi tidak sesuai.',409);
      const current=await (await import('./desktop-master')).loadDesktopMaster(tx,pin.config.scope);
      const plan=current&&deriveTb7000MaterializePlan({plan:row.compactPlan,summary:row.summary,current,pin,actor:row.requestedById});
      if(!plan)throw new AgentError('Master materialisasi tidak sesuai.',409);
      row.compactPlan=plan as TbMaster;
    }
    row.compactPlan=mergeFormMaster(row.compactPlan,row.summary);
    const complete=b.action==='complete';
    if(complete&&row.compactPlan?.needsForm===true&&(!row.compactPlan.formResume||!formConfigMatches))
      throw new AgentError('Job belum menerima input form yang terverifikasi.',409);
    if(compactTbEnabled()&&!row.compactPlan)throw new AgentError('Rencana TB yang terverifikasi diperlukan.',409);
    if(row.compactPlan&&tbScopeKey(row.compactPlan.scope)!==tbScopeKey(row))throw new AgentError('Periode rencana TB tidak cocok.',409);
    const revision=row.compactPlan?.workbookRevision;
    if((b.action==='prepareWorkbook'||complete)&&row.compactPlan?.needsForm===true&&row.companyCode==='7000'&&
       (Boolean(row.compactPlan.scopedForm)!==Boolean(form7000?.scopedForm)||
        (form7000?.scopedForm&&!canResumeTb7000Form(b,form7000.scope,form7000.scopedForm))))
      throw new AgentError('Agent tidak mendukung form periode ini.',409);
    const inJobForm=row.compactPlan?.needsForm===true&&row.compactPlan.formResume;
    const adjustedArchive=Boolean(inJobForm&&row.compactPlan!.adjustments.length);
    if(materialize&&(b.action==='prepareWorkbook'||complete)){
      const pin=tb7000MaterializePin();
      if(!pin||pin.jobId!==jobId||pin.config.deviceId!==id||tbScopeKey(pin.config.scope)!==tbScopeKey(row)||
        !matchesMaterializeProof(materialize,pin)||!inJobForm||inJobForm.inputsSha256!==pin.inputsSha256||
        inJobForm.sourceSha256!==pin.sourceSha256||b.sourceSha256!==pin.baseWorkbookSha256||
        b.mode!=='SAP_LIVE'||(adjustedArchive&&(!validDigest(b.workbookSha256)||b.workbookSha256===pin.baseWorkbookSha256))||
        (await import('./desktop-workbook')).desktopMasterHashes(row.compactPlan!).mappingSha256!==pin.mappingSha256)
        throw new AgentError('Workbook atau bukti materialisasi tidak sesuai.',409);
    }
    if(inJobForm&&(b.action==='prepareWorkbook'||complete)&&b.inputsSha256!==inJobForm.inputsSha256)
      throw new AgentError('Bukti input Excel berbeda dari form job ini.',409);
    if(form2000&&inJobForm&&(b.action==='prepareWorkbook'||complete)&&
       (b.mode!=='SAP_LIVE'||b.sourceSha256!==inJobForm.sourceSha256||
        (adjustedArchive&&(!validDigest(b.workbookSha256)||b.workbookSha256===inJobForm.sourceSha256))))
      throw new AgentError('Workbook TB 2000 harus berasal dari tarikan asli job yang sama.',409);
    if(inJobForm&&inJobForm.dmoInactivity&&(b.action==='prepareWorkbook'||complete)&&
       (b.dmoInactivityVerifiedSha256!==inJobForm.inputsSha256||
        inJobForm.dmoInactivity.collectorSha256!==form7000?.dmoCollectorSha256))
      throw new AgentError('Agent belum memverifikasi ulang bukti native DMO job ini.',409);
    if(inJobForm&&inJobForm.dmoNoProductionGi&&(b.action==='prepareWorkbook'||complete)){
      if(b.mode!=='SAP_LIVE'||b.dmoNoProductionGiVerifiedSha256!==inJobForm.inputsSha256||!form7000)
        throw new AgentError('Agent belum memverifikasi ulang bukti GI produksi job ini.',409);
      const scoped=form7000.scopedForm;
      const bound={jobId,scope:row,sourceSha256:inJobForm.sourceSha256};
      try{
        if(scoped){
          if(!supportsScopedNoProductionGi(b,form7000.scope,form7000.scopedNoProductionGi))throw new Error();
          validateScopedNoProductionGi(inJobForm.dmoNoProductionGi,bound,form7000.scopedNoProductionGi);
        }else{
          if(inJobForm.dmoNoProductionGi.collectorSha256!==form7000.noProductionGi?.collectorSha256||
            !supportsNoProductionGi(b,row,form7000.noProductionGi))throw new Error();
          validateNoProductionGi(inJobForm.dmoNoProductionGi,bound,form7000.noProductionGi);
        }
      }catch{throw new AgentError('Bukti GI produksi berbeda dari form job.',409);}
    }
    if((b.action==='prepareWorkbook'||complete)&&(simulated?(
      !inJobForm||inJobForm.provenance!==TB7000_SIMULATED_DMO||b.mode!==TB7000_SIMULATED_DMO||
      b.captureSha256!==inJobForm.sourceSha256||!validDigest(b.workbookSha256)||b.workbookSha256===b.sourceSha256
    ):b.mode===TB7000_SIMULATED_DMO))
      throw new AgentError('Bukti simulasi DMO atau workbook terpisah tidak sesuai.',409);
    if(inJobForm&&!simulated&&(b.action==='prepareWorkbook'||complete)&&b.mode!=='SAP_LIVE')
      throw new AgentError('Arsip formulir membutuhkan tarikan SAP asli.',409);
    const formArtifacts=inJobForm&&!simulated&&(b.action==='prepareWorkbook'||complete)?bindTbFormArtifacts(
      readPublishableTbForm(row.summary,jobId,row.compactPlan!.scope,row.compactPlan!.revision),row.compactPlan!.scope,b.sourceSha256,
      adjustedArchive?b.workbookSha256:b.sourceSha256):null;
    const storedArtifacts=(row.summary as {formArtifacts?:unknown}|null)?.formArtifacts;
    if(formArtifacts&&((complete||storedArtifacts!==undefined)&&!sameTbFormArtifacts(storedArtifacts,formArtifacts)))
      throw new AgentError('Paket workbook berbeda dari identitas arsip awal.',409);
    if(revision&&!tbRevisionEnabled())throw new AgentError('Revisi workbook belum aktif.',404);
    if(b.action==='revisionSource'){
      if(!revision||!row.compactPlan||row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now())
        throw new AgentError('Acuan revisi atau lease tidak aktif.',409);
      const sourcePath=tbArchivePath(row.compactPlan.scope,revision.baseId,revision.sourceSha256);
      return {sourceUrl:await signTbWorkbookDownload(sourcePath,'TB-asli.xlsx')};
    }
    if(b.action==='prepareWorkbook'){
      if(!archiveTbEnabled()||!row.compactPlan||row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now())
        throw new AgentError('Arsip workbook atau lease tidak aktif.',409);
      const archiveDigest=(revision||adjustedArchive||simulated)?b.workbookSha256:b.sourceSha256;
      if(!validDigest(archiveDigest)||(revision&&(b.sourceSha256!==revision.sourceSha256||archiveDigest===revision.sourceSha256)))
        throw new AgentError('Identitas workbook tidak valid.',400);
      const path=tbArchivePath(row.compactPlan.scope,jobId,archiveDigest);
      const prior=(row.summary as {archiveDigest?:string}|null)?.archiveDigest;
      if(prior&&prior!==archiveDigest)throw new AgentError('Sudah ada workbook berbeda untuk job ini.',409);
      if(prior&&formArtifacts&&storedArtifacts===undefined)throw new AgentError('Arsip formulir belum memiliki identitas sumber.',409);
      if(!prior)await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET summary=COALESCE(summary,'{}'::jsonb)||${JSON.stringify({archiveDigest,...(formArtifacts?{formArtifacts}:{})})}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,...await signTbWorkbookUpload(path)};
    }
    if(row.compactPlan && complete){
      if(!compactTbEnabled())throw new AgentError('Sinkronisasi TB production belum aktif',404);
      if(typeof b.compactJson!=='string'||typeof b.sha256!=='string'||!/^([a-f0-9]{64})$/.test(b.sha256)||
        typeof b.sourceSha256!=='string'||!/^([a-f0-9]{64})$/.test(b.sourceSha256)||(simulated?b.mode!==TB7000_SIMULATED_DMO:parseTbSourceMode(b.mode)!=='SAP_LIVE')||
        Buffer.byteLength(b.compactJson,'utf8')>900_000)throw new AgentError('Invalid compact results',400);
      if(row.status!=='REVIEW'&&(row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now()))
        throw new AgentError('TB lease expired',409);
      const {desktopMasterHashes}=await import('./desktop-workbook');
      const {loadDesktopMaster}=await import('./desktop-master');
      const plan=desktopMasterHashes(row.compactPlan);
      if(row.status==='RUNNING'){
        const current=await loadDesktopMaster(tx,row.compactPlan.scope);
        const now=current?desktopMasterHashes(current):null;
        if(!now||now.mappingSha256!==plan.mappingSha256||now.adjustmentSha256!==(inJobForm?inJobForm.baselineAdjustmentSha256:plan.adjustmentSha256)){
          if(!revision)throw new AgentError('Mapping or corrections changed; request a fresh job.',409);
          await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),
            summary='{"reason":"REVISION_SUPERSEDED"}'::jsonb WHERE id=${jobId}::uuid AND status='RUNNING'`;
          if(now)followup={scope:row.compactPlan.scope,actor:row.requestedById};
          return {id:jobId,status:'FAILED'};
        }
      }
      const archive=archiveTbEnabled();
      const archiveDigest=(revision||adjustedArchive||simulated)?b.workbookSha256:b.sourceSha256;
      if(!validDigest(archiveDigest)||(revision&&(b.sourceSha256!==revision.sourceSha256||b.mode!==revision.sourceMode||archiveDigest===revision.sourceSha256)))
        throw new AgentError('Asal workbook revisi tidak cocok.',409);
      if(archive&&row.status==='REVIEW'&&(row.summary as {workbook?:ArchivedWorkbook}|null)?.workbook?.sha256!==archiveDigest)
        throw new AgentError('Workbook untuk revisi ini belum tersedia.',409);
      if(archive&&row.status==='RUNNING'&&(row.summary as {archiveDigest?:string}|null)?.archiveDigest!==archiveDigest)
        throw new AgentError('Upload workbook belum disiapkan untuk job ini.',409);
      const {acceptCompactCostCandidate}=await import('./compact-candidate');
      try{
        const accepted=await acceptCompactCostCandidate({id:jobId,status:row.status==='REVIEW'?'REVIEW':'RUNNING',
          current:row.summary as Parameters<typeof acceptCompactCostCandidate>[0]['current'],
          identity:{scope:row.compactPlan.scope,sourceSha256:b.sourceSha256,...plan}},b.compactJson,b.sha256,
          async({metadata,compactJson,verified})=>{
            const comparison=simulated?null:await compareTbToActive(tx,row.compactPlan!.revision,verified.body.detail);
            const coas=new Map(row.compactPlan!.coaDirectory.map(x=>[String(x.id),x.code]));
            const natures=new Map(row.compactPlan!.natures.map(x=>[String(x.natureId),x.natureLabel??x.natureCode]));
            const labeledComparison=comparison?{...comparison,sample:comparison.sample.map(d=>{
              const [,nature,coa]=d.key.split(':');
              const label=[coas.get(coa),natures.get(nature)].filter(Boolean).join(' · ');
              return {...d,label:label||d.key};
            })}:undefined;
            const workbook:ArchivedWorkbook|undefined=archive?{
              sha256:archiveDigest,
              size:await verifyTbWorkbook(tbArchivePath(row.compactPlan!.scope,jobId,archiveDigest)),
              sourceWithSeparateAdjustments:!revision&&!adjustedArchive&&row.compactPlan!.adjustments.length>0,
              ...((revision||adjustedArchive)?{revised:true}:{}),
            }:undefined;
            const formRetry=(row.summary as {formRetry?:unknown}|null)?.formRetry;
            const written=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs
              SET status='REVIEW',"leaseUntil"=NULL,"completedAt"=now(),"resultHash"=${metadata.digest},
              "compactPacket"=${compactJson},summary=${JSON.stringify({...metadata,...(inJobForm?{formResume:inJobForm}:{}),
                ...(formArtifacts?{formArtifacts,formCapture:(row.summary as {formCapture:unknown}).formCapture}:{}),...(formRetry?{formRetry}:{}),
                ...((row.summary as {form7000Retry?:unknown}|null)?.form7000Retry?{form7000Retry:(row.summary as {form7000Retry:unknown}).form7000Retry}:{}),
                ...(materialize?{form7000Materialize:materialize}:{}),...(simulated?{simulationMode:TB7000_SIMULATED_DMO,captureMode:'SAP_LIVE'}:{}),
                ...(labeledComparison?{comparison:labeledComparison}:{}),reviewOnly:!!comparison&&comparison.disposition!=='PASS_IDENTICAL',sourceMode:b.mode,...(revision?{revisionOf:revision.baseId}:{}),...(workbook?{workbook}:{})})}::jsonb
              WHERE id=${jobId}::uuid AND status='RUNNING' AND "leaseUntil">now()`;
            return written===1?'STAGED':'STALE';
          });
        if(!revision&&!inJobForm&&row.compactPlan.adjustments.length>0&&tbRevisionEnabled())followup={scope:row.compactPlan.scope,actor:row.requestedById};
        return {id:jobId,...accepted};
      }catch(e){
        if(e instanceof AgentError||(e && typeof e==='object'&&'code' in e))throw e;
        throw new AgentError(e instanceof Error&&e.message==='The job lease or input revision changed before review.'
          ? e.message : 'Paket hasil atau versi job tidak valid untuk review.',409);
      }
    }
    const file=typeof b.workbook==='string'&&b.workbook.length<=Math.ceil(MAX_TB/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(b.workbook)?Buffer.from(b.workbook,'base64'):null;
    const fileHash=file?scopedHash(file):null;
    if(complete&&row.status==='REVIEW'&&row.resultHash&&row.resultHash===fileHash)return {id:jobId,status:'REVIEW'};
    if(row.status!=='RUNNING'||!row.leaseUntil||row.leaseUntil.valueOf()<=Date.now())throw new AgentError('TB lease expired',409);
    if(b.action==='defer'){
      if(materialize)throw new AgentError('Lease materialisasi sekali pakai.',409);
      if(b.state!=='WAITING_LOGIN'&&b.state!=='SAP_BLOCKED')throw new AgentError('Invalid TB defer state',400);
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='QUEUED',"leaseUntil"=NULL,"leaseHash"=NULL WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'QUEUED'};
    }
    if(b.action==='fail'){
      const reason=typeof b.code==='string'&&['SCRIPT_FAILED','SCRIPT_TIMEOUT','INVALID_OUTPUT','WORKBOOK_ARCHIVE_FAILED'].includes(b.code)?b.code:'SCRIPT_FAILED';
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),summary=COALESCE(summary,'{}'::jsonb)||${JSON.stringify({reason})}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'FAILED'};
    }
    const scope=parseTbJobScope(b.scope), sourceMode=parseTbSourceMode(b.mode);
    if(!complete||!sourceMode||!scope||scope.companyCode!==row.companyCode||scope.fiscalYear!==row.fiscalYear||scope.fiscalPeriod!==row.fiscalPeriod||
      !file||file.length>MAX_TB||file[0]!==80||file[1]!==75||b.sha256!==fileHash)throw new AgentError('Invalid TB workbook evidence',400);
    const goodPeriod=matchesNativeTbFiscalScope(file,scope);
    const parsed=goodPeriod?await parseWorkbook(file,row.companyCode).catch(()=>null):null;
    if(!parsed||!parsed.rows.some(r=>r.logicalSourceCode==='TB'&&r.coaCodeRaw)||parsed.issues.some(r=>r.severity==='ERROR')) {
      const summary=JSON.stringify({reason:goodPeriod?'WORKBOOK_NOT_READY':'FISCAL_HEADER_INVALID', issues:parsed?.issues.map(i=>i.issueCode).slice(0,30)??[]});
      await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='FAILED',"leaseUntil"=NULL,"completedAt"=now(),summary=${summary}::jsonb WHERE id=${jobId}::uuid`;
      return {id:jobId,status:'FAILED'};
    }
    const objectKey=`tb-agent-candidates/${row.companyCode}/${row.fiscalYear}/${row.fiscalPeriod}/${jobId}-${fileHash}.xlsx`;
    // Content-addressed per job. No current upload or period row is changed.
    if(!await costStructureStorage.exists(objectKey))
      await costStructureStorage.upload(objectKey,file,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const summary=JSON.stringify({reviewOnly:true,sourceMode,sourceCount:parsed.sources.length,rowCount:parsed.rows.length});
    await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='REVIEW',"leaseUntil"=NULL,"completedAt"=now(),"resultHash"=${fileHash},"objectKey"=${objectKey},summary=${summary}::jsonb WHERE id=${jobId}::uuid`;
    return {id:jobId,status:'REVIEW'};
  },{timeout:30_000});
  if(followup){
    const revision=await enqueueTbRevision(followup.scope,followup.actor).catch(()=>({status:'RETRY_REQUIRED' as const}));
    return {...answer,revision:revision.status};
  }
  return answer;
}
