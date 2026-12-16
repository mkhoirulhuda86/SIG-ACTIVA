import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {AgentError,secret,sha} from '@/lib/hpp/agent-server';
import {isFreshLoginSignal,remoteSapLoginConfig} from './sap-login-policy';

type MachineTx=Pick<Prisma.TransactionClient,'$queryRaw'|'$executeRaw'>;
async function sapIsBusy(tx:MachineTx,id:string) {
 const [row]=await tx.$queryRaw<{busy:boolean}[]>`
 SELECT EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil">now())
 OR EXISTS(SELECT 1 FROM public.cost_tb_agent_jobs WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil">now())
 OR EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${id} AND status IN ('RUNNING','POSTING','UNVERIFIED')) AS busy`;
 return row?.busy??true;
}
async function lockTarget(tx:MachineTx,id:string) {
 const [row]=await tx.$queryRaw<{lastSeenAt:Date|null;runtimeState:string|null}[]>`
 SELECT "lastSeenAt","runtimeState" FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL FOR UPDATE`;
 return row;
}
async function capableOnPc(tx:MachineTx,id:string) {
 const [s]=await tx.$queryRaw<{ready:boolean}[]>`SELECT capable AND checked_at>now()-interval '45 seconds' AS ready
 FROM public.desktop_agent_sap_login_presence WHERE device_id=${id}`;
 return s?.ready===true;
}
export async function recordSapLoginHeartbeat(tx:MachineTx,id:string,state:unknown,capable:unknown){
 const cfg=remoteSapLoginConfig(); if(!cfg)return false;
 const ready=capable===true;
 await tx.$executeRaw`INSERT INTO public.desktop_agent_sap_login_presence(device_id,capable,checked_at)
 VALUES (${id},${ready},now()) ON CONFLICT(device_id) DO UPDATE SET capable=excluded.capable,checked_at=excluded.checked_at`;
 if(!ready||state!=='WAITING_LOGIN')return false;
 const [x]=await tx.$queryRaw<{queued:boolean}[]>`SELECT EXISTS(SELECT 1 FROM public.desktop_agent_sap_login
 WHERE device_id=${id} AND requested_by=${cfg.operatorId} AND state='QUEUED' AND expires_at>now()) AS queued`;
 return x?.queued===true;
}
export async function readSapLoginPanel(actorId:number){
 const cfg=remoteSapLoginConfig();if(!cfg||actorId!==cfg.operatorId)return [];
 const rows=await prisma.$queryRaw<{device_id:string;capable:boolean;state:string|null;outcome:string|null;created_at:Date|null}[]>`
  SELECT d.id AS device_id, COALESCE(p.capable AND p.checked_at>now()-interval '45 seconds',false) AS capable,
   CASE WHEN last.state IN ('QUEUED','RUNNING') AND last.expires_at<=now() THEN 'EXPIRED' ELSE last.state END AS state,last.outcome,last.created_at
  FROM public.desktop_agent_devices d LEFT JOIN public.desktop_agent_sap_login_presence p ON p.device_id=d.id
  LEFT JOIN LATERAL (SELECT state,outcome,expires_at,created_at FROM public.desktop_agent_sap_login WHERE device_id=d.id AND requested_by=${cfg.operatorId} ORDER BY created_at DESC LIMIT 1) last ON true
  WHERE d."revokedAt" IS NULL ORDER BY d."lastSeenAt" DESC NULLS LAST LIMIT 100`;
 return rows.map(r=>({deviceId:r.device_id,capable:r.capable,state:r.state,outcome:r.outcome,createdAt:r.created_at}));
}
export async function queueSapLogin(id:string,actorId:number) {
 const cfg=remoteSapLoginConfig();
 if(!cfg)throw new AgentError('Login SAP dari Admin belum aktif.',404);
 if(cfg.operatorId!==actorId)throw new AgentError('Admin atau perangkat belum diizinkan untuk login SAP.',403);
 return prisma.$transaction(async tx=>{
  const d=await lockTarget(tx,id);
  if(!d||!isFreshLoginSignal(d.lastSeenAt,new Date()))throw new AgentError('Agent offline.',409);
  if(d.runtimeState==='READY')return {state:'READY'};
  if(d.runtimeState!=='WAITING_LOGIN'||!await capableOnPc(tx,id)||await sapIsBusy(tx,id))
   throw new AgentError('Perangkat belum mengizinkan login jarak jauh atau sedang sibuk.',409);
  await tx.$executeRaw`UPDATE public.desktop_agent_sap_login SET state='EXPIRED',claim_hash=NULL
   WHERE device_id=${id} AND state IN ('QUEUED','RUNNING') AND expires_at<=now()`;
  const [latest]=await tx.$queryRaw<{id:string;state:string;recent:boolean}[]>`
   SELECT id,state,created_at>now()-interval '90 seconds' AS recent FROM public.desktop_agent_sap_login
   WHERE device_id=${id} ORDER BY created_at DESC LIMIT 1`;
  if(latest&&['QUEUED','RUNNING'].includes(latest.state))return {jobId:latest.id,state:latest.state};
  if(latest?.recent)throw new AgentError('Tunggu sebelum meminta login lagi.',409);
  const jobId=randomUUID();
  await tx.$executeRaw`INSERT INTO public.desktop_agent_sap_login (id,device_id,requested_by,expires_at)
   VALUES (${jobId},${id},${actorId},now()+interval '90 seconds')`;
  return {jobId,state:'QUEUED'};
 });
}
export async function claimSapLogin(id:string) {
 const cfg=remoteSapLoginConfig();
 if(!cfg)throw new AgentError('Unauthorized',401);
 return prisma.$transaction(async tx=>{
  const d=await lockTarget(tx,id);
  if(d?.runtimeState!=='WAITING_LOGIN'||!isFreshLoginSignal(d.lastSeenAt,new Date())||!await capableOnPc(tx,id)||await sapIsBusy(tx,id))
   return {job:null};
  const actor=await tx.user.findUnique({where:{id:cfg.operatorId},select:{role:true,isApproved:true}});
  if(actor?.role!=='ADMIN_SYSTEM'||!actor.isApproved)return {job:null};
  const claim=secret();
  const [j]=await tx.$queryRaw<{id:string}[]>`UPDATE public.desktop_agent_sap_login
   SET state='RUNNING',claim_hash=${sha(claim)},expires_at=now()+interval '90 seconds'
   WHERE device_id=${id} AND requested_by=${cfg.operatorId} AND state='QUEUED' AND expires_at>now() RETURNING id`;
  return {job:j?{id:j.id,claim}:null};
 });
}
export async function finishSapLogin(id:string,jobId:string,claim:string,outcome:string){
 if(!remoteSapLoginConfig())throw new AgentError('Unauthorized',401);
 const count=await prisma.$executeRaw`UPDATE public.desktop_agent_sap_login j SET state='DONE',outcome=${outcome},claim_hash=NULL
 WHERE j.id=${jobId} AND j.device_id=${id} AND j.state='RUNNING' AND j.claim_hash=${sha(claim)} AND j.expires_at>now()
 AND EXISTS(SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=j.device_id AND d."revokedAt" IS NULL)`;
 if(count!==1)throw new AgentError('Permintaan login tidak lagi aktif.',409);
 return {ok:true};
}

export async function hasActiveSapLogin(tx:MachineTx,id:string){
 if(!remoteSapLoginConfig())return false;
 const [r]=await tx.$queryRaw<{active:boolean}[]>`SELECT EXISTS(SELECT 1 FROM public.desktop_agent_sap_login
 WHERE device_id=${id} AND state='RUNNING' AND expires_at>now()) AS active`;
 return r?.active===true;
}
