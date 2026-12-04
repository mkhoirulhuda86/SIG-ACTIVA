import {randomUUID} from 'node:crypto';
import type {NextRequest} from 'next/server';
import {prisma} from '@/lib/prisma';
import {AgentError,body,fail,reply,user} from '@/lib/hpp/agent-server';
import {isOiExpStaging} from '@/lib/fluktuasi/oi-exp-preview.mjs';
import {makeSigActivaOiExpJob} from '@/lib/fluktuasi/oi-exp-scope.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(req:NextRequest){
 if(!isOiExpStaging(process.env))return reply({error:'Pilot staging tidak aktif'},404);
 try{
  const actor=await user(req);
  const [devices,jobs]=await Promise.all([
   prisma.desktopAgentDevice.findMany({where:{revokedAt:null},select:{id:true,name:true},orderBy:{name:'asc'},take:50}),
   prisma.$queryRaw`SELECT id,status,scope->>'period' AS period,preview,"errorCode","createdAt" FROM oi_exp_agent_pilot_jobs WHERE "requestedById"=${actor.id} ORDER BY "createdAt" DESC LIMIT 25`
  ]);
  return reply({devices,jobs});
 }catch(e){return fail(e);}
}
export async function POST(req:NextRequest){
 if(!isOiExpStaging(process.env))return reply({error:'Pilot staging tidak aktif'},404);
 try{
  const actor=await user(req,true), b=await body(req);
  if(b.action!=='enqueue'||typeof b.deviceId!=='string'||!/^[a-f0-9-]{36}$/.test(b.deviceId))throw new AgentError('Pilih desktop agent yang terdaftar',400);
  if(typeof b.period!=='string'||!/^20\d\d\.(0[1-9]|1[0-2])$/.test(b.period))throw new AgentError('Pilih periode penarikan',400);
  const deviceId=b.deviceId,period=b.period,id=randomUUID();
  await prisma.$transaction(async tx=>{
   const device=await tx.$queryRaw<unknown[]>`SELECT id FROM desktop_agent_devices WHERE id=${deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
   if(device.length!==1)throw new AgentError('Desktop agent tidak aktif',409);
   await tx.$executeRaw`UPDATE oi_exp_agent_pilot_jobs SET status='FAILED',"errorCode"='LEASE_EXPIRED',"completedAt"=now(),"leaseHash"=NULL,"leaseUntil"=NULL WHERE "deviceId"=${deviceId} AND status='RUNNING' AND "leaseUntil"<=now()`;
   const pending=await tx.$queryRaw<unknown[]>`SELECT id FROM oi_exp_agent_pilot_jobs WHERE "deviceId"=${deviceId} AND status IN ('QUEUED','RUNNING')`;
   if(pending.length)throw new AgentError('Desktop agent masih memiliki job aktif',409);
   let job;
   try{job=await makeSigActivaOiExpJob({fluktuasiSheetRows:{findMany:()=>tx.$queryRaw<{accountCode:string}[]>`SELECT "accountCode" FROM oi_exp_agent_pilot_accounts ORDER BY "accountCode" LIMIT 1001`}},{period,itemMode:'all',from:undefined,to:undefined,keyDate:undefined});}
   catch{throw new AgentError('Daftar akun G/L staging kosong atau tidak valid',409);}
   await tx.$executeRaw`INSERT INTO oi_exp_agent_pilot_jobs(id,"requestedById","deviceId",status,scope,"createdAt") VALUES (${id},${actor.id},${deviceId},'QUEUED',${JSON.stringify(job)}::jsonb,now())`;
  },{isolationLevel:'Serializable'});
  return reply({id,status:'QUEUED',period},201);
 }catch(e){return fail(e);}
}
