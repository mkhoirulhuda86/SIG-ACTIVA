import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const src=p=>readFile(new URL('../../'+p,import.meta.url),'utf8');

test('simulation is excluded from official review, comparison, reconstruction, and compact export',async()=>{
 const [queue,publish,workbook,compact]=await Promise.all([
   src('lib/cost-structure/agent/tb-queue.ts'),src('lib/cost-structure/agent/accept-tb-review.ts'),
   src('app/api/cost-structure/tb-sync/[id]/workbook/route.ts'),src('app/api/cost-structure/tb-sync/[id]/compact/route.ts'),
 ]);
 assert.match(queue,/simulationMode.*\n.*sourceMode'='SAP_LIVE'/);
 assert.match(queue,/const comparison=simulated\?null:await compareTbToActive/);
 assert.match(queue,/simulated\?\{simulationMode:TB7000_SIMULATED_DMO,captureMode:'SAP_LIVE'\}/);
 assert.match(queue,/b\.captureSha256!==inJobForm\.sourceSha256/);
 assert.match(queue,/b\.workbookSha256===b\.sourceSha256/);
 assert.match(publish,/plan\.simulationMode\|\|!archive/);
 assert.match(publish,/plan\.simulationMode\|\|!matchesProductionTbScope/);
 assert.match(workbook,/row\.requestedById!==auth\.user\.uid/);
 assert.match(workbook,/simulated&&!usesTbStagingDatabase/);
 assert.match(workbook,/SIMULASI-BUKAN-TB-RESMI/);
 assert.match(compact,/simulationMode\)\s*\n\s*return reply\(\{error/);
});
