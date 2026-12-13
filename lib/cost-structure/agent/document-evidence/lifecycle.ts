import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { EvidenceDeviceId } from './repository';
import { EVIDENCE_JOB_KIND, reconcileAgentEvidence, type AgentEvidenceAccount, type EvidencePlan } from './model';

import { reconcileCompactJournal } from './sap-compact';

const LEASE_MS=30*60*1000;
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const digestPattern=/^[0-9a-f]{64}$/;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const equal=(a:string,b:string)=>digestPattern.test(a)&&digestPattern.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));

async function lockDevice(tx:Prisma.TransactionClient, deviceId:EvidenceDeviceId){
  const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices WHERE id=${deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
  return !!device;
}

async function lineageActive(tx:Prisma.TransactionClient, plan:EvidencePlan){
  const ids=[plan.current,plan.previous];
  const rows=await tx.$queryRaw<{id:number;run_id:number;upload_id:number;fiscal_year:number;fiscal_period:number;status:string;company_id:number}[]>`
    SELECT p.id, p."activeCalculationRunId" AS run_id, r."uploadId" AS upload_id,
      p."fiscalYear" AS fiscal_year, p."fiscalPeriod" AS fiscal_period, p.status::text AS status, p."companyId" AS company_id
    FROM public.cost_periods p JOIN public.cost_calculation_runs r ON r.id=p."activeCalculationRunId" AND r."isActive" AND r.status='SUCCESS'
    JOIN public.cost_uploads u ON u.id=r."uploadId" AND u."isActiveVersion"
    WHERE p.id IN (${ids[0].periodId},${ids[1].periodId})
    FOR SHARE OF p,r,u`;
  return rows.length===2&&rows[0].company_id===rows[1].company_id&&ids.every((period,index)=>rows.some(row=>
    row.id===period.periodId&&row.run_id===period.runId&&row.upload_id===period.uploadId&&row.fiscal_year===period.fiscalYear&&
    row.fiscal_period===period.fiscalPeriod&&(index===1?row.status==='FINALIZED':row.status==='FINALIZED')));
}

export async function evidenceSlotActive(tx:Prisma.TransactionClient, deviceId:EvidenceDeviceId, now=new Date()){
  const [row]=await tx.$queryRaw<{active:boolean}[]>`SELECT EXISTS(SELECT 1 FROM public.cost_tb_document_evidence_jobs
    WHERE device_id=${deviceId} AND status='RUNNING' AND lease_until>${now}) AS active`;
  return row?.active===true;
}

/** Only the shared dispatcher may call this, after its existing queues yield their SAP slot. */
export async function claimDocumentEvidence(tx:Prisma.TransactionClient, deviceId:EvidenceDeviceId, now=new Date()){
  if(!await lockDevice(tx,deviceId))return null;
  await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status='FAILED',finished_at=${now},lease_hash=NULL,lease_until=NULL
    WHERE device_id=${deviceId} AND status='RUNNING' AND lease_until<=${now}`;
  if(await evidenceSlotActive(tx,deviceId,now))return null;
  const [job]=await tx.$queryRaw<{id:string;plan:EvidencePlan}[]>`
    SELECT id::text,plan FROM public.cost_tb_document_evidence_jobs WHERE device_id=${deviceId} AND status='QUEUED'
    ORDER BY created_at,id LIMIT 1 FOR UPDATE`;
  if(!job)return null;
  if(!await lineageActive(tx,job.plan)){
    await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status='SUPERSEDED',finished_at=${now} WHERE id=${job.id}::uuid`;
    return null;
  }
  const lease=randomBytes(32).toString('hex'),leaseUntil=new Date(now.valueOf()+LEASE_MS);
  await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status='RUNNING',lease_hash=${hash(lease)},lease_until=${leaseUntil} WHERE id=${job.id}::uuid`;
  return {kind:EVIDENCE_JOB_KIND,id:job.id,lease,leaseUntil:leaseUntil.toISOString(),parameters:job.plan};
}

type Completion={action:'complete';rows:AgentEvidenceAccount[]}|{action:'complete';journal:unknown}|{action:'defer'|'fail'};
export async function finishDocumentEvidence(tx:Prisma.TransactionClient, deviceId:EvidenceDeviceId, id:string, lease:string,
  input:Completion, now=new Date()){
  if(!idPattern.test(id)||!digestPattern.test(lease)||!await lockDevice(tx,deviceId))return null;
  const [job]=await tx.$queryRaw<{plan:EvidencePlan;status:string;lease_hash:string|null;lease_until:Date|null;result_hash:string|null}[]>`
    SELECT plan,status,lease_hash,lease_until,result_hash FROM public.cost_tb_document_evidence_jobs
    WHERE id=${id}::uuid AND device_id=${deviceId} FOR UPDATE`;
  if(!job?.lease_hash||!equal(job.lease_hash.trim(),hash(lease)))return null;
  const replay=input.action==='complete'&&['COMPLETED','PARTIAL'].includes(job.status);
  if(!replay&&(job.status!=='RUNNING'||!job.lease_until||job.lease_until<=now))return null;
  if(input.action==='complete'){
    const compact='journal' in input;
    const result=compact?reconcileCompactJournal(job.plan,input.journal):reconcileAgentEvidence(job.plan,input.rows);
    const resultJson=JSON.stringify(result), resultHash=hash(resultJson);
    if(replay)return job.result_hash?.trim()===resultHash?{id,status:job.status}:null;
    if(!await lineageActive(tx,job.plan)){
      await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status='SUPERSEDED',finished_at=${now},lease_hash=NULL,lease_until=NULL
        WHERE id=${id}::uuid`;
      return {id,status:'SUPERSEDED'};
    }
    const complete=result.every(row=>row.matched&&('classificationMatched' in row?row.classificationMatched:row.status==='VERIFIED_ITEMS'));
    const status=complete?'COMPLETED':'PARTIAL';
    await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status=${status},result=${resultJson}::jsonb,
      result_hash=${resultHash},finished_at=${now},lease_until=NULL WHERE id=${id}::uuid`;
    return {id,status};
  }
  const status=input.action==='defer'?'QUEUED':'FAILED';
  await tx.$executeRaw`UPDATE public.cost_tb_document_evidence_jobs SET status=${status},lease_hash=NULL,lease_until=NULL,
    finished_at=${status==='FAILED'?now:null} WHERE id=${id}::uuid`;
  return {id,status};
}
