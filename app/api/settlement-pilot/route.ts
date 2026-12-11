import { NextRequest } from 'next/server';
import { AgentError, body, fail, reply } from '@/lib/hpp/agent-server';
import { needPilot, pilotOperator } from '@/lib/settlement/pilot-settings';
import { enqueue, readJobs } from '@/lib/settlement/pilot-queue';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const cfg = needPilot();
    await pilotOperator(req);
    return reply({ ok: true, company: cfg.company, jobs: await readJobs(cfg) });
  } catch (error) { return fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const cfg = needPilot();
    const operator = await pilotOperator(req, true);
    const b = await body(req);
    if (Object.keys(b).sort().join(',') !== 'period,year' || typeof b.year !== 'number' || typeof b.period !== 'number') {
      throw new AgentError('Hanya tahun dan periode diterima',400);
    }
    return reply({ ok: true, job: await enqueue(cfg, operator.id, b.year, b.period) }, 201);
  } catch (error) { return fail(error); }
}
