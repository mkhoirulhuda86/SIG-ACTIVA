import { AgentError, user } from '@/lib/hpp/agent-server';
import type { NextRequest } from 'next/server';
import { pilotDatabaseMatches } from './pilot-db';

export const PILOT_BRANCH = 'feat/settlement-monitoring-accrual';
export function pilotConfig(env = process.env) {
  const preview = env.VERCEL === '1' && env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === PILOT_BRANCH;
  const local = env.VERCEL !== '1' && env.NODE_ENV === 'development';
  if ((!preview && !local) || env.SETTLEMENT_PILOT_ENABLED !== '1' || !pilotDatabaseMatches(env.DATABASE_URL, preview)) return null;
  const company = env.SETTLEMENT_PILOT_COMPANY;
  const deviceId = env.SETTLEMENT_PILOT_DEVICE_ID;
  return (company === '7000' || company === '2000') && deviceId && /^[0-9a-f-]{36}$/.test(deviceId)
    ? { company, deviceId } as const : null;
}

export function needPilot() {
  const cfg = pilotConfig();
  if (!cfg) throw new AgentError('Settlement pilot belum aktif', 404);
  return cfg;
}

export async function pilotOperator(req: NextRequest, write = false) {
  return user(req, write, true); // Pilot only: existing approved ADMIN_SYSTEM session.
}
