import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { AgentError } from '@/lib/hpp/agent-server';
import { projectDesktopCostToFluctuation } from '@/lib/cost-fluctuation/analysis/desktop-cost-projection';
import { verifyDesktopCostPackage } from './compact-engine';
import { desktopMasterHashes, type DesktopMaster } from './desktop-workbook';
import { loadDesktopMaster } from './desktop-master';
import { compareTbToActive } from './tb-active-comparison';
import { resolveTbFormPublication } from './tb-form-publication';
import { tbArchivePath,verifyTbWorkbook } from './tb-archive';
import { matchesProductionTbScope, tbRuntimeArchiveConfig, tbScopeKey } from './tb-production-release';

import {usesTbStagingDatabase} from './tb-staging-database';

const digestPattern = /^[a-f0-9]{64}$/;
type Plan = DesktopMaster & {needsForm?:true; simulationMode?:string; workbookRevision?: { baseId: string; sourceSha256: string } };
type Archive = { sha256: string; size: number; sourceWithSeparateAdjustments?: boolean };

export async function acceptTbReview(id: string, actorId: number, replace?:{runId:number;uploadId:number}) {
  if(usesTbStagingDatabase(process.env))throw new AgentError('Uji staging tidak dapat memublikasikan TB.',403);
  const config = tbRuntimeArchiveConfig(process.env);
  if (!config) throw new AgentError('Sinkronisasi TB belum aktif.',404);
  return prisma.$transaction(async tx => {
    const [job]=await tx.$queryRaw<{companyCode:'7000'|'2000';fiscalYear:number;fiscalPeriod:number;compactPlan:Plan|null;
      compactPacket:string|null;resultHash:string|null;summary:{sourceMode?:string;workbook?:Archive;comparison?:{runId:number|null;uploadId:number|null;disposition:string};comparisonDecision?:string;formResume?:unknown;formCapture?:unknown;formArtifacts?:unknown}|null}[]>`SELECT "companyCode","fiscalYear","fiscalPeriod",
      "compactPlan","compactPacket","resultHash",summary FROM public.cost_tb_agent_jobs
      WHERE id=${id}::uuid AND "deviceId"=${config.deviceId} AND status='REVIEW' FOR UPDATE`;
    const plan=job?.compactPlan, archive=job?.summary?.workbook;
    if(!job||!plan||plan.simulationMode||!archive||!job.compactPacket||!job.resultHash||job.summary?.sourceMode!=='SAP_LIVE'||
        !matchesProductionTbScope(job)||tbScopeKey(plan.scope)!==tbScopeKey(job)||!digestPattern.test(archive.sha256)||
        !Number.isSafeInteger(archive.size)||archive.size<4||archive.size>25*1024*1024)
      throw new AgentError('TB SAP terverifikasi tidak ditemukan.',404);
    if(job.summary?.comparisonDecision==='KEEP_CURRENT')throw new AgentError('Perbandingan sudah ditutup; versi lama dipertahankan.',409);
    if(archive.sourceWithSeparateAdjustments)throw new AgentError('Gunakan Excel revisi setelah penyesuaian.',409);
    const periodId=plan.revision;
    await tx.$queryRaw`SELECT id FROM public.cost_periods WHERE id=${periodId} FOR UPDATE`;
    const period=await tx.costPeriod.findUnique({where:{id:periodId},include:{company:{select:{companyCode:true}},uploads:{
      where:{isActiveVersion:true},select:{id:true,fileHashSha256:true,status:true,storageKey:true},take:1,
    }}});
    if(!period || period.fiscalYear!==job.fiscalYear||period.fiscalPeriod!==job.fiscalPeriod||period.company.companyCode!==job.companyCode)
      throw new AgentError('Periode job tidak cocok.',409);
    const sourceKey=tbArchivePath(plan.scope,id,archive.sha256);
    const carriedForm=plan.needsForm===true||['formResume','formCapture','formArtifacts'].some(k=>Object.hasOwn(job.summary??{},k));
    if(!carriedForm&&period.activeCalculationRunId&&period.uploads[0]?.storageKey===sourceKey)
      return {periodId,runId:period.activeCalculationRunId,status:period.status,duplicate:true};

    const current=await loadDesktopMaster(tx,plan.scope);
    const pinned=desktopMasterHashes(plan), live=current?desktopMasterHashes(current):null;
    let signed:ReturnType<typeof resolveTbFormPublication>|null=null;
    if(carriedForm){
      if(plan.needsForm!==true||plan.workbookRevision||!current)
        throw new AgentError('Bukti formulir tidak dapat dipublikasikan.',409);
      signed=resolveTbFormPublication({jobId:id,scope:plan.scope,plan,live:current,summary:job.summary,archiveSha256:archive.sha256});
    }else if(!live||live.mappingSha256!==pinned.mappingSha256||live.adjustmentSha256!==pinned.adjustmentSha256){
      throw new AgentError('Mapping atau penyesuaian berubah. Minta hasil baru.',409);
    }
    const verified=verifyDesktopCostPackage(job.compactPacket,job.resultHash,signed?.identity??{
      scope:plan.scope,sourceSha256:plan.workbookRevision?.sourceSha256??archive.sha256,...pinned,
    });
    if(signed&&await verifyTbWorkbook(sourceKey)!==archive.size)
      throw new AgentError('Ukuran workbook arsip tidak sesuai dengan hasil yang diperiksa.',409);
    if(signed&&period.activeCalculationRunId&&period.uploads[0]?.storageKey===sourceKey)
      return {periodId,runId:period.activeCalculationRunId,status:period.status,duplicate:true};
    const data=verified.body;
    const comparison=await compareTbToActive(tx,periodId,data.detail);
    if(comparison.disposition==='PASS_IDENTICAL')
      return {periodId,runId:comparison.runId,status:'PASS_IDENTICAL',duplicate:true};
    if(comparison.disposition==='UNVERIFIED')
      throw new AgentError('Data aktif tidak dapat dibandingkan dengan aman.',409);
    if(comparison.locked)
      throw new AgentError('Periode sudah final. Hasil baru tetap di arsip, tanpa mengganti data resmi.',409);
    if(comparison.disposition==='REPLACE_CONFIRMATION'){
      const viewed=job.summary?.comparison;
      if(!replace||viewed?.disposition!=='REPLACE_CONFIRMATION'||viewed.runId!==replace.runId||viewed.uploadId!==replace.uploadId||
           replace.runId!==comparison.runId||replace.uploadId!==comparison.uploadId)
        throw new AgentError('Bandingkan hasil dan konfirmasi lagi jika versi aktif berubah.',409);
      const bound=await tx.costAdjustment.count({where:{periodId,uploadId:replace.uploadId,status:'APPROVED'}});
      if(bound)throw new AgentError('Versi aktif memiliki penyesuaian khusus. Selesaikan penyesuaian sebelum mengganti TB.',409);
      const previousRun=await tx.costCalculationRun.updateMany({where:{id:replace.runId,periodId,isActive:true},data:{isActive:false}});
      const previousUpload=await tx.costUpload.updateMany({where:{id:replace.uploadId,periodId,isActiveVersion:true},data:{isActiveVersion:false,supersededAt:new Date()}});
      if(previousRun.count!==1||previousUpload.count!==1)throw new AgentError('Versi aktif telah berubah, tidak ada data yang diganti.',409);
    }else if(replace){
      throw new AgentError('Versi aktif berbeda dari yang dikonfirmasi.',409);
    }
    const captions=new Map(plan.natures.map(n=>[n.natureId,{code:n.natureCode,name:n.natureLabel??n.natureCode,displayOrder:n.natureId}]));
    const groups=new Map(plan.natures.map(n=>[n.costGroupId,{code:n.groupCode,name:n.groupLabel??n.groupCode,displayOrder:n.costGroupId}]));
    const glCodes=new Map(plan.coaDirectory.map(g=>[g.id,g.code]));
    const version=(await tx.costUpload.aggregate({where:{periodId},_max:{version:true}}))._max.version??0;
    const lastRun=(await tx.costCalculationRun.aggregate({where:{periodId},_max:{runNumber:true}}))._max.runNumber??0;
    const upload=await tx.costUpload.create({data:{periodId,version:version+1,
      originalFileName:`TB-${job.companyCode}-${job.fiscalYear}-${String(job.fiscalPeriod).padStart(2,'0')}-SAP.xlsx`,fileHashSha256:archive.sha256,fileSizeBytes:BigInt(archive.size),
      storageProvider:'TB_SAP_ARCHIVE',storageKey:sourceKey,status:'VALIDATED',uploadedById:actorId,validatedAt:new Date()}});
    const run=await tx.costCalculationRun.create({data:{periodId,runNumber:lastRun+1,uploadId:upload.id,
      status:'SUCCESS',ruleSetVersion:data.engine,sourceSnapshotJson:{sourceMode:'SAP_LIVE',jobId:id,digest:verified.digest,
        workbookSha256:archive.sha256,evidenceSha256:data.evidenceSha256,...(signed?{formArtifacts:signed.artifacts}:{})},mappingSnapshotJson:{mappingSha256:(signed?.identity??pinned).mappingSha256,adjustmentSha256:(signed?.identity??pinned).adjustmentSha256},
      startedById:actorId,isActive:true,completedAt:new Date()}});
    // Validate the proposed persisted snapshot using the same independent audit controls as Fluctuation.
    // This does not actually finalize the period; any failure rolls back the whole transaction.
    projectDesktopCostToFluctuation(verified,{expectedDigest:verified.digest,companyId:period.companyId,periodId,
      runId:run.id,uploadId:upload.id,companyCode:job.companyCode,fiscalYear:job.fiscalYear,fiscalPeriod:job.fiscalPeriod,
      status:'FINALIZED',uploadIsActiveVersion:true},{groups,natures:captions,glCodes});
    await tx.costSourceRow.createMany({data:data.auditRows.map(x=>({uploadId:upload.id,logicalSourceCode:x.source,
      originalSheetName:x.source==='AUDIT_DERIV'?'Derivatif':x.source==='AUDIT_SI'?'CS SIG':'GHoPO',sourceRowNumber:x.rowNumber,
      descriptionRaw:x.label,amountRaw:x.value,mappingStatus:'MAPPED',rawDataJson:{AUDIT_LABEL:x.label,AUDIT_VALUE:x.value}}))});
    await tx.costActualLine.createMany({data:data.detail.map(x=>({calculationRunId:run.id,periodId,
      costGroupId:x.costGroupId,natureId:x.natureId,coaId:x.coaId,lineType:x.kind,
      sourceAmount:x.sourceAmount,adjustmentAmount:x.adjustmentAmount,finalAmount:x.finalAmount,ruleCode:x.rule,
      sourceReferenceJson:{jobId:id,evidenceSha256:data.evidenceSha256,workbookSha256:archive.sha256,evidenceKey:x.key}}))});
    const common={calculationRunId:run.id,periodId};
    const groupIds=new Map([...groups.entries()].map(([gid,g])=>[g.code as string,gid]));
    await tx.costCalculationResult.createMany({data:[
      {...common,resultCode:'TOTAL_COMPANY',resultType:'TOTAL',amount:data.companyTotal},
      ...data.groupTotals.map(x=>({...common,costGroupId:groupIds.get(x.group),resultCode:'TOTAL_'+x.group,resultType:'TOTAL' as const,amount:x.amount})),
      ...data.natureTotals.map(x=>({...common,costGroupId:x.costGroupId,natureId:x.natureId,resultCode:x.natureCode,resultType:'NATURE' as const,amount:x.amount})),
      ...data.controls.map(x=>({...common,costGroupId:x.costGroupId,resultCode:x.resultCode,resultType:'CONTROL' as const,
        amount:x.amount,reconciliationDifference:x.difference,reconciliationStatus:'RECONCILED'})),
    ]});
    await tx.costPeriod.update({where:{id:periodId},data:{status:'CALCULATED',activeCalculationRunId:run.id}});
    await tx.costAuditLog.create({data:{periodId,userId:actorId,action:replace?'REPLACE_SAP_TB_REVIEW':'ACCEPT_SAP_TB_REVIEW',entityType:'CostUpload',
      entityId:String(upload.id),newValueJson:{jobId:id,runId:run.id,workbookSha256:archive.sha256,...(replace?{replacesRunId:replace.runId,replacesUploadId:replace.uploadId}:{})}}});
    return {periodId,runId:run.id,status:'CALCULATED',duplicate:false};
  },{isolationLevel:'Serializable'});
}

export async function keepActiveTbReview(id:string,actorId:number,expected:{runId:number;uploadId:number}){
  const cfg=tbRuntimeArchiveConfig(process.env);
  if(!cfg)throw new AgentError('Sinkronisasi TB belum aktif.',404);
  return prisma.$transaction(async tx=>{
    const [job]=await tx.$queryRaw<{compactPlan:Plan|null; summary:{comparison?:{disposition:string;runId:number;uploadId:number};comparisonDecision?:string;sourceMode?:string}|null}[]>`
      SELECT "compactPlan",summary FROM public.cost_tb_agent_jobs
      WHERE id=${id}::uuid AND "deviceId"=${cfg.deviceId} AND status='REVIEW' FOR UPDATE`;
    const viewed=job?.summary?.comparison;
    const plan=job?.compactPlan;
    if(!job||!plan||plan.simulationMode||!matchesProductionTbScope(plan.scope)||job.summary?.sourceMode!=='SAP_LIVE'||viewed?.disposition!=='REPLACE_CONFIRMATION'||
      viewed.runId!==expected.runId||viewed.uploadId!==expected.uploadId)throw new AgentError('Perbandingan tidak cocok.',409);
    if(job.summary?.comparisonDecision==='KEEP_CURRENT')return {status:'KEEP_CURRENT'};
    await tx.$queryRaw`SELECT id FROM public.cost_periods WHERE id=${plan.revision} FOR UPDATE`;
    const active=await tx.costPeriod.findUnique({where:{id:plan.revision},select:{activeCalculationRunId:true,uploads:{where:{isActiveVersion:true},select:{id:true},take:2}}});
    if(active?.activeCalculationRunId!==expected.runId||active.uploads.length!==1||active.uploads[0].id!==expected.uploadId)
      throw new AgentError('Versi aktif berubah; gunakan pembandingan baru.',409);
    const decision={comparisonDecision:'KEEP_CURRENT',comparisonDecidedBy:actorId,comparisonDecidedAt:new Date().toISOString()};
    await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET summary=summary||${JSON.stringify(decision)}::jsonb WHERE id=${id}::uuid`;
    return {status:'KEEP_CURRENT'};
  },{isolationLevel:'Serializable'});
}
