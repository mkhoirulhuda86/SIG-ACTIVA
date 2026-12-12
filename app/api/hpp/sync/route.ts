import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { AgentError, body, fail, reply, user } from '@/lib/hpp/agent-server';
import { canPublishSource, validatePeriod, validateScope } from '@/lib/hpp/agent-model';
import {keepCurrentSapReview,readSapReview,writeSapReview} from '@/lib/hpp/agent-publish';
import {hppJobHistory} from '@/lib/hpp/agent-history';
import type {SapDisposition} from '@/lib/hpp/agent-publish-policy';
import { deviceSummary,registerDesktopDevice } from '@/lib/desktop-agent/registry';
import type { Prisma } from '@prisma/client';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const deviceSelect=deviceSummary;
const jobSelect={id:true,fiscalYear:true,fiscalPeriod:true,baselineId:true,deviceId:true,status:true,sourceMode:true,createdAt:true,startedAt:true,completedAt:true,reviewedAt:true,reviewedById:true,publishedId:true,errorCode:true,leaseUntil:true,requestedById:true} as const;
export async function GET(req:NextRequest){
 if(process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true')return reply({error:'SAP Sync belum diaktifkan'},404);
 try{
  const u=await user(req);
  const id=req.nextUrl.searchParams.get('jobId');
  if(id){const x=await prisma.$transaction(tx=>readSapReview(tx,id),{isolationLevel:'RepeatableRead'});
   if(x.r.mode!=='SAP_SCRIPT'||x.disposition!=='replace')throw new AgentError('Hasil ini tidak memerlukan review penggantian',409);
   return reply({id,hash:x.j.resultHash,mode:x.r.mode,year:x.r.year,plan:x.plan,disposition:x.disposition,previous:x.previous,rows:x.r.rows});}
  const [devices,jobs]=await Promise.all([prisma.desktopAgentDevice.findMany({select:deviceSelect,orderBy:{createdAt:'desc'},take:100}),prisma.hppSyncJob.findMany({select:{...jobSelect,published:{select:{revision:true,correctionNote:true}}},orderBy:{createdAt:'desc'},take:100})]);
  // Legacy REVIEW rows also use the latest active period, without rewriting history.
  const pending=jobs.filter(j=>j.status==='REVIEW'&&j.sourceMode==='SAP_SCRIPT');
  const decisions=new Map<string,SapDisposition>();
  for(let i=0;i<pending.length;i+=4){
   await Promise.all(pending.slice(i,i+4).map(async j=>{
    try{const x=await prisma.$transaction(tx=>readSapReview(tx,j.id),{isolationLevel:'RepeatableRead'});decisions.set(j.id,x.disposition);}
    catch(e){if(!(e instanceof AgentError)||![409,413].includes(e.status))throw e;decisions.set(j.id,'hold');}
   }));
  }
  const history=jobs.map(({published,...j})=>({...j,...hppJobHistory({...j,published},decisions.get(j.id)??null)}));
  return reply({devices,jobs:history,isAdmin:u.role==='ADMIN_SYSTEM',sapPublishEnabled:process.env.HPP_AGENT_SAP_PUBLISH_ENABLED==='true',autoFillEnabled:process.env.HPP_AGENT_AUTO_FILL_ENABLED==='true'});
 }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
 if(process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true')return reply({error:'SAP Sync belum diaktifkan'},404);
 try{
  const u=await user(req,true),b=await body(req);
  if(b.action==='register'){
   if(u.role!=='ADMIN_SYSTEM')throw new AgentError('Admin only',403);
   return reply(await registerDesktopDevice(b.name,u.id),201);
  }
  if(b.action==='revoke'){
   if(u.role!=='ADMIN_SYSTEM')throw new AgentError('Admin only',403);
   if(typeof b.deviceId!=='string')throw new AgentError('Device required',400);
   const id=b.deviceId,now=new Date();
   await prisma.$transaction(async tx=>{
    const d=await tx.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{revokedAt:now}});
    if(d.count!==1)throw new AgentError('Device tidak aktif',409);
    await tx.hppSyncJob.updateMany({where:{deviceId:id,status:{in:['QUEUED','RUNNING','REVIEW']}},data:{status:'CANCELLED',completedAt:now,leaseHash:null,leaseUntil:null,errorCode:'DEVICE_REVOKED'}});
   },{isolationLevel:'Serializable'});
   return reply({ok:true});
  }
  if(b.action==='enqueue'){
   let p;try{p=validatePeriod(b.year,b.period);}catch{throw new AgentError('Periode tidak valid',400);}
   if(typeof b.deviceId!=='string')throw new AgentError('Pilih device',400);
   const deviceId=b.deviceId;
   const job=await prisma.$transaction(async tx=>{
    const d=await tx.$queryRaw<{id:string}[]>`SELECT id FROM desktop_agent_devices WHERE id=${deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
    if(d.length!==1)throw new AgentError('Device tidak aktif',409);
    const baseline=await tx.hppPeriodVersion.findFirst({where:{fiscalYear:p.year,fiscalPeriod:{lte:p.period},isCurrent:true,publishedAt:{not:null}},orderBy:{fiscalPeriod:'desc'},select:{id:true}});
    if(!baseline)throw new AgentError('Belum ada periode acuan pada tahun ini. Publikasikan Excel terlebih dahulu.',409);
    const observations=await tx.hppObservation.findMany({where:{periodVersionId:baseline.id},select:{materialCode:true,materialName:true,plant:true},take:1001});
    const scope=validateScope(observations.map(x=>({code:x.materialCode,name:x.materialName,plant:x.plant})));
    return tx.hppSyncJob.create({data:{id:randomUUID(),fiscalYear:p.year,fiscalPeriod:p.period,baselineId:baseline.id,requestedById:u.id,deviceId,status:'QUEUED',scope:scope as Prisma.InputJsonValue},select:jobSelect});
   },{isolationLevel:'Serializable'});
   return reply({job},201);
  }
  if(typeof b.jobId!=='string')throw new AgentError('Job required',400);
  const id=b.jobId;
  if(b.action==='cancel'){
   const count=await prisma.hppSyncJob.updateMany({where:{id,status:{in:['QUEUED','RUNNING']}},data:{status:'CANCELLED',completedAt:new Date(),reviewedById:u.id,reviewedAt:new Date(),leaseHash:null,leaseUntil:null}});
   if(count.count!==1)throw new AgentError('Job sudah ditutup',409);
   return reply({ok:true});
  }
  if(b.action!=='publish'&&b.action!=='keep-current')throw new AgentError('Invalid action',400);
  if(b.action==='publish'&&process.env.HPP_AGENT_SAP_PUBLISH_ENABLED!=='true')throw new AgentError('Publikasi SAP belum diaktifkan; validasi pilot terlebih dahulu.',403);
  const result=await prisma.$transaction(async tx=>{
   const approved=await tx.user.findUnique({where:{id:u.id},select:{role:true,isApproved:true}});
   if(!approved?.isApproved||approved.role!==u.role)throw new AgentError('Forbidden',403);
   const candidate=await readSapReview(tx,id);
   const {j,r,plan,disposition}=candidate;
   if(!canPublishSource(r.mode))throw new AgentError('Data sintetis tidak boleh dipublikasikan',403);
   if(b.hash!==j.resultHash||b.currentId!==plan.currentId||disposition!=='replace')throw new AgentError('Preview berubah atau tidak lagi perlu penggantian; muat ulang antrean',409);
   if(b.action==='keep-current'){
    if(b.confirmKeep!==true)throw new AgentError('Konfirmasi mempertahankan data wajib',400);
    return keepCurrentSapReview(tx,candidate,u.id);
   }
   if(b.confirm!==true||b.confirmReplace!==true)throw new AgentError('Konfirmasi penggantian data wajib',400);
   const reason=typeof b.reason==='string'?b.reason.trim():'';
   if(reason.length<5||reason.length>1000)throw new AgentError('Catatan review 5–1000 karakter wajib',400);
   return writeSapReview(tx,candidate,u.id,reason,false);
  },{isolationLevel:'Serializable',timeout:30000});
  return reply(result);
 }catch(e){return fail(e);}
}
