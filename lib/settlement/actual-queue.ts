import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { AgentError, secret, sha } from '@/lib/hpp/agent-server';
import { actualSummary } from './actual-result';
import { productionTbArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import {hasActiveSapLogin} from '@/lib/desktop-agent/sap-login-server';
import { tbState } from '@/lib/cost-structure/agent/tb-queue';
import type { ActualCompany, ActualScope } from './actual-result';

export type ActualConfig = {deviceId:string; companies:ActualCompany[]; dailyEnabled?:boolean; scheduleCompanies?:ActualCompany[]; preferredDeviceId?:string};
type Row = ActualScope & {id:string; status:string; preparedOrderCount:number|null; postingGrantedAt:Date|null};
type Queryable = Pick<typeof prisma,'$queryRaw'>;

// permitPosting persists these fields atomically before the agent can Execute.
const noPostingEvidence=Prisma.sql`"postingGrantedAt" IS NULL AND "manifestHash" IS NULL
  AND "preparedOrderCount" IS NULL AND result IS NULL`;
const closedWithoutPosting=Prisma.sql`status='UNVERIFIED' AND "leaseHash" IS NULL
  AND "leaseUntil" IS NULL AND ${noPostingEvidence}`;
const uncertainPosting=Prisma.sql`status='UNVERIFIED' AND NOT (${closedWithoutPosting})`;

// Existing preferred PC gets first refusal; only unleased QUEUED jobs can fall back.
function readyDevice(id:Prisma.Sql) {
  return Prisma.sql`EXISTS (SELECT 1 FROM public.desktop_agent_devices d WHERE d.id=${id}
    AND d."revokedAt" IS NULL AND d."runtimeState"='READY' AND d."lastSeenAt">now()-interval '45 seconds')`;
}
function queuedFor(cfg:ActualConfig) {
  return Prisma.sql`(j."deviceId"=${cfg.deviceId} OR (j."leaseHash" IS NULL AND j."leaseUntil" IS NULL
    AND ${noPostingEvidence} AND (NOT ${readyDevice(Prisma.sql`j."deviceId"`)}
      OR j."updatedAt"<=now()-interval '45 seconds')))`;
}
function dailyFor(cfg:ActualConfig) {
  const preferred=cfg.preferredDeviceId??'';
  const compatible=(cfg.scheduleCompanies??cfg.companies.filter(company=>company==='2000'))
    .every(company=>cfg.companies.includes(company));
  return Prisma.sql`${cfg.dailyEnabled===true && compatible}
    AND (${preferred}='' OR ${preferred}=${cfg.deviceId}
      OR NOT ${readyDevice(Prisma.sql`${preferred}`)}
      OR EXISTS (SELECT 1 FROM public."SettlementDailyIntent" intent
        WHERE intent.status='QUEUED' AND intent."workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
          AND intent."createdAt"<=now()-interval '45 seconds'))`;
}

export async function actualDesktopState(tx:Queryable,cfg:ActualConfig) {
  const [row]=await tx.$queryRaw<{active:boolean;oldest:Date|null}[]>`WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date AS date),
  ready_schedule AS (SELECT ${dailyFor(cfg)}
    AND EXISTS (SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused)
    AND NOT EXISTS (SELECT 1 FROM public."SettlementActualJob" WHERE ${uncertainPosting}) AS yes)
  SELECT EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status IN ('RUNNING','POSTING') AND "leaseUntil">now()) AS active,
    CASE WHEN EXISTS(SELECT 1 FROM public."SettlementActualJob"
      WHERE status IN ('RUNNING','POSTING')
        AND ("deviceId"<>${cfg.deviceId} OR "leaseUntil"<=now())) THEN NULL
    ELSE (SELECT min(candidate.created) FROM (
      SELECT j."createdAt" AS created FROM public."SettlementActualJob" j, today t, ready_schedule r
        WHERE ${queuedFor(cfg)} AND j.status='QUEUED' AND j."workDate"=t.date AND (j.source='MANUAL' OR r.yes)
          AND j.company IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.companies)}::jsonb))
      UNION ALL
      SELECT d."createdAt" FROM public."SettlementDailyIntent" d, today t, ready_schedule r
        WHERE d.status='QUEUED' AND d."workDate"=t.date AND r.yes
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
export function actualConfig(env=process.env):ActualConfig|null {
  if (env.VERCEL!=='1'||env.VERCEL_ENV!=='production'||env.SETTLEMENT_ACTUAL_ENABLED!=='1'||!productionDatabaseMatches(env.DATABASE_URL))return null;
  const legacy=env.SETTLEMENT_ACTUAL_DEVICE_ID;
  const deviceId=legacy&&validId(legacy)?legacy:'';
  // Scope must be explicit. A preview can never arm the actual runner.
  const values=env.SETTLEMENT_ACTUAL_COMPANIES?.split(',')??[];
  if(!values.length||values.some(v=>v!=='2000'&&v!=='7000'))return null;
  // Adding a manual company must not silently expand the autonomous schedule.
  const requestedSchedule=(env.SETTLEMENT_SCHEDULE_COMPANIES??'2000').split(',');
  const scheduleCompanies=[...new Set(requestedSchedule)]
    .filter((v):v is ActualCompany=>(v==='2000'||v==='7000')&&values.includes(v));
  const scheduleConfigValid=env.SETTLEMENT_SCHEDULE_COMPANIES===undefined||
    requestedSchedule.every(v=>values.includes(v));
  return {
    deviceId,preferredDeviceId:deviceId,companies:[...new Set(values)] as ActualCompany[],
    dailyEnabled:env.SETTLEMENT_SCHEDULE_DISPATCH_ENABLED==='1'&&scheduleConfigValid&&scheduleCompanies.length>0,
    scheduleCompanies,
  };
}
function checkPeriod(cfg:ActualConfig, scope:ActualScope) {
  if(!cfg.companies.includes(scope.company)||!Number.isInteger(scope.year)||scope.year<2000||scope.year>2099||
    !Number.isInteger(scope.period)||scope.period<1||scope.period>16)throw new AgentError('Cakupan posting belum diizinkan.',400);
}
async function expire(deviceId:string|null){
  await prisma.$executeRaw`UPDATE public."SettlementActualJob" SET
    status=CASE WHEN (status='RUNNING' AND ${noPostingEvidence}) OR (${closedWithoutPosting})
      THEN 'EXPIRED' ELSE 'UNVERIFIED' END,
    "leaseHash"=NULL,"leaseUntil"=NULL,"updatedAt"=now()
    WHERE (${deviceId}::text IS NULL OR "deviceId"=${deviceId}) AND
      ((status IN ('RUNNING','POSTING') AND "leaseUntil"<=now()) OR (${closedWithoutPosting}))`;
  await prisma.$executeRaw`UPDATE public."SettlementActualJob" SET status='EXPIRED',"updatedAt"=now()
    WHERE (${deviceId}::text IS NULL OR "deviceId"=${deviceId}) AND status='QUEUED' AND "workDate"<(now() AT TIME ZONE 'Asia/Jakarta')::date`;

}
export async function readActual(eligibleDeviceIds:readonly string[], hiddenBefore:string|null=null) {
  if(!eligibleDeviceIds.length)return [];
  await Promise.all(eligibleDeviceIds.map(deviceId=>expire(deviceId)));
  const terminal=Prisma.sql`status IN ('DONE','EXPIRED') AND COALESCE(result->>'status','') NOT IN ('ACTUAL_UNVERIFIED','UNVERIFIED')`;
  const cutoff=hiddenBefore ? Prisma.sql`AND NOT (${terminal} AND "updatedAt" <= ${hiddenBefore}::timestamptz)` : Prisma.empty;
  return prisma.$queryRaw<{historyClearable:boolean}[]>`SELECT id,"deviceId",company,year,period,source,status,"preparedOrderCount",(${terminal}) AS "historyClearable",result - ARRAY['fiReceiptHash','fiRetryAttempts','fiRetryPending','fiEvidence','exceptionOrders']::text[] AS result,"createdAt","updatedAt"
    FROM public."SettlementActualJob"
    WHERE "deviceId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(eligibleDeviceIds)}::jsonb))
    ${cutoff}
    ORDER BY CASE WHEN status IN ('QUEUED','RUNNING','POSTING','UNVERIFIED') THEN 0 ELSE 1 END, "createdAt" DESC LIMIT 30`;
}
export async function enqueueActual(cfg:ActualConfig, actor:number, scope:ActualScope){
  checkPeriod(cfg,scope);await expire(cfg.deviceId);
  const id=randomUUID();
  return prisma.$transaction(async tx=>{
    const [target]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
      WHERE id=${cfg.deviceId} AND "revokedAt" IS NULL FOR UPDATE`;
    if(!target)throw new AgentError('Perangkat Settlement tidak aktif.',409);
    // Use the same lock order as claimActual; the partial index also guards direct races.
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(2094253100, 1)`;
    // Close legacy no-permit jobs even if the operator selects a different device.
    await tx.$executeRaw`UPDATE public."SettlementActualJob" SET status='EXPIRED',"updatedAt"=now()
      WHERE company=${scope.company} AND year=${scope.year} AND period=${scope.period} AND ${closedWithoutPosting}`;
    const [row]=await tx.$queryRaw<{id:string;status:string}[]>`INSERT INTO public."SettlementActualJob"
      (id,"deviceId","requestedBy",company,year,period,"workDate")
      VALUES (${id}::uuid,${cfg.deviceId},${actor},${scope.company},${scope.year},${scope.period},(now() AT TIME ZONE 'Asia/Jakarta')::date)
      ON CONFLICT DO NOTHING RETURNING id,status`;
    if(!row) throw new AgentError('Settlement untuk company dan periode ini sudah dalam antrean atau sedang diproses.',409);
    return row;
  });
}
export async function heartbeatActual(cfg:ActualConfig) {
  await expire(cfg.deviceId);
  const [row]=await prisma.$queryRaw<{pending:boolean}[]>`WITH schedule AS (SELECT
    ${dailyFor(cfg)} AND NOT EXISTS (SELECT 1 FROM public."SettlementActualJob" WHERE ${uncertainPosting}) AS enabled)
  SELECT EXISTS(
    SELECT 1 FROM public."SettlementActualJob" j WHERE ${queuedFor(cfg)} AND status='QUEUED'
      AND "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date AND company IN (SELECT jsonb_array_elements_text(${JSON.stringify(cfg.companies)}::jsonb))
      AND (source='MANUAL' OR ((SELECT enabled FROM schedule) AND EXISTS(
        SELECT 1 FROM public."SettlementScheduleControl" WHERE id=true AND NOT paused)))
  ) OR ((SELECT enabled FROM schedule) AND EXISTS(
    SELECT 1 FROM public."SettlementDailyIntent" AS d CROSS JOIN public."SettlementScheduleControl" AS c
      WHERE NOT c.paused AND d.status='QUEUED' AND d."workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date
  )) AS pending`;
  return {hasQueued:row?.pending===true};
}
export async function claimActual(cfg:ActualConfig){
  await expire(null);
  const lease=secret(), allowed=JSON.stringify(cfg.companies);
  try {
    return await prisma.$transaction(async tx=>{
      // All HPP and Settlement claims serialize on the paired device row.
      const [device]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public.desktop_agent_devices
        WHERE id=${cfg.deviceId} AND "revokedAt" IS NULL AND "runtimeState"='READY'
        AND "lastSeenAt">now()-interval '45 seconds' FOR UPDATE`;
      if(!device||await hasActiveSapLogin(tx,cfg.deviceId))return null;
      // Multiple authorized destinations do not authorize simultaneous Settlement runs.
      // Acquire this lock AFTER the per-device lock, before checking/claiming any Actual job.
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(2094253100, 1)`;
      const [other]=await tx.$queryRaw<{active:boolean}[]>`SELECT EXISTS(
        SELECT 1 FROM public."SettlementActualJob"
        WHERE "deviceId"<>${cfg.deviceId} AND status IN ('RUNNING','POSTING')
      ) AS active`;
      if(other?.active)return null;
      const state=await actualDesktopState(tx,cfg);
      if(state.active||!state.oldest)return null;
      // The same transaction already owns the paired device lock. A direct
      // Settlement claim cannot take SAP away from an active TB job.
      if(productionTbArchiveConfig(process.env) && (await tbState(tx,cfg.deviceId)).active)return null;
      const [hpp]=await tx.$queryRaw<{active:boolean;oldest:Date|null}[]>`SELECT
        EXISTS(SELECT 1 FROM public.hpp_sync_jobs WHERE "deviceId"=${cfg.deviceId} AND status='RUNNING' AND "leaseUntil">now()) AS active,
        (SELECT min("createdAt") FROM public.hpp_sync_jobs WHERE "deviceId"=${cfg.deviceId} AND status='QUEUED') AS oldest`;
      if(hpp?.active||(hpp?.oldest && new Date(hpp.oldest).valueOf()<=new Date(state.oldest).valueOf()))return null;
      let daily=false;
      const scheduled=cfg.scheduleCompanies??cfg.companies.filter(company=>company==='2000');
      if(cfg.dailyEnabled===true&&scheduled.length) {
        // Only an explicit new manual Run may proceed after an uncertain posting result.
        const [plan]=await tx.$queryRaw<{paused:boolean;postingNeedsReview:boolean}[]>`SELECT paused OR NOT (${dailyFor(cfg)}) AS paused,
          EXISTS (SELECT 1 FROM public."SettlementActualJob" WHERE ${uncertainPosting}) AS "postingNeedsReview"
          FROM public."SettlementScheduleControl" WHERE id=true FOR UPDATE`;
        daily=plan?.paused===false&&!plan.postingNeedsReview;
        if(daily){
          const [due]=await tx.$queryRaw<{workDate:Date;fiscalYear:number;fiscalPeriod:number;createdBy:number;createdAt:Date}[]>`SELECT "workDate","fiscalYear","fiscalPeriod","createdBy","createdAt"
            FROM public."SettlementDailyIntent" WHERE "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date AND status='QUEUED' FOR UPDATE`;
          if(due){
            let deferred=false;
            for(const company of scheduled) {
              const [created]=await tx.$queryRaw<{id:string}[]>`INSERT INTO public."SettlementActualJob" (id,"deviceId","requestedBy",company,year,period,"workDate",source,"createdAt")
                VALUES (${randomUUID()}::uuid,${cfg.deviceId},${due.createdBy},${company},${due.fiscalYear},${due.fiscalPeriod},${due.workDate}::date,'SCHEDULE',${due.createdAt})
                ON CONFLICT DO NOTHING RETURNING id`;
              if(!created) {
                // An open manual job can block this scope. Keep the daily intent until
                // today ends or the schedule has a durable job row for every company.
                const [existing]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM public."SettlementActualJob"
                  WHERE "company"=${company} AND "year"=${due.fiscalYear} AND "period"=${due.fiscalPeriod}
                    AND "workDate"=${due.workDate}::date AND "source"='SCHEDULE' LIMIT 1`;
                if(!existing)deferred=true;
              }
            }
            if(!deferred)await tx.$executeRaw`UPDATE public."SettlementDailyIntent"
              SET status='DONE' WHERE "workDate"=${due.workDate}::date AND status='QUEUED'`;
          }
        }
      }
    const [row]=await tx.$queryRaw<Row[]>`UPDATE public."SettlementActualJob" SET status='RUNNING', "deviceId"=${cfg.deviceId},
      "leaseHash"=${sha(lease)},"leaseUntil"=now()+interval '75 minutes',"updatedAt"=now()
      WHERE id=(SELECT id FROM public."SettlementActualJob" j WHERE ${queuedFor(cfg)} AND status='QUEUED'
        AND "workDate"=(now() AT TIME ZONE 'Asia/Jakarta')::date AND company IN (SELECT jsonb_array_elements_text(${allowed}::jsonb))
        AND (source='MANUAL' OR ${daily})
        AND NOT EXISTS(SELECT 1 FROM public."SettlementActualJob" WHERE "deviceId"=${cfg.deviceId} AND status IN ('RUNNING','POSTING'))
        ORDER BY "createdAt",company,id LIMIT 1 FOR UPDATE SKIP LOCKED)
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
export async function finishActual(cfg:ActualConfig,id:string,lease:string,result:unknown){
  if(!validId(id)||!validHash(lease))throw new AgentError('Job atau lease tidak valid.',400);
  return prisma.$transaction(async tx=>{
    const [row]=await tx.$queryRaw<Row[]>`SELECT id,company,year,period,status,"preparedOrderCount","postingGrantedAt"
      FROM public."SettlementActualJob" WHERE id=${id}::uuid AND "deviceId"=${cfg.deviceId}
        AND status IN ('RUNNING','POSTING') AND "leaseHash"=${sha(lease)} AND "leaseUntil">now() FOR UPDATE`;
    if(!row)throw new AgentError('Lease tidak aktif. Periksa SAP sebelum tindakan lain.',409);
    let out;
    try {out=actualSummary(row,result,row.status==='POSTING'?row.preparedOrderCount:null);}
    catch {throw new AgentError('Hasil tidak sesuai job atau izin posting.',400);}
    const status=out.status==='ACTUAL_UNVERIFIED'?'UNVERIFIED':'DONE';
    await tx.$executeRaw`UPDATE public."SettlementActualJob" SET status=${status},result=${JSON.stringify(out)}::jsonb,
      "leaseHash"=NULL,"leaseUntil"=NULL,"updatedAt"=now() WHERE id=${id}::uuid`;
    return {status};
  });
}
