import type {NextRequest} from 'next/server';
import type {Prisma} from '@prisma/client';
import {prisma} from '@/lib/prisma';
import {AgentError,body,fail,reply,user} from '@/lib/hpp/agent-server';
import {productionTbArchiveConfig} from '@/lib/cost-structure/agent/tb-production-release';
import {actualConfig} from '@/lib/settlement/actual-queue';
import {deviceSummary,registerDesktopDevice} from '@/lib/desktop-agent/registry';
import {hasSafeDesktopAdminDataTarget,isDesktopId} from '@/lib/desktop-agent/admin-data-target';
import {queueSapLogin,readSapLoginPanel} from '@/lib/desktop-agent/sap-login-server';
import {adminJobState} from '@/lib/desktop-agent/admin-jobs';
export const dynamic='force-dynamic';
export const runtime='nodejs';

const limit=80, active=['QUEUED','RUNNING','POSTING','UNVERIFIED'];
const hppSelect={id:true,deviceId:true,fiscalYear:true,fiscalPeriod:true,status:true,createdAt:true,leaseUntil:true} as const;
const tbSelect={...hppSelect,companyCode:true} as const;
type SettlementRow={id:string;deviceId:string;year:number;period:number;status:string;company:string|null;createdAt:Date;leaseUntil:Date|null;outcome:string|null};
type TbRow={id:string;deviceId:string;fiscalYear:number;fiscalPeriod:number;status:string;createdAt:Date;leaseUntil:Date|null;companyCode:string;reviewDisposition:string|null;reviewDecision:string|null};
async function snapshots(tx:Prisma.TransactionClient,deviceId:string|null){
 const where=deviceId?{deviceId}:{};
 const readHpp=async()=>{
  const a=await tx.hppSyncJob.findMany({where:{...where,status:{in:active}},select:hppSelect,orderBy:{createdAt:'desc'},take:limit});
  const h=await tx.hppSyncJob.findMany({where:{...where,status:{notIn:active}},select:hppSelect,orderBy:{createdAt:'desc'},take:limit});
  return [...a,...h];
 };
 const readTb=()=>tx.$queryRaw<TbRow[]>`
 SELECT id,"deviceId","fiscalYear","fiscalPeriod",status,"createdAt","leaseUntil","companyCode",
 summary #>> '{comparison,disposition}' AS "reviewDisposition",summary->>'comparisonDecision' AS "reviewDecision"
 FROM public.cost_tb_agent_jobs
 WHERE (${deviceId}::text IS NULL OR "deviceId"=${deviceId}::text)
 ORDER BY CASE WHEN status IN ('QUEUED','RUNNING') THEN 0 ELSE 1 END,"createdAt" DESC LIMIT ${limit}`;
 const cfg=actualConfig();
 const readSettlement=()=>tx.$queryRaw<SettlementRow[]>`
 SELECT * FROM (
  SELECT id::text,"deviceId",year,period,status,company,"createdAt","leaseUntil",result->>'status' AS outcome
   FROM public."SettlementActualJob"
   WHERE (${deviceId}::text IS NULL OR "deviceId"=${deviceId}::text)
  UNION ALL
  SELECT ('daily-'||"workDate"::text),${cfg?.deviceId??''}::text,"fiscalYear","fiscalPeriod",'QUEUED',NULL::text,"createdAt",NULL::timestamptz,NULL::text
   FROM public."SettlementDailyIntent"
   WHERE status='QUEUED' AND "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
    AND ${cfg?.dailyEnabled===true} AND (${deviceId}::text IS NULL OR ${deviceId}::text=${cfg?.deviceId??''})
    AND EXISTS(SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused)
 ) list ORDER BY CASE WHEN status IN ('QUEUED','RUNNING','POSTING','UNVERIFIED') THEN 0 ELSE 1 END,"createdAt" DESC LIMIT ${limit}`;
 const [hpp,tb,settlement]=await Promise.all([process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED==='true'?readHpp():[],
  productionTbArchiveConfig(process.env)?readTb():[],cfg?readSettlement():[]]);
 const now=new Date();
 const jobs=[...hpp.map(j=>({...j,kind:'HPP' as const,companyCode:null,state:adminJobState('HPP',j.status,j.leaseUntil,now)})),
  ...tb.map(({reviewDisposition,reviewDecision,...j})=>({...j,kind:'TB' as const,state:adminJobState('TB',j.status,j.leaseUntil,now,reviewDecision??reviewDisposition)})),
  ...settlement.map(j=>({id:j.id,deviceId:j.deviceId,fiscalYear:j.year,fiscalPeriod:j.period,companyCode:j.company,createdAt:j.createdAt,
   kind:'SETTLEMENT' as const,state:adminJobState('SETTLEMENT',j.status,j.leaseUntil,now,j.outcome)}))];
 const rank={working:0,queued:1,review:2,failed:3,complete:3};
 return jobs.sort((a,b)=>rank[a.state]-rank[b.state]||b.createdAt.getTime()-a.createdAt.getTime()).slice(0,100)
   .map(({id,deviceId,kind,companyCode,fiscalYear,fiscalPeriod,state,createdAt})=>({id,deviceId,kind,companyCode,fiscalYear,fiscalPeriod,state,createdAt}));
}
type OtaDeviceRow={deviceId:string;version:string;phase:string;updateState:string|null};
async function otaVersions(){
 if(process.env.VERCEL_ENV!=='production')return [];
 return prisma.$queryRaw<OtaDeviceRow[]>`
  SELECT p.device_id AS "deviceId", p.version, b.phase, t.state AS "updateState"
  FROM desktop_ota.presence p JOIN desktop_ota.production_device_barrier b ON b.device_id=p.device_id
  LEFT JOIN LATERAL (SELECT state FROM desktop_ota.target WHERE device_id=p.device_id ORDER BY created_at DESC LIMIT 1) t ON true
  JOIN public.desktop_agent_devices d ON d.id=p.device_id WHERE d."revokedAt" IS NULL`;
}
export async function GET(req:NextRequest){
 try{
  const actor=await user(req,false,true);
  if(!hasSafeDesktopAdminDataTarget())return reply({error:'Monitoring perangkat belum aktif pada lingkungan ini.'},404);
  const deviceId=req.nextUrl.searchParams.get('deviceId');
  if(deviceId!==null&&!isDesktopId(deviceId))throw new AgentError('Perangkat tidak valid.',400);
  const [devices,jobs,login,ota]=await Promise.all([prisma.desktopAgentDevice.findMany({select:deviceSummary,orderBy:[{revokedAt:{sort:'asc',nulls:'first'}},{name:'asc'}],take:100}),
   prisma.$transaction(tx=>snapshots(tx,deviceId),{isolationLevel:'RepeatableRead'}),readSapLoginPanel(actor.id),otaVersions().catch(()=>[])]);
  return reply({devices,jobs,login,ota,registrationEnabled:process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED==='true'});
 }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
 try{
  const actor=await user(req,true,true);
  if(!hasSafeDesktopAdminDataTarget())return reply({error:'Registrasi belum aktif pada lingkungan ini.'},404);
  const b=await body(req);
  if(b.action==='register'&&Object.keys(b).length===2){
   if(process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true')throw new AgentError('Registrasi Desktop Agent belum aktif.',404);
   return reply(await registerDesktopDevice(b.name,actor.id),201);
  }

  if((b.action==='rename'||b.action==='revoke')&&isDesktopId(b.deviceId)
    &&Object.keys(b).length===(b.action==='rename'?3:2)){
   const id=b.deviceId;
   if(b.action==='rename'){
    if(typeof b.name!=='string'||!b.name.trim()||b.name.trim().length>80||/[\u0000-\u001f\u007f]/.test(b.name))throw new AgentError('Nama perangkat tidak valid.',400);
    const changed=await prisma.desktopAgentDevice.updateMany({where:{id,revokedAt:null},data:{name:b.name.trim()}});
    if(changed.count!==1)throw new AgentError('Perangkat aktif tidak ditemukan.',404);
    return reply({ok:true});
   }
   if(process.env.VERCEL_ENV!=='production')throw new AgentError('Penghapusan pairing belum tersedia di lingkungan ini.',404);
   const cfg=actualConfig();
   return await prisma.$transaction(async tx=>{
    const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL FOR UPDATE`;
    if(!device)throw new AgentError('Perangkat aktif tidak ditemukan.',404);
    const [guard]=await tx.$queryRaw<{busy:boolean}[]>`
     SELECT desktop_ota.production_device_busy(${id})
      OR EXISTS(SELECT 1 FROM desktop_ota.production_device_barrier WHERE device_id=${id} AND phase<>'IDLE')
      OR EXISTS(SELECT 1 FROM desktop_ota.target WHERE device_id=${id} AND state IN ('QUEUED','CLAIMED','INSTALLING','UNKNOWN'))
      OR (${cfg?.dailyEnabled===true&&cfg?.deviceId===id} AND EXISTS (
          SELECT 1 FROM public."SettlementDailyIntent"
           WHERE status='QUEUED' AND "workDate"=(clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
             AND EXISTS(SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused))) AS busy`;
    if(guard?.busy!==false)throw new AgentError('Selesaikan antrean, pekerjaan, atau pembaruan perangkat sebelum menghapus pairing.',409);
    await tx.desktopAgentDevice.update({where:{id},data:{revokedAt:new Date()}});
    return reply({ok:true});
   },{isolationLevel:'ReadCommitted',timeout:5000});
  }
  if(b.action==='sap-login'&&Object.keys(b).length===2&&isDesktopId(b.deviceId))return reply(await queueSapLogin(b.deviceId,actor.id),202);
  throw new AgentError('Perintah tidak valid.',400);
 }catch(e){return fail(e);}
}
