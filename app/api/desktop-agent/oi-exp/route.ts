import type {NextRequest} from 'next/server';
import {prisma} from '@/lib/prisma';
import {AgentError,body,device,equalHash,fail,reply,secret,sha} from '@/lib/hpp/agent-server';
import {isOiExpStaging,restoreOiExpJob,oiExpFixturePreview} from '@/lib/fluktuasi/oi-exp-preview.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
type LockedJob={id:string;status:string;scope:unknown;leaseHash:string|null;leaseUntil:Date|null};

export async function POST(req:NextRequest){
 if(!isOiExpStaging(process.env))return reply({error:'Pilot staging tidak aktif'},404);
 try{
  const id=await device(req),b=await body(req);
  if(b.protocol!==1||(b.action!=='poll'&&b.action!=='complete'))throw new AgentError('Invalid protocol or action',400);
  const result=await prisma.$transaction(async tx=>{
   const active=await tx.$queryRaw<unknown[]>`SELECT id FROM desktop_agent_devices WHERE id=${id} AND "revokedAt" IS NULL FOR UPDATE`;
   if(active.length!==1)throw new AgentError('Unauthorized',401);
   if(b.action==='poll'){
    await tx.$executeRaw`UPDATE oi_exp_agent_pilot_jobs SET status='FAILED',"errorCode"='LEASE_EXPIRED',"completedAt"=now(),"leaseHash"=NULL,"leaseUntil"=NULL WHERE "deviceId"=${id} AND status='RUNNING' AND "leaseUntil"<=now()`;
    const [j]=await tx.$queryRaw<LockedJob[]>`SELECT id,status,scope FROM oi_exp_agent_pilot_jobs WHERE "deviceId"=${id} AND status IN ('QUEUED','RUNNING') LIMIT 1 FOR UPDATE`;
    if(!j||j.status!=='QUEUED')return {job:null};
    let spec;
    try{spec=restoreOiExpJob(j.scope);}catch{throw new AgentError('Invalid queued scope',409);}
    const lease=secret(), until=new Date(Date.now()+5*60_000);
    await tx.$executeRaw`UPDATE oi_exp_agent_pilot_jobs SET status='RUNNING',"leaseHash"=${sha(lease)},"leaseUntil"=${until} WHERE id=${j.id}`;
    return {job:{id:j.id,kind:'OI_EXP_EXTRACT',parameters:spec,lease,leaseUntil:until.toISOString(),source:'SYNTHETIC'}};
   }
   const {jobId,lease}=b;
   if(typeof jobId!=='string'||!/^[a-f0-9-]{36}$/.test(jobId)||typeof lease!=='string'||!/^[a-f0-9]{64}$/.test(lease))throw new AgentError('Invalid job or lease',400);
   const [j]=await tx.$queryRaw<LockedJob[]>`SELECT id,status,scope,"leaseHash","leaseUntil" FROM oi_exp_agent_pilot_jobs WHERE id=${jobId} AND "deviceId"=${id} FOR UPDATE`;
   if(!j?.leaseHash||!equalHash(j.leaseHash,sha(lease)))throw new AgentError('Invalid job or lease',409);
   let preview;
   try{preview=oiExpFixturePreview(j.scope,b.result);}catch{throw new AgentError('Only the expected synthetic result is accepted',400);}
   if(j.status==='PREVIEW')return {id:j.id,status:'PREVIEW'};
   if(j.status!=='RUNNING'||!j.leaseUntil||j.leaseUntil.getTime()<=Date.now())throw new AgentError('Lease expired',409);
   await tx.$executeRaw`UPDATE oi_exp_agent_pilot_jobs SET status='PREVIEW',preview=${JSON.stringify(preview)}::jsonb,"completedAt"=now(),"leaseUntil"=NULL WHERE id=${j.id}`;
   return {id:j.id,status:'PREVIEW'};
  },{isolationLevel:'Serializable'});
  return reply(result);
 }catch(e){return fail(e);}
}
