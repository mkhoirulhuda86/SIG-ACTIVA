export type SchedulePlan = {
  revision: number;
  paused: boolean;
  minuteOfDay: number;
  daysMask: number;
  excludedDates: string[];
};

export const WORKDAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'] as const;
const WIB = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function validateScheduleRequest(value: Record<string, unknown>): SchedulePlan {
  if (Object.keys(value).sort().join(',') !== 'daysMask,excludedDates,minuteOfDay,paused,revision') {
    throw Error('Field jadwal tidak valid.');
  }
  const { revision, paused, minuteOfDay, daysMask, excludedDates } = value;
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision >= 2147483647 ||
      typeof paused !== 'boolean' || typeof minuteOfDay !== 'number' || !Number.isInteger(minuteOfDay) ||
      minuteOfDay < 0 || minuteOfDay > 1439 ||
      typeof daysMask !== 'number' || !Number.isInteger(daysMask) || daysMask < 1 || daysMask > 31 ||
      !Array.isArray(excludedDates) || excludedDates.length > 60 ||
      !excludedDates.every(d => typeof d === 'string' && isIsoDate(d))) throw Error('Jam, hari kerja atau tanggal libur tidak valid.');
  return { revision, paused, minuteOfDay, daysMask, excludedDates: [...new Set<string>(excludedDates)].sort() };
}

function isIsoDate(value: string) {
  if (!/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const dt = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(dt.valueOf()) && dt.toISOString().startsWith(value + 'T');
}

function working(plan: SchedulePlan, day: Date) {
  const weekday = day.getUTCDay();
  return weekday >= 1 && weekday <= 5 &&
    (plan.daysMask & (1 << (weekday - 1))) !== 0 &&
    !plan.excludedDates.includes(day.toISOString().slice(0, 10));
}

export function nextScheduleWib(plan: SchedulePlan, now: Date, lastRunDate?: string | null): string | null {
  if (plan.paused || !Number.isFinite(now.valueOf())) return null;
  const local = new Date(now.valueOf() + WIB);
  const base = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  // Weekly schedule, with at most 60 excluded days spread over weeks.
  for (let offset = 0; offset <= 7 * 61; offset++) {
    const day = new Date(base + offset * DAY_MS);
    if (!working(plan, day) || day.toISOString().slice(0, 10) === lastRunDate) continue;
    const run = day.valueOf() - WIB + plan.minuteOfDay * 60000;
    if (run >= now.valueOf()) return new Date(run).toISOString();
  }
  return null;
}

export function settlementDueWib(plan: SchedulePlan, now: Date, lastRunDate?: string | null) {
  if (plan.paused || !Number.isFinite(now.valueOf())) return null;
  const local = new Date(now.valueOf() + WIB);
  const day = local.toISOString().slice(0, 10);
  const elapsed = local.getUTCHours() * 60 + local.getUTCMinutes() - plan.minuteOfDay;
  // Never backfill on a different day, or late in the workday after a long interruption.
  if (!working(plan, local) || day === lastRunDate || elapsed < 0 || elapsed >= 60) return null;
  return { date: day, year: local.getUTCFullYear(), period: local.getUTCMonth() + 1 };
}

export function scheduleAvailability(env: NodeJS.ProcessEnv) {
  const prod = env.VERCEL === '1' && env.VERCEL_ENV === 'production';
  const preview = env.VERCEL === '1' && env.VERCEL_ENV === 'preview' &&
    env.VERCEL_GIT_COMMIT_REF === 'feat/settlement-monitoring-accrual';
  const local = env.VERCEL !== '1' && env.NODE_ENV === 'development';
  return env.SETTLEMENT_SCHEDULE_UI_ENABLED === '1' && (prod || preview || local) ? (prod ? 'production' : 'preview') : null;
}
