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
import {claimTb, compactTbEnabled, handleTbAgent, tbEnabled, tbHistory, tbRevisionEnabled, tbState} from '@/lib/cost-structure/agent/tb-queue';
import {TB_EXTRACT_KIND} from '@/lib/cost-structure/agent/tb-preview';
import {archiveTbEnabled} from '@/lib/cost-structure/agent/tb-archive';
import type { Prisma } from '@prisma/client';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){
 if(process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true'&&!compactTbEnabled())return reply({error:'SAP Sync belum diaktifkan'},404);
 try{
  const id=await device(req), b=await body(req);
  if(b.protocol!==1)throw new AgentError('Unsupported protocol',400);
  const now=new Date();
  if(compactTbEnabled()){
   if(b.kind===TB_EXTRACT_KIND)return reply(await handleTbAgent(id,b));
   if(b.action==='listJobs'){
    const items=(await tbHistory(prisma,id)).map(j=>({kind:TB_EXTRACT_KIND,year:j.fiscalYear,period:j.fiscalPeriod,
      status:j.status,requestedAt:j.createdAt.toISOString()}));
    return reply({ok:true,items});
   }
   if(b.action!=='poll'&&b.action!=='heartbeat')throw new AgentError('Invalid compact agent action',400);
   if(b.action==='heartbeat'&&!isAgentState(b.state))throw new AgentError('Invalid agent state',400);
   const capable=b.tbCapable===true&&b.tbCompactCapable===true&&(!archiveTbEnabled()||b.tbArchiveCapable===true);
   if(b.tbCompanyCode!==undefined&&b.tbCompanyCode!=='2000'&&b.tbCompanyCode!=='7000')
    throw new AgentError('Invalid TB pilot company scope',400);
   const companyCode=b.tbCompanyCode==='2000'||b.tbCompanyCode==='7000'?b.tbCompanyCode:null;
   const revCapable=tbRevisionEnabled()&&capable&&b.tbRevisionCapable===true;
   const revOnly=b.action==='poll'&&b.revisionOnly===true;
   if(revOnly&&!revCapable)return reply({job:null});
   return reply(await prisma.$transaction(async tx=>{
    const active=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:now,
      runtimeState:b.action==='heartbeat'?String(b.state):'READY'}});
    if(active.count!==1)throw new AgentError('Unauthorized',401);
    const queue=await tbState(tx,id,capable,revCapable,revOnly,companyCode);
    if(b.action==='heartbeat')return {ok:true,...(companyCode?{tbCompanyCode:companyCode}:{}),hasQueued:Boolean(queue.oldest)&&capable,
      hasRevision:revCapable&&queue.revisionQueued,
      nextKind:queue.active||!queue.oldest||!capable?null:TB_EXTRACT_KIND};
    if(!capable||queue.active||!queue.oldest)return {job:null};
    const job=await claimTb(tx,id,true,revCapable,revOnly,companyCode);
    if(job){
     // The staging role has column-level grants. Return only an affected-row count.
     const running=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{runtimeState:'RUNNING'}});
     if(running.count!==1)throw new AgentError('Unauthorized',401);
    }
    return {job};
   }));
  }

  const tb=tbEnabled();
  const tbCapable=tb&&b.tbCapable===true;
  if(b.kind===TB_EXTRACT_KIND){
   if(!tb)throw new AgentError('TB Sync belum aktif di staging',404);
   return reply(await handleTbAgent(id,b));
  }
  const settle=actualConfig();
  const cfg=settle?.deviceId===id?settle:null;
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
    status:job.status,requestedAt:job.createdAt.toISOString()})),...settlement.map(job=>({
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
    const hpp=await tx.hppSyncJob.findFirst({where:{deviceId:id,status:'QUEUED'},select:{createdAt:true},orderBy:{createdAt:'asc'}});
    const actual=cfg?await actualDesktopState(tx,cfg):null;
    const tbQueue=tb?await tbState(tx,id):null;
    const ordered=[{kind:'HPP_EXTRACT',at:hpp?.createdAt},{kind:'SETTLEMENT_ACTUAL',at:actual?.oldest},
     {kind:TB_EXTRACT_KIND,at:tbCapable?tbQueue?.oldest:null}].filter(j=>j.at).sort((a,b)=>a.at!.valueOf()-b.at!.valueOf());
    return {ok:true,hasQueued:ordered.length>0,nextKind:actual?.active||tbQueue?.active?null:ordered[0]?.kind??null};
   });
   return reply(result);
  }
  if(b.action==='poll'){
   const result=await prisma.$transaction(async tx=>{
    // Lock the device row: revoke and poll/submit are serialized for this device.
    const active=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{lastSeenAt:now,runtimeState:'READY'}});
    if(active.count!==1)throw new AgentError('Unauthorized',401);
    await tx.hppSyncJob.updateMany({where:{deviceId:id,status:'RUNNING',leaseUntil:{lte:now}},data:{status:'FAILED',errorCode:'LEASE_EXPIRED',completedAt:now,leaseHash:null,leaseUntil:null}});
    if(await tx.hppSyncJob.count({where:{deviceId:id,status:'RUNNING'}}))return {job:null};
    const job=await tx.hppSyncJob.findFirst({where:{deviceId:id,status:'QUEUED'},orderBy:{createdAt:'asc'}});
    const actual=cfg?await actualDesktopState(tx,cfg):null;
    const tbQueue=tb?await tbState(tx,id):null;
    if(actual?.active||tbQueue?.active)return {job:null};
    if(tbCapable&&tbQueue?.oldest&&(!job||tbQueue.oldest.valueOf()<job.createdAt.valueOf())&&
      (!actual?.oldest||tbQueue.oldest.valueOf()<=actual.oldest.valueOf())){
      const candidate=await claimTb(tx,id);
      if(candidate)await tx.desktopAgentDevice.update({where:{id},data:{runtimeState:'RUNNING'}});
      return {job:candidate};
    }
    if(!job)return {job:null};
    if(actual?.active||(actual?.oldest&&new Date(actual.oldest).valueOf()<job.createdAt.valueOf()))return {job:null};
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
