import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const text=(p:string)=>readFileSync(p,'utf8');

test('TB review requires reviewer authorization and a separate affirmative request',()=>{
  const route=text('app/api/cost-structure/tb-sync/[id]/accept/route.ts');
  assert.match(route,/await requireCostStructureReview\(request\)/);
  assert.match(route,/origin.*request.nextUrl.origin/);
  assert.match(route,/payload\?\.confirm!==true/);
});
test('acceptance checks data, scope, both pinned master hashes and workbook audit, without replacing or finalizing',()=>{
  const svc=text('lib/cost-structure/agent/accept-tb-review.ts');
  assert.match(svc,/status='REVIEW'/);
  assert.match(svc,/sourceMode!=='SAP_LIVE'/);
  assert.match(svc,/period.status!=='NOT_STARTED'\|\|period.activeCalculationRunId\|\|period.uploads.length/);
  assert.match(svc,/live.mappingSha256!==pinned.mappingSha256\|\|live.adjustmentSha256!==pinned.adjustmentSha256/);
  assert.match(svc,/projectDesktopCostToFluctuation\(verified/);
  assert.match(svc,/status:'CALCULATED',activeCalculationRunId:run.id/);
  assert.doesNotMatch(svc,/finalizedAt:|reopenCostStructure\(|\.deleteMany\(/);
});
test('manual and SAP archive downloads resolve scoped storage only after login',()=>{
  const route=text('app/api/cost-structure/uploads/[id]/workbook/route.ts');
  assert.match(route,/await requireCostStructureRead/);
  assert.match(route,/item.storageKey!==tbArchivePath/);
  assert.match(route,/signUploadedTbWorkbook/);
  assert.match(route,/signTbWorkbookDownload/);
});
