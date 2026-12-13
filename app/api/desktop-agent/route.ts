import {supportsScopedNoProductionGi} from '@/lib/cost-structure/agent/tb7000-scoped-no-production-gi';
import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AgentError, body, device, equalHash, fail, reply, secret, sha } from '@/lib/hpp/agent-server';
import { AGENT_ERRORS, AGENT_LEASE_MS, leaseValid, validateAgentResult, validateScope } from '@/lib/hpp/agent-model';
import {isAgentState} from '@/lib/hpp/agent-presence';
import {canManageHpp} from '@/lib/hpp/access';
import {readSapReview,writeSapReview} from '@/lib/hpp/agent-publish';
import {autoSapDisposition} from '@/lib/hpp/agent-publish-policy';
import {AUTO_FILL_NOTE} from '@/lib/hpp/agent-history';
import {actualConfig,actualDesktopHistory,actualDesktopState} from '@/lib/settlement/actual-queue';
import { claimTb, handleTbAgent, tbHistory, tbRevisionEnabled, tbState } from '@/lib/cost-structure/agent/tb-queue';
import { TB_EXTRACT_KIND } from '@/lib/cost-structure/agent/tb-protocol';
import { advertisedProductionTbScopes, tbRuntimeArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import { desktopQueueDecision } from '@/lib/cost-structure/agent/tb-queue-order';
import {scopeSettlementDevice} from '@/lib/settlement/actual-device-policy';
import type { Prisma } from '@prisma/client';
import { savePairedTbCapability } from '@/lib/cost-structure/agent/tb-period-capability';
import {usesTbStagingDatabase} from '@/lib/cost-structure/agent/tb-staging-database';
import {supportsNoProductionGi} from '@/lib/cost-structure/agent/tb7000-no-production-gi';
import {canReportTb7000Simulation,permitsTb7000Simulation} from '@/lib/cost-structure/agent/tb7000-simulation';
import {canResumeTb7000Form,tb7000CaptureRecoveryPilot,tb7000FullCaptureRecoveryJob,tb7000FormPilot,tb7000FormRetryPin} from '@/lib/cost-structure/agent/tb7000-form-pilot';
import {tb7000MaterializePin} from '@/lib/cost-structure/agent/tb7000-materialize';
import {tbScopeKey} from '@/lib/cost-structure/agent/tb-production-release';
import {canResumeTb2000Form,tb2000FormPilot} from '@/lib/cost-structure/agent/tb2000-form-pilot';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 if(process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true')return reply({error:'SAP Sync belum diaktifkan'},404);
 try{
  const id=await device(req), b=await body(req);
  if(b.protocol!==1)throw new AgentError('Unsupported protocol',400);
  const now=new Date();
  const tb=tbRuntimeArchiveConfig(process.env)?.deviceId===id;
  const stagingTbOnly=usesTbStagingDatabase(process.env);
  if(stagingTbOnly&&(!tb||(!['heartbeat','poll'].includes(String(b.action)) && b.kind!==TB_EXTRACT_KIND)))
    throw new AgentError('Khusus uji TB staging untuk perangkat terdaftar.',404);
  const formPilot=stagingTbOnly?tb7000FormPilot():null;
  const formSetup=!!formPilot&&formPilot.deviceId===id&&canResumeTb7000Form(b,formPilot.scope,formPilot.scopedForm);
  const noProductionGiCollector=!!formPilot&&formSetup?(formPilot.scopedForm?
    supportsScopedNoProductionGi(b,formPilot.scope,formPilot.scopedNoProductionGi)?formPilot.scopedNoProductionGi?.collectorSha256??'':'':
    supportsNoProductionGi(b,formPilot.scope,formPilot.noProductionGi)?formPilot.noProductionGi?.collectorSha256??'':''):'';
  const form7000SimulationCapable=!!formPilot&&formSetup&&permitsTb7000Simulation(formPilot.scope)&&canReportTb7000Simulation(b,formPilot.scope);
  const form2000=stagingTbOnly?tb2000FormPilot():null;
  const form2000Required=stagingTbOnly&&process.env.COST_TB2000_FORM_PILOT_ENABLED==='true';
  const form2000Setup=!!form2000&&form2000.deviceId===id&&canResumeTb2000Form(b,form2000.scope);
  const tbScopes=(tb?advertisedProductionTbScopes(b,process.env,now):[]).filter(scope=>!stagingTbOnly||(scope.companyCode==='7000'
    ?formSetup&&tbScopeKey(scope)===tbScopeKey(formPilot!.scope)
    :!form2000Required||form2000Setup&&tbScopeKey(scope)===tbScopeKey(form2000!.scope)));
  const tbCapable=tb&&b.tbCapable===true&&b.tbCompactCapable===true&&b.tbArchiveCapable===true&&tbScopes.length>0;
  const tbRevisionCapable=tbCapable&&tbRevisionEnabled()&&b.tbRevisionCapable===true;
  const form2000RetryCapable=form2000Setup&&b.tb2000FormRetryCapable===true;
  const formResumeCapable=tbCapable&&(formSetup||form2000Setup);
  const captureRecoveryCapable=tbCapable&&formSetup&&b.tbCaptureRecoveryCapable===true&&
    tb7000CaptureRecoveryPilot()?.deviceId===id;
  const fullCaptureRecoveryJob=captureRecoveryCapable&&noProductionGiCollector&&b.tbFullCaptureRecoveryCapable===true?
    tb7000FullCaptureRecoveryJob()??'':'';
  const retry7000Only=b.tb7000FormRetryOnly===true;
  const materialize7000Only=b.tb7000MaterializeOnly===true;
  const offline7000Only=retry7000Only||materialize7000Only;
  const form7000RetryPin=retry7000Only&&tbCapable&&formSetup&&noProductionGiCollector&&b.tb7000FormRetryCapable===true?tb7000FormRetryPin():null;
  const form7000RetryJob=form7000RetryPin?.config.deviceId===id?form7000RetryPin.jobId:'';
  const materializePin=materialize7000Only&&tbCapable&&formSetup&&noProductionGiCollector&&b.tb7000MaterializeCapable===true?tb7000MaterializePin():null;
  if(retry7000Only&&(b.action!=='poll'||!form7000RetryJob||b.tb2000ResumeOnly===true||b.kind!==undefined||materialize7000Only))
    throw new AgentError('Mode pemulihan TB 7000 tidak tersedia.',403);
  if(materialize7000Only&&(b.action!=='poll'||materializePin?.config.deviceId!==id||b.tb2000ResumeOnly===true||b.kind!==undefined))
    throw new AgentError('Mode materialisasi TB 7000 tidak tersedia.',403);
  if(b.kind===TB_EXTRACT_KIND){
    if(!tb)throw new AgentError('Sinkronisasi TB belum aktif untuk perangkat ini.',404);
    return reply(await handleTbAgent(id,b));
  }
  const settle=actualConfig();
  const cfg=settle?scopeSettlementDevice(settle,id):null;
  if(b.action==='listJobs'){
   // Device-scoped and read-only. No heartbeat, lease or report contents are exposed.
   const scope={deviceId:id,device:{revokedAt:null}} as const;
   const select={fiscalYear:true,fiscalPeriod:true,status:true,createdAt:true,leaseUntil:true} as const;
   const [running,queued,recent]=await prisma.$transaction([
    prisma.hppSyncJob.findMany({where:{...scope,status:'RUNNING'},select,orderBy:{createdAt:'asc'},take:1}),
    prisma.hppSyncJob.findMany({where:{...scope,status:'QUEUED'},select,orderBy:{createdAt:'asc'},take:39}),
    prisma.hppSyncJob.findMany({where:{...scope,status:{notIn:['RUNNING','QUEUED']}},select,orderBy:{createdAt:'desc'},take:20}),
   ],{isolationLevel:'RepeatableRead'});
   const hpp=[...running,...queued,...recent].map(job=>({
    kind:'HPP_EXTRACT',year:job.fiscalYear,period:job.fiscalPeriod,
    status:job.status==='RUNNING'&&!leaseValid(job.status,job.leaseUntil,now)?'LEASE_EXPIRED':job.status,
    requestedAt:job.createdAt.toISOString(),
   }));
   const settlement=cfg?await actualDesktopHistory(prisma,cfg).catch(()=>[]):[];
   const tbJobs=tb?await tbHistory(prisma,id):[];
   const merged=[...hpp,...tbJobs.map(job=>({kind:TB_EXTRACT_KIND,year:job.fiscalYear,period:job.fiscalPeriod,
    status:job.status==='REVIEW'&&((job.summary as {comparison?:{disposition?:string}}|null)?.comparison?.disposition==='PASS_IDENTICAL'||(job.summary as {comparisonDecision?:string}|null)?.comparisonDecision==='KEEP_CURRENT')?'PUBLISHED':job.status,requestedAt:job.createdAt.toISOString()})),...settlement.map(job=>({
    // Current installed panel uses a plain fallback label for new job kinds.
    kind:'Settlement SAP',year:job.year,period:job.period,
    status:job.status==='POSTING'?'RUNNING':job.status==='DONE'
     ? job.outcome==='ACTUAL_COMPLETED'||job.outcome==='NO_ORDERS'?'PUBLISHED':job.outcome==='ACTUAL_EXCEPTION'?'REVIEW':'FAILED'
     : job.status==='UNVERIFIED'?'REVIEW':job.status==='EXPIRED'?'CANCELLED':job.status,
    requestedAt:job.createdAt.toISOString(),
   }))];
   const rank=(status:string)=>status==='RUNNING'?0:status==='QUEUED'?1:2;
   merged.sort((a,b)=>rank(a.status)-rank(b.status)||(rank(a.status)===2?b.requestedAt.localeCompare(a.requestedAt):a.requestedAt.localeCompare(b.requestedAt)));
   return reply({ok:true,items:merged.slice(0,60)});
  }

  if(b.action==='heartbeat'){
   if(!isAgentState(b.state))throw new AgentError('Invalid agent state',400);
   const result=await prisma.$transaction(async tx=>{
    const active=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:now,runtimeState:b.state as string}});
    if(active.count!==1)throw new AgentError('Unauthorized',401);
    if(tb)await savePairedTbCapability(tx,id,tbCapable?tbScopes:[],now);
    if(stagingTbOnly){
     const queue=await tbState(tx,id,tbCapable,tbRevisionCapable,false,tbScopes,formResumeCapable,captureRecoveryCapable,
       typeof b.dmoCollectorSha256==='string'&&/^[a-f0-9]{64}$/.test(b.dmoCollectorSha256)?b.dmoCollectorSha256:'',form2000Setup,form2000RetryCapable,form7000SimulationCapable,noProductionGiCollector,fullCaptureRecoveryJob,form7000RetryJob,formSetup&&formPilot.scopedForm);
     return {ok:true,...desktopQueueDecision({hpp:{},settlement:null,tb:queue,tbCapable}),
      hasTb2000OfflineResume:form2000Setup&&!queue.active&&queue.resume2000Queued};
    }
    const hpp=await tx.hppSyncJob.findFirst({where:{deviceId:id,status:'QUEUED'},select:{createdAt:true},orderBy:{createdAt:'asc'}});
    const actual=cfg?await actualDesktopState(tx,cfg):null;
    const tbQueue=tb?await tbState(tx,id,tbCapable,tbRevisionCapable,false,tbScopes):null;
    const hppRunning=tb?(await tx.hppSyncJob.count({where:{deviceId:id,status:'RUNNING',leaseUntil:{gt:now}}}))>0:false;
    return {ok:true,...desktopQueueDecision({hpp:{oldest:hpp?.createdAt,active:hppRunning},settlement:actual,tb:tbQueue,tbCapable})};
   });
   return reply(result);
  }
  if(b.action==='poll'){
   const result=await prisma.$transaction(async tx=>{
    // Lock the device row: revoke and poll/submit are serialized for this device.
    const active=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:now,...(offline7000Only?{}:{runtimeState:'READY'})}});
    if(active.count!==1)throw new AgentError('Unauthorized',401);
    if(tb&&!offline7000Only)await savePairedTbCapability(tx,id,tbCapable?tbScopes:[],now);
    if(stagingTbOnly){
      const resume2000Only=b.tb2000ResumeOnly===true;
      if(resume2000Only&&!form2000Setup)throw new AgentError('Perangkat belum mendukung revisi TB 2000.',403);
      const stagingJob=tbCapable?await claimTb(tx,id,true,tbRevisionCapable,false,tbScopes,formResumeCapable,captureRecoveryCapable,
        typeof b.dmoCollectorSha256==='string'&&/^[a-f0-9]{64}$/.test(b.dmoCollectorSha256)?b.dmoCollectorSha256:'',resume2000Only,form2000RetryCapable,form7000SimulationCapable,noProductionGiCollector,fullCaptureRecoveryJob,form7000RetryJob,materializePin,formSetup&&formPilot.scopedForm):null;
      if(stagingJob&&!offline7000Only)await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{runtimeState:'RUNNING'}});
      return {job:stagingJob};
    }
    await tx.hppSyncJob.updateMany({where:{deviceId:id,status:'RUNNING',leaseUntil:{lte:now}},data:{status:'FAILED',errorCode:'LEASE_EXPIRED',completedAt:now,leaseHash:null,leaseUntil:null}});
    if(await tx.hppSyncJob.count({where:{deviceId:id,status:'RUNNING'}}))return {job:null};
    const job=await tx.hppSyncJob.findFirst({where:{deviceId:id,status:'QUEUED'},orderBy:{createdAt:'asc'}});
    const actual=cfg?await actualDesktopState(tx,cfg):null;
    const tbQueue=tb?await tbState(tx,id,tbCapable,tbRevisionCapable,false,tbScopes):null;
    const pick=desktopQueueDecision({hpp:{oldest:job?.createdAt},settlement:actual,tb:tbQueue,tbCapable});
    if(pick.nextKind===TB_EXTRACT_KIND){
      const candidate=await claimTb(tx,id,true,tbRevisionCapable,false,tbScopes);
      if(candidate)await tx.desktopAgentDevice.update({where:{id},data:{runtimeState:'RUNNING'}});
      return {job:candidate};
    }
    if(!job||pick.nextKind!=='HPP_EXTRACT')return {job:null};
    const lease=secret(),until=new Date(now.getTime()+AGENT_LEASE_MS);
    const updated=await tx.hppSyncJob.updateMany({where:{id:job.id,status:'QUEUED'},data:{status:'RUNNING',startedAt:now,leaseHash:sha(lease),leaseUntil:until}});
    if(updated.count!==1)throw new AgentError('Job conflict',409);
    await tx.desktopAgentDevice.update({where:{id},data:{runtimeState:'RUNNING'}});
    const scope=validateScope(job.scope);
    // Missing rows are allowed only for explicitly empty cells in the pinned baseline
    // for the same period, or an empty target in the same year. Nonblank keys stay required.
    const baseline=await tx.hppPeriodVersion.findUnique({where:{id:job.baselineId},select:{fiscalYear:true,fiscalPeriod:true}});
    const target=await tx.hppPeriodVersion.findFirst({where:{fiscalYear:job.fiscalYear,fiscalPeriod:job.fiscalPeriod,isCurrent:true},select:{id:true}});
    const targetFilled=target?await tx.hppObservation.findFirst({where:{periodVersionId:target.id,OR:[{cogm:{not:null}},{deliveryQty:{not:null}}]},select:{id:true}}):null;
    const emptyRows=baseline?.fiscalYear===job.fiscalYear&&(baseline?.fiscalPeriod===job.fiscalPeriod||!targetFilled)
     ? await tx.hppObservation.findMany({where:{periodVersionId:job.baselineId,cogm:null,deliveryQty:null},select:{materialCode:true,plant:true},take:1000})
     : [];
    const scopeKeys=new Set(scope.map(r=>JSON.stringify([r.code,r.plant])));
    const optionalEmptyScope=emptyRows.map(r=>({code:r.materialCode,plant:r.plant})).filter(r=>scopeKeys.has(JSON.stringify([r.code,r.plant])));
    return {job:{id:job.id,kind:'HPP_EXTRACT',parameters:{year:job.fiscalYear,period:job.fiscalPeriod,scope,optionalEmptyScope},lease,leaseUntil:until.toISOString()}};
   },{isolationLevel:'Serializable'});
   return reply(result);
  }
  if((b.action!=='complete'&&b.action!=='fail'&&b.action!=='defer')||b.kind!=='HPP_EXTRACT')throw new AgentError('Invalid action or job type',400);
  if(typeof b.jobId!=='string'||typeof b.lease!=='string'||! /^[a-f0-9]{64}$/.test(b.lease))throw new AgentError('Invalid job/lease',400);
  const jobId=b.jobId, lease=b.lease;
  const result=await prisma.$transaction(async tx=>{
   const active=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:now}});
   if(active.count!==1)throw new AgentError('Unauthorized',401);
   const job=await tx.hppSyncJob.findFirst({where:{id:jobId,deviceId:id}});
   if(!job||!job.leaseHash||!equalHash(job.leaseHash,sha(lease)))throw new AgentError('Invalid job/lease',409);
   // Retry after a lost response is safe for the same completed payload.
   if(b.action==='complete'&&['REVIEW','PUBLISHED','UNCHANGED'].includes(job.status)){
    let r;try{r=validateAgentResult(b.result,job.fiscalYear,job.fiscalPeriod,validateScope(job.scope));}catch{throw new AgentError('Invalid result',400);}
    if(sha(JSON.stringify(r))===job.resultHash)return {status:job.status,id:job.id,publishedId:job.publishedId};
   }
   if(!leaseValid(job.status,job.leaseUntil,new Date()))throw new AgentError('Job lease expired or closed',409);
   if(b.action==='defer'){
    if(b.state!=='WAITING_LOGIN'&&b.state!=='SAP_BLOCKED')throw new AgentError('Invalid defer state',400);
    const changed=await tx.hppSyncJob.updateMany({where:{id:job.id,status:'RUNNING',leaseHash:job.leaseHash},data:{status:'QUEUED',startedAt:null,leaseHash:null,leaseUntil:null}});
    if(changed.count!==1)throw new AgentError('Job conflict',409);
    await tx.desktopAgentDevice.update({where:{id},data:{runtimeState:b.state as string}});
    return {status:'QUEUED',id:job.id};
   }
   if(b.action==='fail'){
    if(typeof b.code!=='string'||!AGENT_ERRORS.some(x=>x===b.code))throw new AgentError('Invalid failure code',400);
    const changed=await tx.hppSyncJob.updateMany({where:{id:job.id,status:'RUNNING',leaseHash:job.leaseHash},data:{status:'FAILED',errorCode:b.code,completedAt:now,leaseHash:null,leaseUntil:null}});
    if(changed.count!==1)throw new AgentError('Job conflict',409);
    return {status:'FAILED',id:job.id};
   }
   let result;try{result=validateAgentResult(b.result,job.fiscalYear,job.fiscalPeriod,validateScope(job.scope));}catch(e){throw new AgentError(e instanceof Error?e.message:'Invalid result',400);}
   const changed=await tx.hppSyncJob.updateMany({where:{id:job.id,status:'RUNNING',leaseHash:job.leaseHash},data:{status:'REVIEW',result:result as Prisma.InputJsonValue,resultHash:sha(JSON.stringify(result)),sourceMode:result.mode,completedAt:now,leaseUntil:null}});
   if(changed.count!==1)throw new AgentError('Job conflict',409);
   if(process.env.HPP_AGENT_AUTO_FILL_ENABLED==='true'&&result.mode==='SAP_SCRIPT'){
    const actor=await tx.user.findUnique({where:{id:job.requestedById},select:{id:true,isApproved:true,role:true}});
    if(actor?.isApproved&&canManageHpp(actor.role)){
     const candidate=await readSapReview(tx,job.id).catch(e=>{if(e instanceof AgentError&&e.status===413)return null;throw e;});
     if(candidate&&autoSapDisposition(result.mode,true,true,candidate.disposition)){
      const saved=await writeSapReview(tx,candidate,actor.id,AUTO_FILL_NOTE,true);
      return {...saved,id:job.id};
     }
    }
   }
   return {status:'REVIEW',id:job.id};
  },{isolationLevel:'Serializable',timeout:30000});
  return reply(result);
 }catch(e){return fail(e);}
}
