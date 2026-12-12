import { verifyDesktopCostPackage } from './compact-engine';

type Identity = Parameters<typeof verifyDesktopCostPackage>[2];
type Completed = { kind: 'compact'; digest: string; engine: string; detailCount: number; physicalLines: number; evidenceSha256: string; companyTotal: string; groupTotals: Array<{group:string;amount:string}> };
type Job = {
  id: string;
  status: 'RUNNING' | 'REVIEW';
  current: Completed | null;
  identity: Identity;
};
type CandidateWriter = (input: { job: Job; metadata: Completed; compactJson: string; verified: ReturnType<typeof verifyDesktopCostPackage> }) => Promise<'STAGED' | 'IDENTICAL' | 'STALE'>;

/** Authenticated queue code must supply the claimed job from the database.
 * The writer checks lease/device/scope-plan atomically again and dedupes by digest;
 * it only writes compact candidate data, never activates a period or stores raw Excel.
 */
export async function acceptCompactCostCandidate(job: Job, json: string, digest: string, writeCandidate: CandidateWriter) {
  if (job.status === 'REVIEW') {
    if (job.current?.kind !== 'compact' || job.current.digest !== digest) throw new Error('A different result is already staged.');
    // Verify the bytes and the pinned job even on retries; repeated calls do not write.
    verifyDesktopCostPackage(json,digest,job.identity);
    return { status: 'REVIEW' as const, duplicate: true };
  }
  const accepted = verifyDesktopCostPackage(json,digest,job.identity);
  const metadata: Completed = {
    kind:'compact',digest:accepted.digest,engine:accepted.body.engine,detailCount:accepted.body.detail.length,
    physicalLines:accepted.body.physicalLines,evidenceSha256:accepted.body.evidenceSha256,
    companyTotal:accepted.body.companyTotal,groupTotals:accepted.body.groupTotals,
  };
  const save = await writeCandidate({ job, metadata, compactJson: json, verified: accepted });
  if (save === 'STALE') throw new Error('The job lease or input revision changed before review.');
  return { status:'REVIEW' as const, duplicate:save==='IDENTICAL' };
}
