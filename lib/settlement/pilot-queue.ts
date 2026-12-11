import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { AgentError, secret, sha } from '@/lib/hpp/agent-server';
import { settlementTestSummary } from './agent-result';
import type { SettlementTestRequest } from './agent-result';

export type Job = { id: string; company: SettlementTestRequest['company']; year: number; period: number;
  status: 'QUEUED' | 'RUNNING' | 'DONE' | 'UNVERIFIED'; result: unknown; createdAt: Date; updatedAt: Date };
type Scope = { deviceId: string; company: SettlementTestRequest['company'] };

export async function expire(scope: Scope) {
  // An expired lease never redispatches itself, even for a test that may have saved PM SI.
  await prisma.$executeRaw`UPDATE "SettlementPilotJob"
    SET "status"='UNVERIFIED', "leaseHash"=NULL, "leaseUntil"=NULL, "updatedAt"=now()
    WHERE "deviceId"=${scope.deviceId} AND "status"='RUNNING' AND "leaseUntil"<=now()`;
}

export async function readJobs(scope: Scope) {
  await expire(scope);
  return prisma.$queryRaw<Job[]>`SELECT "id","company","year","period","status","result","createdAt","updatedAt"
    FROM "SettlementPilotJob" WHERE "deviceId"=${scope.deviceId} ORDER BY "createdAt" DESC LIMIT 30`;
}

export async function enqueue(scope: Scope, by: number, year: number, period: number) {
  if (!Number.isInteger(year) || year < 2000 || year > 2099 || !Number.isInteger(period) || period < 1 || period > 16) {
    throw new AgentError('Tahun atau periode fiskal tidak valid',400);
  }
  await expire(scope);
  const id = randomUUID();
  const rows = await prisma.$queryRaw<{ id: string }[]>`INSERT INTO "SettlementPilotJob"
    ("id","deviceId","requestedBy","company","year","period")
    VALUES (${id}::uuid,${scope.deviceId},${by},${scope.company},${year},${period})
    ON CONFLICT DO NOTHING RETURNING "id"`;
  if (!rows[0]) throw new AgentError('Masih ada job aktif atau hasil belum terverifikasi; periksa antrean dahulu',409);
  return rows[0];
}

export async function claim(scope: Scope) {
  await expire(scope);
  const lease = secret();
  const rows = await prisma.$queryRaw<Job[]>`UPDATE "SettlementPilotJob"
     SET "status"='RUNNING', "leaseHash"=${sha(lease)}, "leaseUntil"=now()+interval '30 minutes', "updatedAt"=now()
     WHERE "id"=(SELECT "id" FROM "SettlementPilotJob" WHERE "deviceId"=${scope.deviceId}
        AND "company"=${scope.company} AND "status"='QUEUED'
        ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED)
     AND "status"='QUEUED' RETURNING "id","company","year","period","status","result","createdAt","updatedAt"`;
  const row = rows[0];
  return row ? { id: row.id, lease, parameters: { mode: 'TEST_RUN', company: row.company, year: row.year, period: row.period } } : null;
}

export async function hasPending(scope: Scope) {
  const rows = await prisma.$queryRaw<{ found: boolean }[]>`SELECT EXISTS(
     SELECT 1 FROM "SettlementPilotJob" WHERE "deviceId"=${scope.deviceId}
     AND "company"=${scope.company} AND "status"='QUEUED') AS "found"`;
  return rows[0]?.found === true;
}

export async function finish(scope: Scope, id: string, lease: string, result: unknown) {
  if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f]{64}$/.test(lease)) throw new AgentError('Job atau lease tidak valid',400);
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<Job[]>`SELECT "id","company","year","period","status","result","createdAt","updatedAt"
      FROM "SettlementPilotJob" WHERE "id"=${id}::uuid AND "deviceId"=${scope.deviceId} AND "company"=${scope.company}
      AND "status"='RUNNING' AND "leaseHash"=${sha(lease)} AND "leaseUntil">now() FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new AgentError('Lease tidak aktif',409);
    let out;
    try {
      out = settlementTestSummary({ mode: 'TEST_RUN', company: row.company, year: row.year, period: row.period }, result);
    } catch {
      throw new AgentError('Hasil tidak sesuai cakupan job',400);
    }
    const status = out.status === 'TEST_UNVERIFIED' ? 'UNVERIFIED' : 'DONE';
    await tx.$executeRaw`UPDATE "SettlementPilotJob" SET "status"=${status}, "result"=${JSON.stringify(out)}::jsonb,
      "leaseHash"=NULL, "leaseUntil"=NULL, "updatedAt"=now() WHERE "id"=${id}::uuid`;
    return { status };
  });
}
