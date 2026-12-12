import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { computeDesktopCostPackage, verifyDesktopCostPackage } from './compact-engine';
import type { ResolvedSourceLine } from '../calculations/types';

const dec = (s: string) => new Prisma.Decimal(s);
const identity = {
  scope: {companyCode: '2000' as const, fiscalYear: 2026, fiscalPeriod: 11},
  sourceSha256: '1'.repeat(64), mappingSha256: '2'.repeat(64), adjustmentSha256: '3'.repeat(64),
};
const line = (i:number, amount = '0.01', more: Partial<ResolvedSourceLine> = {}): ResolvedSourceLine => ({
  sourceRowId:i, uploadId:1, uploadVersion:1, logicalSourceCode:'CC_ADUM', sourceRowNumber:i+7,
  coaId:5, coaCode:'00123456', amount:dec(amount), disposition:'MAPPED', costGroupId:1,
  groupCode:'ADUM', natureId:11, natureCode:'STAFF', targetActive:true, natureCalculationType:'MAPPED',
  applicableMappingCount:1, ...more,
});
const build = (lines: ResolvedSourceLine[]) => computeDesktopCostPackage(identity,
  {companyCode:'2000',input:{sourceLines:lines}});
const seal = (obj: unknown) => {
  const raw = JSON.stringify(obj);
  return [raw, createHash('sha256').update(raw).digest('hex')] as const;
};
test('compresses 30,000 accounting movements without losing cents, G/L or audit rows', () => {
  const lines = Array.from({length:30_000}, (_,i)=>line(i+1));
  const a = build(lines);
  assert.equal(a.body.companyTotal,'300.00');
  assert.equal(a.body.detail.length,1);
  assert.equal(a.body.detail[0].gl,'00123456');
  assert.equal(a.body.detail[0].count,30_000);
  assert.equal(JSON.parse(a.evidenceJson).evidence.length,30_000);
  assert.equal(createHash('sha256').update(a.evidenceJson).digest('hex'),a.body.evidenceSha256);
  assert.equal(verifyDesktopCostPackage(a.packageJson,a.packageSha256,identity).digest,a.packageSha256);
  assert.equal(build(lines).packageSha256,a.packageSha256);
});

test('reduces only identical drill-down keys; preserves negative and zero amounts', () => {
  const a = build([
    line(1, '90071992547409.91'), line(2, '0.10'), line(3,'-90071992547409.91'),
    line(4,'0.00',{coaCode:'65120001',coaId:6}),
    line(5,'0.07',{logicalSourceCode:'CC_PASAR',groupCode:'PASAR',costGroupId:2,natureId:21}),
  ]);
  assert.equal(a.body.companyTotal,'0.17');
  assert.deepEqual(a.body.detail.map(x=>[x.gl,x.source,x.finalAmount,x.count]), [
    ['00123456','CC_ADUM','0.10',3],['65120001','CC_ADUM','0.00',1],['00123456','CC_PASAR','0.07',1],
  ]);
  assert.doesNotThrow(()=>verifyDesktopCostPackage(a.packageJson,a.packageSha256,identity));
});

test('rejects stale jobs, duplicate detail, unverified total, and fractional cent without rounding', () => {
  const a = build([line(1)]);
  assert.throws(()=>verifyDesktopCostPackage(a.packageJson,a.packageSha256,{...identity,mappingSha256:'b'.repeat(64)}),/Wrong period/);
  assert.throws(()=>verifyDesktopCostPackage(a.packageJson,a.packageSha256,{...identity,scope:{...identity.scope,fiscalPeriod:12}}),/Wrong period/);
  assert.throws(()=>verifyDesktopCostPackage(...seal({...a.body,detail:[...a.body.detail,...a.body.detail]}),identity),/Duplicate/);
  assert.throws(()=>verifyDesktopCostPackage(...seal({...a.body,companyTotal:'0.02'}),identity),/company totals/);
  assert.throws(()=>verifyDesktopCostPackage(...seal({...a.body,controls:[]}),identity),/required financial control/);
  assert.throws(()=>build([line(1,'0.001')]),/representable exactly/);
});

test('compact ingress is review-only, rejects stale revisions, and never rewrites exact retries', async () => {
  const {acceptCompactCostCandidate}=await import('./compact-candidate');
  const a=build([line(1)]);
  const job={id:'test',status:'RUNNING' as const,current:null,identity};
  let writes=0;
  let last: Parameters<Parameters<typeof acceptCompactCostCandidate>[3]>[0]['metadata'] | undefined;
  await expectWrite();
  const retry=await acceptCompactCostCandidate({...job,status:'REVIEW',current:last!},a.packageJson,a.packageSha256,async()=>{
    writes++;return 'STAGED';
  });
  assert.deepEqual(retry,{status:'REVIEW',duplicate:true});
  assert.equal(writes,1);
  await assert.rejects(acceptCompactCostCandidate(job,a.packageJson,a.packageSha256,async()=> 'STALE'),/changed before review/);
  await assert.rejects(acceptCompactCostCandidate({...job,identity:{...job.identity,adjustmentSha256:'f'.repeat(64)}},
    a.packageJson,a.packageSha256,async()=>{writes++;return 'STAGED'}),/Wrong period/);
  assert.equal(writes,1);

  async function expectWrite() {
    const first=await acceptCompactCostCandidate(job,a.packageJson,a.packageSha256,async ({metadata,compactJson})=>{
      assert.equal(JSON.parse(compactJson).companyTotal,'0.01');
      assert.equal(metadata.physicalLines,1);
      assert.equal(metadata.detailCount,1);
      assert.doesNotMatch(compactJson, /sourceRowId/);
      last=metadata; writes++;
      return 'STAGED';
    });
    assert.deepEqual(first,{status:'REVIEW',duplicate:false});
  }
});

test('uses the existing Rp1 tolerance for source controls, never for detail-to-total arithmetic', () => {
  const a=build([line(1)]);
  const edit=(code:string,difference:string)=>seal({...a.body,controls:a.body.controls.map(c=>c.resultCode===code?{...c,difference}:c)});
  assert.doesNotThrow(()=>verifyDesktopCostPackage(...edit('RINCIAN_ADUM_RECONCILIATION','1.00'),identity));
  assert.throws(()=>verifyDesktopCostPackage(...edit('RINCIAN_ADUM_RECONCILIATION','1.01'),identity),/required financial control/);
  assert.throws(()=>verifyDesktopCostPackage(...edit('ADUM_NATURE_RECONCILIATION','0.01'),identity),/required financial control/);
});
