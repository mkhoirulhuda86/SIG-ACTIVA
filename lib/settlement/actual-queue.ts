import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { AgentError, secret, sha } from '@/lib/hpp/agent-server';
import { actualSummary, mergeFiEvidence, normalizeFiEvidence } from './actual-result';
import { productionTbArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import {hasActiveSapLogin} from '@/lib/desktop-agent/sap-login-server';
import { tbState } from '@/lib/cost-structure/agent/tb-queue';
import { settlementDeviceIds } from './actual-device-policy';
import type { ActualCompany, ActualScope } from './actual-result';

export type ActualConfig = {deviceId:string; companies:ActualCompany[]; dailyEnabled?:boolean};
export type ActualOperatorConfig = ActualConfig & {eligibleDeviceIds:string[]};
type Row = ActualScope & {id:string; status:string; preparedOrderCount:number|null; postingGrantedAt:Date|null};
type Queryable = Pick<typeof prisma,'$queryRaw'>;

export async function actualDesktopState(tx:Queryable,cfg:ActualConfig) {
  const [row]=await tx.$queryRaw<{active:boolean;oldest:Date|null}[]>`WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date AS date),
  ready_schedule AS (SELECT ${cfg.dailyEnabled===true} AND EXISTS (SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused) AS yes)
  SELECT EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status IN ('RUNNING','POSTING') AND "leaseUntil">now()) AS active,
    CASE WHEN EXISTS(SELECT 1 FROM public."SettlementActualJob"
      WHERE status='UNVERIFIED' OR (status IN ('RUNNING','POSTING')
        AND ("deviceId"<>${cfg.deviceId} OR "leaseUntil"<=now()))) THEN NULL
    ELSE (SELECT min(candidate.created) FROM (
      SELECT j."createdAt" AS created FROM public."SettlementActualJob" j, today t, ready_schedule r
        WHERE j."deviceId"=${cfg.deviceId} AND j.status='QUEUED' AND j."workDate"=t.date AND (j.source='MANUAL' OR r.yes)
      UNION ALL
      SELECT d."createdAt" FROM public."SettlementDailyIntent" d, today t, ready_schedule r
        WHERE d.status='QUEUED' AND d."workDate"=t.date AND r.yes
      UNION ALL
      SELECT j."updatedAt"+interval '10 minutes' FROM public."SettlementActualJob" j
        WHERE j."deviceId"=${cfg.deviceId} AND j.status='DONE'
        AND j."postingGrantedAt">now()-interval '48 hours' AND j.period BETWEEN 1 AND 12
        AND j.company IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.companies)}::jsonb))
        AND j.result->'fiRetryPending'='true'::jsonb AND j.result->>'fiRetryAttempts' IN ('0','1','2')
        AND j."updatedAt"<=now()-interval '10 minutes'
    ) candidate) END AS oldest`;
  return row??{active:false,oldest:null};
}

export async function actualDesktopHistory(tx:Queryable,cfg:ActualConfig) {
  return tx.$queryRaw<{company:string;year:number;period:number;status:string;outcome:string|null;createdAt:Date}[]>`SELECT
    company,year,period,status,result->>'status' AS outcome,"createdAt" FROM public."SettlementActualJob"
    WHERE "deviceId"=${cfg.deviceId} ORDER BY "createdAt" DESC LIMIT 30`;
}

const validId=(v:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const validHash=(v:string)=>/^[a-f0-9]{64}$/.test(v);
function productionDatabaseMatches(value: string | undefined) {
  try {
    const ref='qkduwopjxagzcdvzsddf';
    const t=new URL(value??'');
    return ['postgres:','postgresql:'].includes(t.protocol) &&
      (t.hostname==='db.'+ref+'.supabase.co' ||
       (t.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(t.username).endsWith('.'+ref)));
  } catch {return false;}
}
export function actualConfig(env=process.env):ActualOperatorConfig|null {
  if (env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||env.SETTLEMENT_ACTUAL_ENABLED!=='1'||!productionDatabaseMatches(env.DATABASE_URL))return null;
  const deviceId=env.SETTLEMENT_ACTUAL_DEVICE_ID;
  // Scope must be explicit. A preview can never arm the actual runner.
  const values=env.SETTLEMENT_ACTUAL_COMPANIES?.split(',')??[];
  if(!deviceId||!values.length||values.some(v=>v!=='2000'))return null;
  const eligibleDeviceIds=settlementDeviceIds(deviceId,env.SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS);
  if(!eligibleDeviceIds)return null;
  return {
    deviceId,eligibleDeviceIds,companies:[...new Set(values)] as ActualCompany[],
    dailyEnabled:env.SETTLEMENT_SCHEDULE_DISPATCH_ENABLED==='1',
  };
}
function checkPeriod(cfg:ActualConfig, scope:ActualScope) {
  if(!cfg.companies.includes(scope.company)||!Number.isInteger(scope.year)||scope.year<2000||scope.year>2099||
    !Number.isInteger(scope.period)||scope.period<1||scope.period>16)throw new AgentError('Cakupan posting belum diizinkan.',400);
}
async function expire(cfg:ActualConfig){
  await prisma.$executeRaw`UPDATE public."SettlementActualJob" SET status='UNVERIFIED',"leaseHash"=NULL,"leaseUntil"=NULL,"updatedAt"=now()
    WHERE "deviceId"=${cfg.deviceId} AND status IN ('RUNNING','POSTING') AND "leaseUntil"<=now()`;
  await prisma.$executeRaw`UPDATE public."SettlementActualJob" SET status='EXPIRED',"updatedAt"=now()
    WHERE "deviceId"=${cfg.deviceId} AND status='QUEUED' AND "workDate"<(now() AT TIME ZONE 'Asia/Jakarta')::date`;

}
// Keep the operator request on the original completed job. It never enqueues a posting.
export async function requestFiRecheck(cfg:ActualOperatorConfig,id:string){
  if(!validId(id))throw new AgentError('Job Settlement tidak valid.',400);
  const [row]=await prisma.$queryRaw<{id:string}[]>`
    UPDATE public."SettlementActualJob" j
    SET result=j.result||jsonb_build_object('fiRetryPending',true,
      'fiRetryAttempts',COALESCE(j.result->'fiRetryAttempts','0'::jsonb))
    WHERE j.id=${id}::uuid AND j.status='DONE' AND j."manifestHash" IS NOT NULL
      AND j."preparedOrderCount">0 AND j.period BETWEEN 1 AND 12
      AND j."postingGrantedAt">now()-interval '48 hours'
      AND j.company IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.companies)}::jsonb))
      AND j."deviceId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.eligibleDeviceIds)}::jsonb))
      AND EXISTS (SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=j."deviceId" AND d."revokedAt" IS NULL)
      AND j.result->>'status' IN ('ACTUAL_COMPLETED','ACTUAL_EXCEPTION')
      AND COALESCE(j.result->>'fiRetryAttempts','0') IN ('0','1','2')
      AND (COALESCE(jsonb_array_length(j.result->'fiEvidence'->'rows'),0)<j."preparedOrderCount"
        OR jsonb_path_exists(j.result->'fiEvidence','$.rows[*] ? (@.status == "UNVERIFIED")'))
    RETURNING j.id`;
  if(!row)throw new AgentError('Verifikasi FI tidak tersedia: cakupan job tidak lengkap, job kedaluwarsa, atau pemeriksaan sudah selesai.',409);
  return {status:'QUEUED' as const};
}
export async function readActual(cfg:ActualOperatorConfig) {
  await Promise.all(cfg.eligibleDeviceIds.map(deviceId=>expire({...cfg,deviceId})));
  return prisma.$queryRaw`SELECT id,"deviceId",company,year,period,source,status,result - 'fiReceiptHash' - 'fiRetryAttempts' - 'fiRetryPending' AS result,"createdAt","updatedAt",
      COALESCE(status='DONE' AND "manifestHash" IS NOT NULL AND "preparedOrderCount">0
        AND period BETWEEN 1 AND 12 AND "postingGrantedAt">now()-interval '48 hours'
        AND COALESCE(result->>'fiRetryAttempts','0') IN ('0','1','2'),false) AS "fiRecheckAvailable"
    FROM public."SettlementActualJob"
    WHERE "deviceId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.eligibleDeviceIds)}::jsonb))
    ORDER BY "createdAt" DESC LIMIT 30`;
}
export async function enqueueActual(cfg:ActualConfig, actor:number, scope:ActualScope){
  checkPeriod(cfg,scope);await expire(cfg);
  const id=randomUUID();
  return prisma.$transaction(async tx=>{
    const [target]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
      WHERE id=${cfg.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
    if(!target)throw new AgentError('Perangkat Settlement tidak aktif.',409);
    const [row]=await tx.$queryRaw<{id:string;status:string}[]>`INSERT INTO public."SettlementActualJob"
      (id,"deviceId","requestedBy",company,year,period,"workDate")
      VALUES (${id}::uuid,${cfg.deviceId},${actor},${scope.company},${scope.year},${scope.period},(now() AT TIME ZONE 'Asia/Jakarta')::date)
      ON CONFLICT DO NOTHING RETURNING id,status`;
    if(!row) throw new AgentError('Sudah ada permintaan posting untuk company dan periode ini hari ini. Periksa hasilnya, jangan kirim ulang.',409);
    return row;
  });
}
export async function heartbeatActual(cfg:ActualConfig) {
  await expire(cfg);
  const [row]=await prisma.$queryRaw<{pending:boolean}[]>`SELECT EXISTS(
    SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status='QUEUED'
      AND (source='MANUAL' OR (${cfg.dailyEnabled===true} AND EXISTS(
        SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused)))
  ) OR (${cfg.dailyEnabled===true} AND EXISTS(
    SELECT 1 FROM public."SettlementDailyIntent" AS d CROSS JOIN public."SettlementScheduleControl" AS c
      WHERE NOT c.paused AND d.status='QUEUED' AND d."workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
  )) AS pending`;
  return {hasQueued:row?.pending===true};
}
export async function claimActual(cfg:ActualConfig){
  await expire(cfg);
  const lease=secret(), allowed=JSON.stringify(cfg.companies);
  try {
    return await prisma.$transaction(async tx=>{
      // All HPP and Settlement claims serialize on the paired device row.
      const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
        WHERE id=${cfg.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
      if(!device||await hasActiveSapLogin(tx,cfg.deviceId))return null;
      // Multiple authorized destinations do not authorize simultaneous Settlement runs.
      // Acquire this lock AFTER the per-device lock, before checking/claiming any Actual job.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(2094253100, 1)`;
      const [other]=await tx.$queryRaw<{active:boolean}[]>`SELECT EXISTS(
        SELECT 1 FROM public."SettlementActualJob"
        WHERE "deviceId"<>${cfg.deviceId} AND status IN ('RUNNING','POSTING','UNVERIFIED')
      ) AS active`;
      if(other?.active)return null;
      const state=await actualDesktopState(tx,cfg);
      if(state.active||!state.oldest)return null;
      // The same transaction already owns the paired device lock. A direct
      // Settlement claim cannot take SAP away from an active TB job.
      if(productionTbArchiveConfig(process.env)?.deviceId===cfg.deviceId && (await tbState(tx,cfg.deviceId)).active)return null;
      const [hpp]=await tx.$queryRaw<{active:boolean;oldest:Date|null}[]>`SELECT
        EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=${cfg.deviceId} AND status='RUNNING' AND "leaseUntil">now()) AS active,
        (SELECT min("createdAt") FROM public.hpp_sync_jobs WHERE "deviceId"=${cfg.deviceId} AND status='QUEUED') AS oldest`;
      if(hpp?.active||(hpp?.oldest && new Date(hpp.oldest).valueOf()<=new Date(state.oldest).valueOf()))return null;
      let daily=false;
      if(cfg.dailyEnabled===true) {
        const [plan]=await tx.$queryRaw<{paused:boolean}[]>`SELECT paused FROM public."SettlementScheduleControl" WHERE id=true FOR UPDATE`;
        daily=plan?.paused===false;
        if(daily){
          const [due]=await tx.$queryRaw<{workDate:Date;fiscalYear:number;fiscalPeriod:number;createdBy:number;createdAt:Date}[]>`SELECT "workDate","fiscalYear","fiscalPeriod","createdBy","createdAt"
            FROM public."SettlementDailyIntent" WHERE "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date AND status='QUEUED' FOR UPDATE`;
          if(due){
            for(const company of cfg.companies) {
              await tx.$executeRaw`INSERT INTO public."SettlementActualJob" (id,"deviceId","requestedBy",company,year,period,"workDate",source,"createdAt")
                VALUES (${randomUUID()}::uuid,${cfg.deviceId},${due.createdBy},${company},${due.fiscalYear},${due.fiscalPeriod},${due.workDate}::date,'SCHEDULE',${due.createdAt})
                ON CONFLICT DO NOTHING`;
            }
            await tx.$executeRaw`UPDATE public."SettlementDailyIntent" SET status='DONE' WHERE "workDate"=${due.workDate}::date AND status='QUEUED'`;
          }
        }
      }
    const [row]=await tx.$queryRaw<Row[]>`UPDATE public."SettlementActualJob" SET status='RUNNING',
      "leaseHash"=${sha(lease)},"leaseUntil"=now()+interval '30 minutes',"updatedAt"=now()
      WHERE id=(SELECT id FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status='QUEUED'
        AND "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date AND company IN (SELECT jsonb_array_elements_text(${allowed}::jsonb))
        AND (source='MANUAL' OR ${daily})
        AND NOT EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status IN ('RUNNING','POSTING','UNVERIFIED'))
        ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id,company,year,period`;
    return row ? {id:row.id,lease,parameters:{mode:'ACTUAL_RUN',company:row.company,year:row.year,period:row.period}} : null;
    });
  } catch(e) {
    if(e && typeof e==='object' && 'code' in e && (['P2002','23505'].includes(String(e.code)) ||
      ('meta' in e && (e.meta as {code?:string}|null)?.code==='23505')))return null;
    throw e;
  }
}
export async function permitPosting(cfg:ActualConfig,id:string,lease:string,manifest:string,count:number){
  if(!validId(id)||!validHash(lease)||!validHash(manifest)||!Number.isInteger(count)||count<1||count>2147483647)
    throw new AgentError('Manifest posting tidak valid.',400);
  const allowed=JSON.stringify(cfg.companies);
  const [row]=await prisma.$queryRaw<{id:string}[]>`UPDATE public."SettlementActualJob"
    SET status='POSTING',"manifestHash"=${manifest},"preparedOrderCount"=${count},"postingGrantedAt"=now(),"updatedAt"=now()
    WHERE id=${id}::uuid AND "deviceId"=${cfg.deviceId} AND status='RUNNING' AND "postingGrantedAt" IS NULL
      AND "leaseHash"=${sha(lease)} AND "leaseUntil">now() AND "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
      AND company IN (SELECT jsonb_array_elements_text(${allowed}::jsonb))
    RETURNING id`;
  if(!row) throw new AgentError('Izin eksekusi tidak aktif atau sudah diberikan. Jangan mengulang posting.',409);
  return {id:row.id,authorized:true};
}
function verifiedCombinedFi(row:Row & {manifestHash?:string|null},packet:unknown,exceptionOrders:readonly string[]) {
  if(!packet||typeof packet!=='object'||Array.isArray(packet)||!row.preparedOrderCount||!row.manifestHash)return undefined;
  const {manifest,orderIds,fiEvidence}=packet as Record<string,unknown>;
  if(manifest!==row.manifestHash||!Array.isArray(orderIds)||orderIds.length!==row.preparedOrderCount||
    !orderIds.every(v=>typeof v==='string'&&/^\d{1,12}$/.test(v)&&/[1-9]/.test(v)))return undefined;
  const numericOrders=orderIds.map(Number).sort((a,b)=>a-b);
  const orderSet=new Set(numericOrders);
  const digest=sha(JSON.stringify({orders:numericOrders,scope:{company:row.company,mode:'ACTUAL_RUN',period:row.period,year:row.year}}));
  if(orderSet.size!==row.preparedOrderCount||digest!==manifest||exceptionOrders.some(order=>!orderSet.has(Number(order))))return undefined;
  const evidence=normalizeFiEvidence(row,fiEvidence,row.preparedOrderCount);
  if(!evidence||evidence.rows.length!==row.preparedOrderCount||
     evidence.rows.some(r=>r.status==='UNVERIFIED'||!orderSet.has(Number(r.order))))return undefined;
  return evidence;
}

export async function finishActual(cfg:ActualConfig,id:string,lease:string,result:unknown,requestFiEvidence=false,combinedReport?:unknown){
  if(!validId(id)||!validHash(lease))throw new AgentError('Job atau lease tidak valid.',400);
  return prisma.$transaction(async tx=>{
    const [row]=await tx.$queryRaw<(Row & {manifestHash:string|null})[]>`SELECT id,company,year,period,status,"preparedOrderCount","postingGrantedAt","manifestHash"
      FROM public."SettlementActualJob" WHERE id=${id}::uuid AND "deviceId"=${cfg.deviceId}
        AND status IN ('RUNNING','POSTING') AND "leaseHash"=${sha(lease)} AND "leaseUntil">now() FOR UPDATE`;
    if(!row)throw new AgentError('Lease tidak aktif. Periksa SAP sebelum tindakan lain.',409);
    let out;
    try {out=actualSummary(row,result,row.status==='POSTING'?row.preparedOrderCount:null);}
    catch {throw new AgentError('Hasil tidak sesuai job atau izin posting.',400);}
    const status=out.status==='ACTUAL_UNVERIFIED'?'UNVERIFIED':'DONE';
    const reportable=row.status==='POSTING'&&(out.status==='ACTUAL_COMPLETED'||out.status==='ACTUAL_EXCEPTION');
    const combined=reportable?verifiedCombinedFi(row,combinedReport,out.exceptionOrders):undefined;
    const receipt=!combined&&requestFiEvidence&&reportable?secret():undefined;
    const persisted={...out};
    // Never trust result.fiEvidence. A complete report must match the stored posting manifest.
    delete persisted.fiEvidence;
    if(combined)persisted.fiEvidence=combined;
    const stored=receipt?{...persisted,fiReceiptHash:sha(receipt),fiRetryAttempts:0,fiRetryPending:true}:persisted;
    await tx.$executeRaw`UPDATE public."SettlementActualJob" SET status=${status},result=${JSON.stringify(stored)}::jsonb,
      "leaseHash"=NULL,"leaseUntil"=NULL,"updatedAt"=now() WHERE id=${id}::uuid`;
    return receipt?{status,fiReceipt:receipt}:{status};
  });
}

// No posting lease or permission is returned. Only existing DONE jobs can be rechecked.
export async function claimFiRecheck(cfg:ActualConfig){
  const receipt=secret();
  const [row]=await prisma.$queryRaw<(ActualScope & {id:string;manifest:string;orderCount:number})[]>`
    WITH ready AS (
      SELECT id FROM public."SettlementActualJob"
      WHERE "deviceId"=${cfg.deviceId} AND status='DONE' AND "postingGrantedAt">now()-interval '48 hours'
      AND EXISTS (SELECT 1 FROM public.desktop_agent_devices WHERE id=${cfg.deviceId} AND "revokedAt" IS NULL)
      AND "manifestHash" IS NOT NULL AND period BETWEEN 1 AND 12
      AND company IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.companies)}::jsonb))
      AND result->>'status' IN ('ACTUAL_COMPLETED','ACTUAL_EXCEPTION')
      AND result->'fiRetryPending'='true'::jsonb AND result->>'fiRetryAttempts' IN ('0','1','2')
      AND "updatedAt"<=now()-interval '10 minutes'
      AND NOT EXISTS (SELECT 1 FROM public."SettlementActualJob" WHERE status IN ('RUNNING','POSTING','UNVERIFIED'))
      ORDER BY "updatedAt",id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE public."SettlementActualJob" j
    SET result=j.result||jsonb_build_object('fiReceiptHash',${sha(receipt)}::text,
      'fiRetryAttempts',(j.result->>'fiRetryAttempts')::int+1), "updatedAt"=now()
    FROM ready WHERE j.id=ready.id
    RETURNING j.id,j.company,j.year,j.period,j."manifestHash" AS manifest,j."preparedOrderCount" AS "orderCount"`;
  return row?{...row,fiReceipt:receipt}:null;
}

export async function recordActualFiEvidence(cfg:ActualConfig,id:string,receipt:string,manifest:string,orderIds:unknown,evidence:unknown){
  if(!validId(id)||!validHash(receipt)||!validHash(manifest))throw new AgentError('Bukti dokumen FI tidak valid.',400);
  return prisma.$transaction(async tx=>{
    const [row]=await tx.$queryRaw<(Row & {previous:unknown})[]>`SELECT id,company,year,period,status,"preparedOrderCount","postingGrantedAt",result->'fiEvidence' AS previous
      FROM public."SettlementActualJob" WHERE id=${id}::uuid AND "deviceId"=${cfg.deviceId}
      AND status='DONE' AND "manifestHash"=${manifest} AND "postingGrantedAt" IS NOT NULL
      AND result->>'status' IN ('ACTUAL_COMPLETED','ACTUAL_EXCEPTION')
      AND result->>'fiReceiptHash'=${sha(receipt)}
      AND "updatedAt">now()-interval '10 minutes' FOR UPDATE`;
    if(!row||!cfg.companies.includes(row.company)||!row.preparedOrderCount)
      throw new AgentError('Akses laporan FI sudah berakhir atau tidak sesuai job.',409);
    if(!Array.isArray(orderIds)||orderIds.length!==row.preparedOrderCount||
       !orderIds.every(v=>typeof v==='string'&&/^\d{1,12}$/.test(v)&&/[1-9]/.test(v)))
      throw new AgentError('Daftar order tidak sesuai manifest Settlement.',400);
    const numericOrders=orderIds.map(Number).sort((a,b)=>a-b);
    const orderSet=new Set(numericOrders);
    // Match the desktop adapter's canonical sorted JSON before retaining order rows.
    const digest=sha(JSON.stringify({orders:numericOrders,scope:{company:row.company,mode:'ACTUAL_RUN',period:row.period,year:row.year}}));
    if(orderSet.size!==row.preparedOrderCount||digest!==manifest)
      throw new AgentError('Daftar order tidak sesuai manifest Settlement.',400);
    const fiEvidence=normalizeFiEvidence(row,evidence,row.preparedOrderCount);
    if(!fiEvidence||!fiEvidence.rows.every(r=>orderSet.has(Number(r.order))))
      throw new AgentError('Data dokumen FI tidak sesuai cakupan job.',400);
    const previous=row.previous==null?undefined:normalizeFiEvidence(row,row.previous,row.preparedOrderCount);
    if(row.previous!=null&&(!previous||!previous.rows.every(r=>orderSet.has(Number(r.order)))))
      throw new AgentError('Riwayat dokumen FI tidak sesuai cakupan job.',409);
    const byOrder=new Map(fiEvidence.rows.map(item=>[item.order,item]));
    const completeOrderList:NonNullable<typeof fiEvidence>={rows:numericOrders.map(value=>{
      const order=String(value).padStart(12,'0');
      return byOrder.get(order)??{order,status:'UNVERIFIED',documents:[]};
    })};
    const merged=mergeFiEvidence(previous,completeOrderList,row.preparedOrderCount);
    await tx.$executeRaw`UPDATE public."SettlementActualJob" SET
      result=(result - 'fiReceiptHash') || ${JSON.stringify({fiEvidence:merged.evidence,fiRetryPending:merged.pending})}::jsonb,
      "updatedAt"=now() WHERE id=${id}::uuid`;
    return {status:'RECORDED',orders:fiEvidence.rows.length};
  });
}
