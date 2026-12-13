import type {NextRequest} from 'next/server';
import {requireCostStructurePrepare} from '@/lib/cost-structure/auth';
import {loadDesktopMaster} from '@/lib/cost-structure/agent/desktop-master';
import {checkTb2000AdditiveRetry,tb2000AdditiveRetryPin,TB2000_ADDITIVE_RETRY,Tb2000RetryGuardError} from '@/lib/cost-structure/agent/tb2000-form-retry';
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
 const pin=tb2000AdditiveRetryPin();
 const {id}=await params;
 if(!pin||pin.jobId!==id)return reply({error:'Pemulihan TB 2000 tidak tersedia.'},404);
 const {config}=pin;
 if(request.headers.get('origin')!==request.nextUrl.origin)return reply({error:'Origin tidak sesuai.'},403);
 const auth=await requireCostStructurePrepare(request);
 if('error' in auth)return auth.error;
 // The action accepts no source, scope, form, or replacement master data.
 const actor=auth.user.uid;
 try{
  if(!await emptyRequestBody(request))return reply({error:'Pemulihan tidak menerima data pengganti.'},400);
  return reply(await prisma.$transaction(async tx=>{
   const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
     WHERE id=${config.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
   if(!device)throw new AgentError('Perangkat staging belum siap.',409);
   const [row]=await tx.$queryRaw<{compactPlan:unknown;summary:unknown}[]>`SELECT "compactPlan",summary
     FROM public.cost_tb_agent_jobs
     WHERE id=${id}::uuid AND "deviceId"=${device.id} AND "requestedById"=${actor}
       AND "companyCode"='2000' AND "fiscalYear"=${config.scope.fiscalYear} AND "fiscalPeriod"=${config.scope.fiscalPeriod}
       AND status='FAILED' AND "completedAt">statement_timestamp()-interval '2 hours' AND "leaseUntil" IS NULL
       AND "resultHash" IS NULL AND "objectKey" IS NULL AND "compactPacket" IS NULL
       AND summary->>'reason'='INVALID_OUTPUT' AND NOT (summary ? 'formRetry')
       AND NOT EXISTS (SELECT 1 FROM public.cost_tb_agent_jobs other WHERE other.id<>${id}::uuid
         AND other."deviceId"=${device.id} AND other.status IN ('QUEUED','RUNNING','WAITING_FORM'))
     FOR UPDATE`;
   if(!row)throw new AgentError('Job tidak memenuhi syarat pemulihan atau sudah dicoba ulang.',409);
   const current=await loadDesktopMaster(tx,config.scope);
   if(!current)throw new AgentError('Master periode belum tersedia.',409);
   let retry;
   try{retry=checkTb2000AdditiveRetry({id,scope:config.scope,plan:row.compactPlan,summary:row.summary,current,pin});}
   catch(e){
    // Preview function log only: never emit the exception, job, form, master, or hashes.
    console.warn('TB2000_FORM_RETRY_REJECTED',e instanceof Tb2000RetryGuardError?e.guard:'UNEXPECTED_VALIDATION_ERROR');
    throw new AgentError('Bukti atau master job tidak memenuhi izin pemulihan.',409);
   }
   const changed=await tx.$executeRaw`UPDATE public.cost_tb_agent_jobs SET status='QUEUED',
     "leaseHash"=NULL,"completedAt"=NULL,
     summary=(summary-'reason')||jsonb_build_object('formRetry',
       jsonb_build_object('protocol',${TB2000_ADDITIVE_RETRY}::text,'reason','INVALID_OUTPUT','actorId',${actor}::integer,'retryAt',statement_timestamp(),
         'previousFailureAt',"completedAt",'beforeMappingSha256',${retry.previousMappingSha256}::text,
         'mappingSha256',${retry.mappingSha256}::text,'sourceSha256',${retry.sourceSha256}::text,
         'inputsSha256',${retry.inputsSha256}::text))
     WHERE id=${id}::uuid AND "deviceId"=${device.id} AND "requestedById"=${actor}
       AND status='FAILED' AND "completedAt">statement_timestamp()-interval '2 hours'
       AND "leaseUntil" IS NULL AND "resultHash" IS NULL AND "objectKey" IS NULL AND "compactPacket" IS NULL
       AND NOT (summary ? 'formRetry') AND summary#>>'{formResume,inputsSha256}'=${retry.inputsSha256}
       AND summary#>>'{formCapture,sourceSha256}'=${retry.sourceSha256}`;
   if(changed!==1)throw new AgentError('Job berubah, pemulihan dibatalkan.',409);
   return {id,status:'QUEUED',phase:'FORM_RESUME'};
  },{isolationLevel:'RepeatableRead'}));
 }catch(e){return fail(e);}
}
