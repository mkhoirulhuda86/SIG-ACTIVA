import type {NextRequest} from 'next/server';
import {requireCostStructurePrepare} from '@/lib/cost-structure/auth';
import {tb7000FormRetryPin} from '@/lib/cost-structure/agent/tb7000-form-pilot';
import {validateTb7000FormRetry} from '@/lib/cost-structure/agent/tb7000-form-retry';
import {AgentError,fail,reply} from '@/lib/hpp/agent-server';
import {prisma} from '@/lib/prisma';

async function emptyRequestBody(request: NextRequest): Promise<boolean>{
 const length=request.headers.get('content-length');
 if(length!==null&&length!=='0')return false;
 if(request.body===null)return true;
 const reader=request.body.getReader();
 try{
  // Empty transport implementations may deliver one zero-byte chunk before EOF.
  // Bound framing work and never accumulate, parse, or accept replacement input.
  for(let reads=0;reads<8;reads++){
   const chunk=await reader.read();
   if(chunk.done)return true;
   if(!(chunk.value instanceof Uint8Array)||chunk.value.byteLength!==0)return false;
  }
  return false;
 }finally{
  void reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}

export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
 const pin=tb7000FormRetryPin(),{id}=await params;
 if(!pin||pin.jobId!==id||!pin.config.noProductionGi)return reply({error:'Pemulihan TB 7000 tidak tersedia.'},404);
 if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
 const auth=await requireCostStructurePrepare(request);
 if('error' in auth)return auth.error;
 const actor=auth.user.uid,trust=pin.config.noProductionGi;
 try{
  if(!await emptyRequestBody(request))return reply({error:'Pemulihan tidak menerima data pengganti.'},400);
  return reply(await prisma.$transaction(async tx=>{
   const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
     WHERE id=${pin.config.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
   if(!device)throw new AgentError('Perangkat staging belum siap.',409);
   const [row]=await tx.$queryRaw<{compactPlan:unknown;summary:unknown}[]>`SELECT "compactPlan",summary
     FROM public.cost_tb_agent_jobs
     WHERE id=${id}::uuid AND "deviceId"=${device.id} AND "requestedById"=${actor}
       AND "companyCode"='7000' AND "fiscalYear"=2026 AND "fiscalPeriod"=10
       AND status='FAILED' AND "completedAt">statement_timestamp()-interval '2 hours' AND "leaseUntil" IS NULL
       AND "resultHash" IS NULL AND "objectKey" IS NULL AND "compactPacket" IS NULL
       AND summary->>'reason'='SCRIPT_FAILED' AND NOT (summary ? 'form7000Retry')
       AND NOT EXISTS (SELECT 1 FROM public.cost_tb_agent_jobs other WHERE other.id<>${id}::uuid
         AND other."deviceId"=${device.id} AND other."companyCode"='7000' AND other."fiscalYear"=2026
         AND other."fiscalPeriod"=10 AND other.status IN ('QUEUED','RUNNING','WAITING_FORM'))
     FOR UPDATE`;
   if(!row||!validateTb7000FormRetry(row.compactPlan,row.summary,{...pin,trust}))
      throw new AgentError('Job atau bukti tidak memenuhi syarat pemulihan.',409);
   const changed=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='QUEUED',
     "leaseHash"=NULL,"completedAt"=NULL,
     summary=(summary-'reason')||jsonb_build_object('form7000Retry',
       jsonb_build_object('reason','SCRIPT_FAILED','actorId',${actor}::integer,'retryAt',statement_timestamp(),
         'previousFailureAt',"completedAt",'sourceSha256',${pin.sourceSha256}::text,'inputsSha256',${pin.inputsSha256}::text))
     WHERE id=${id}::uuid AND "deviceId"=${device.id} AND "requestedById"=${actor}
       AND status='FAILED' AND "completedAt">statement_timestamp()-interval '2 hours' AND NOT (summary ? 'form7000Retry')
       AND summary#>>'{formResume,inputsSha256}'=${pin.inputsSha256}
       AND summary#>>'{formCapture,sourceSha256}'=${pin.sourceSha256}`;
   if(changed!==1)throw new AgentError('Job berubah, pemulihan dibatalkan.',409);
   return {id,status:'QUEUED',phase:'FORM_RESUME'};
  },{isolationLevel:'RepeatableRead'}));
 }catch(e){return fail(e);}
}
