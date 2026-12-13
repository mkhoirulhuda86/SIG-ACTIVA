import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prepareTieredDocumentEvidence } from './planner';

declare const verifiedDevice: unique symbol;
export type EvidenceDeviceId=string & { [verifiedDevice]:true };
const idPattern=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Use only after authorizing the device through the shared desktop-agent transport. */
export function evidenceDevice(deviceId:string, authorizedId:string):EvidenceDeviceId | null {
  return idPattern.test(deviceId)&&deviceId===authorizedId?deviceId as EvidenceDeviceId:null;
}

type FinalizedTb = {periodId:number;runId:number};

/** Finalization hands off the exact committed TB. Polling uses the same function
 * without a selector to recover a missed handoff or a late comparison month. */
export async function queueNextAcceptedEvidence(tx: Prisma.TransactionClient,deviceId:EvidenceDeviceId,rolloutStart:Date,target?:FinalizedTb){
  if(target&&[target.periodId,target.runId].some(id=>!Number.isSafeInteger(id)||id<1||id>2147483647))return null;
  const periodId=target?.periodId??null, runId=target?.runId??null;
  if(!Number.isFinite(rolloutStart.valueOf()))throw new Error('INVALID_EVIDENCE_ROLLOUT');
  // Lock order matches the paired desktop dispatcher: take the device lock before choosing work.
  const devices=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
      WHERE id=${deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
  if(devices.length!==1)return null;

  const [candidate]=await tx.$queryRaw<{periodId:number;runId:number}[]>`
    SELECT p.id AS "periodId",r.id AS "runId"
    FROM public.cost_periods p
    JOIN public.cost_calculation_runs r ON r.id=p."activeCalculationRunId" AND r."isActive" AND r.status='SUCCESS'
    JOIN public.cost_uploads u ON u.id=r."uploadId" AND u."isActiveVersion" AND u."storageProvider"='TB_SAP_ARCHIVE'
    JOIN public.cost_tb_agent_jobs j ON j.id::text = r."sourceSnapshotJson"->>'jobId' AND j."deviceId"=${deviceId}
    JOIN public.cost_periods prev ON prev."companyId"=p."companyId" AND prev.status='FINALIZED'
      AND prev."fiscalYear"=CASE WHEN p."fiscalPeriod"=1 THEN p."fiscalYear"-1 ELSE p."fiscalYear" END
      AND prev."fiscalPeriod"=CASE WHEN p."fiscalPeriod"=1 THEN 12 ELSE p."fiscalPeriod"-1 END
    JOIN public.cost_calculation_runs prev_run ON prev_run.id=prev."activeCalculationRunId" AND prev_run."isActive" AND prev_run.status='SUCCESS'
    JOIN public.cost_uploads prev_upload ON prev_upload.id=prev_run."uploadId" AND prev_upload."isActiveVersion"
    WHERE p.status='FINALIZED' AND r."createdAt">=${rolloutStart}
      AND (${periodId}::integer IS NULL OR (p.id=${periodId} AND r.id=${runId}))
      AND r."sourceSnapshotJson"->>'sourceMode'='SAP_LIVE'
      AND NOT EXISTS (SELECT 1 FROM public.cost_tb_document_evidence_jobs e
        WHERE e.current_run_id=r.id AND e.previous_run_id=prev_run.id AND e.period_id=p.id)
    ORDER BY r."createdAt",r.id LIMIT 1`;
  if(!candidate||(target&&(candidate.periodId!==target.periodId||candidate.runId!==target.runId)))return null;
  const plan=await prepareTieredDocumentEvidence(tx,candidate);
  if(!plan)return null;
  const [created]=await tx.$queryRaw<{id:string;status:'QUEUED'|'SKIPPED'}[]>`
    INSERT INTO public.cost_tb_document_evidence_jobs (id,device_id,period_id,current_run_id,previous_run_id,lineage_key,status,plan)
    VALUES (${randomUUID()}::uuid,${deviceId},${plan.current.periodId},${plan.current.runId},${plan.previous.runId},${plan.key},
      ${plan.accounts.length?'QUEUED':'SKIPPED'},${JSON.stringify(plan)}::jsonb)
    ON CONFLICT (lineage_key) DO NOTHING RETURNING id::text,status`;
  return created??null;
}
