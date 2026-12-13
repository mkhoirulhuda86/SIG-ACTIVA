import { after, NextRequest, NextResponse } from 'next/server';
import { requireCostStructureReview } from '@/lib/cost-structure/auth';
import { finalizeCostStructure } from '@/lib/cost-structure/finalization/service';
import { prisma } from '@/lib/prisma';
import { documentEvidenceRuntime } from '@/lib/cost-structure/agent/document-evidence/runtime-config';
import { queueNextAcceptedEvidence } from '@/lib/cost-structure/agent/document-evidence/repository';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCostStructureReview(request); if ('error' in auth) return auth.error;
  const periodId = Number((await params).id);
  let finalized: Awaited<ReturnType<typeof finalizeCostStructure>>;
  try { finalized = await finalizeCostStructure(periodId, auth.user.uid); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Finalization gagal.' }, { status: 409 }); }

  const evidence = documentEvidenceRuntime();
  if (evidence) {
    // SAP evidence has one business trigger: the committed TB finalization.
    // Run the optional handoff outside the official TB transaction and response.
    after(async () => {
      try {
        await prisma.$transaction(tx => queueNextAcceptedEvidence(tx, evidence.device, evidence.rolloutStart,
          { periodId, runId: finalized.runId }), { maxWait: 1500, timeout: 6000 });
      } catch {
        // The finalized TB is durable; the authenticated paired device recovers any missed handoff.
        console.warn('Cost TB: deferred journal-evidence handoff', { periodId, runId: finalized.runId });
      }
    });
  }
  return NextResponse.json(finalized);
}
