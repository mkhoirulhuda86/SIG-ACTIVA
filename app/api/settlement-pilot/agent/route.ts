import { NextRequest } from 'next/server';
import { AgentError, body, device, fail, reply } from '@/lib/hpp/agent-server';
import { needPilot } from '@/lib/settlement/pilot-settings';
import { claim, finish, hasPending } from '@/lib/settlement/pilot-queue';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const cfg = needPilot();
    const id = await device(req);
    if (id !== cfg.deviceId) throw new AgentError('Perangkat bukan perangkat pilot',403);
    const b = await body(req);
    if (b.protocol !== 1) throw new AgentError('Protokol tidak didukung',400);
    if (b.action === 'heartbeat') return reply({ ok: true, hasQueued: await hasPending(cfg) });
    if (b.action === 'poll' && b.state === 'READY') return reply({ ok: true, job: await claim(cfg) });
    if (b.action === 'complete' && typeof b.jobId === 'string' && typeof b.lease === 'string') {
      return reply({ ok: true, ...(await finish(cfg,b.jobId,b.lease,b.result)) });
    }
    throw new AgentError('Aksi pilot tidak valid',400);
  } catch (error) { return fail(error); }
}
