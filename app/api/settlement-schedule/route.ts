import type { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AgentError, body, fail, reply, user } from '@/lib/hpp/agent-server';
import { scheduleAvailability, validateScheduleRequest } from '@/lib/settlement/schedule-control';
import { actualConfig } from '@/lib/settlement/actual-queue';
import type { SchedulePlan } from '@/lib/settlement/schedule-control';

export const runtime = 'nodejs';
// Settlement shares the finance operator policy: Admin System and Staff Accounting.

function environment() {
  const env = scheduleAvailability(process.env);
  if (!env) throw new AgentError('Panel jadwal belum aktif.',404);
  return env;
}

export async function GET(req: NextRequest) {
  try {
    const env = environment();
    await user(req);
    const [plan] = await prisma.$queryRaw<SchedulePlan[]>`SELECT "revision","paused","minuteOfDay","daysMask","excludedDates" FROM public."SettlementScheduleControl" WHERE "id"=true`;
    if (!plan) throw new AgentError('Konfigurasi jadwal belum disiapkan.',503);
    return reply({ plan, environment: env, dispatchReady: env==='production' && actualConfig()?.dailyEnabled===true });
  } catch (error) { return fail(error); }
}

export async function PUT(req: NextRequest) {
  try {
    const env = environment();
    const actor = await user(req, true);
    let plan: SchedulePlan;
    try { plan = validateScheduleRequest(await body(req)); }
    catch (error) {
      if (error instanceof AgentError) throw error;
      throw new AgentError('Periksa jam, hari kerja dan tanggal libur.',400);
    }
    // Preview can exercise pause/resume settings, but cannot launch a posting.
    // Production stays paused until the actual runner has a verified dispatch path.
    if (env === 'production' && !plan.paused && !actualConfig()?.dailyEnabled) throw new AgentError('Jadwal produksi belum dapat dijalankan.',409);
    const excluded = JSON.stringify(plan.excludedDates);
    const [updated] = await prisma.$queryRaw<SchedulePlan[]>`UPDATE public."SettlementScheduleControl"
      SET "paused"=${plan.paused}, "minuteOfDay"=${plan.minuteOfDay}, "daysMask"=${plan.daysMask},
          "excludedDates"=ARRAY(SELECT jsonb_array_elements_text(${excluded}::jsonb)),
          "revision"="revision"+1, "updatedBy"=${actor.id}, "updatedAt"=now()
      WHERE "id"=true AND "revision"=${plan.revision}
      RETURNING "revision","paused","minuteOfDay","daysMask","excludedDates"`;
    if (!updated) throw new AgentError('Jadwal berubah. Muat ulang sebelum menyimpan.',409);
    return reply({ plan: updated, environment: env, dispatchReady: env==='production' && actualConfig()?.dailyEnabled===true });
  } catch (error) { return fail(error); }
}
