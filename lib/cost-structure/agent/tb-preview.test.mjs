import assert from 'node:assert/strict';
import { test } from 'node:test';
import {parseTbJobScope, tbPreviewReady} from './tb-preview.ts';

const stage='stagingstagingstagin';
const prod='productionproduction';
const valid={
  VERCEL_ENV:'preview', COST_TB_AGENT_PREVIEW_ENABLED:'true',
  COST_TB_AGENT_STAGING_PROJECT:stage, COST_STRUCTURE_STORAGE_BUCKET:'cost-structure-stage',
  SUPABASE_URL:`https://${stage}.supabase.co`,
  DATABASE_URL:`postgresql://postgres.${stage}:test@aws-0-test.pooler.supabase.com:6543/postgres`,
};

test('requires both preview resources to resolve to the explicitly selected staging project',() => {
  assert.equal(tbPreviewReady(valid),true);
  for(const override of [
    {VERCEL_ENV:'production'},
    {COST_TB_AGENT_PREVIEW_ENABLED:'false'},
    {DATABASE_URL:`postgresql://postgres.${prod}:test@aws-0-test.pooler.supabase.com:6543/postgres`},
    {SUPABASE_URL:`https://${prod}.supabase.co`},
    {SUPABASE_URL:`https://${stage}.supabase.co@fake.invalid`},
    {COST_STRUCTURE_STORAGE_BUCKET:'cost-structure-source'},
    {DATABASE_URL:`postgresql://postgres.${stage}:test@fake.invalid/postgres`},
  ])assert.equal(tbPreviewReady({...valid,...override}),false);
});
test('job scope contains only an explicit company, year and period',()=>{
  const ok={companyCode:'7000',fiscalYear:2026,fiscalPeriod:11};
  assert.deepEqual(parseTbJobScope(ok),ok);
  for(const override of [{companyCode:'7900'},{fiscalPeriod:0},{fiscalPeriod:'11'},{fiscalYear:2026.7},{command:'ignored'},{posting:true}])
    assert.equal(parseTbJobScope({...ok,...override}),null);
});
