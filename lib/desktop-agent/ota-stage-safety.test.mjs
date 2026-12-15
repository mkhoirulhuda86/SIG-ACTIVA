import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OTA_PREVIEW_BRANCH, OTA_STAGE_REF, guardOtaPreviewDatabaseUrl,
  isOtaPreviewLocked, verifiedOtaStageDatabaseUrl, otaStageConfigurationCode,
} from './ota-stage-safety.mjs';

const prod = 'qkduwopjxagzcdvzsddf';
const host = 'db.' + OTA_STAGE_REF + '.supabase.co';
const pool = 'aws-1-ap-southeast-1.pooler.supabase.com';
const direct = 'postgresql://postgres:fixture@' + host + ':5432/postgres';
const pooled = 'postgresql://postgres.' + OTA_STAGE_REF + ':fixture@' + pool + ':6543/postgres?pgbouncer=true&sslmode=require';
const stage = {
  VERCEL:'1', VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:OTA_PREVIEW_BRANCH,
  DESKTOP_AGENT_OTA_STAGING_REF:OTA_STAGE_REF, SUPABASE_URL:'https://' + OTA_STAGE_REF + '.supabase.co',
  DATABASE_URL:direct, DESKTOP_AGENT_OTA_ENABLED:'0',
};
test('exact stage direct and session or transaction Supavisor require verified TLS', () => {
  for (const url of [direct, direct.replace(':5432',''), pooled, pooled.replace(':6543',':5432')]) {
    assert.equal(new URL(verifiedOtaStageDatabaseUrl(url)).searchParams.get('sslmode'), 'verify-full');
  }
});
test('rejects production, lookalikes, foreign role, port, CA and unsafe overrides', () => {
  for (const url of [undefined, direct.replace(OTA_STAGE_REF,prod), pooled.replace(OTA_STAGE_REF,prod),
    pooled.replace('aws-1-ap-southeast-1','fake'), pooled.replace('ap-southeast-1','us-east-1'),
    pooled.replace('.supabase.com','.supabase.com.example'), direct.replace(host,'localhost'),
    pooled.replace(':6543',':6432'), pooled.replace('postgres.','foreign.'),
    direct.replace(':fixture@',':@'), direct.replace('/postgres','/foreign'),
    direct + '?sslmode=disable', direct + '?sslrootcert=%2Fetc%2Fpasswd',
    direct + '?sslmode=require&sslmode=verify-full', direct + '?host=foreign', direct + '#x']) {
    assert.equal(verifiedOtaStageDatabaseUrl(url), null, String(url));
  }
});
test('a missing Vercel marker or any foreign stage setting fails closed', () => {
  for (const patch of [{VERCEL_ENV:'production'}, {VERCEL_GIT_COMMIT_REF:'main'},
    {VERCEL_GIT_COMMIT_REF:undefined}, {DESKTOP_AGENT_OTA_STAGING_REF:undefined},
    {SUPABASE_URL:'https://' + prod + '.supabase.co'}, {DATABASE_URL:undefined}]) {
    assert.throws(() => guardOtaPreviewDatabaseUrl({...stage,...patch}), {
      message:'OTA_PREVIEW_CONFIGURATION_REJECTED',
    });
  }
  assert.throws(() => guardOtaPreviewDatabaseUrl({DESKTOP_AGENT_OTA_ENABLED:'0'}), {
    message:'OTA_PREVIEW_CONFIGURATION_REJECTED',
  });
});
test('probe-only app lock is independent of dispatch and unmodified outside canary', () => {
  assert.equal(isOtaPreviewLocked(stage), true);
  assert.equal(isOtaPreviewLocked({...stage,DESKTOP_AGENT_OTA_ENABLED:'1'}), true);
  assert.equal(isOtaPreviewLocked({...stage,VERCEL_GIT_COMMIT_REF:undefined}), true);
  assert.equal(isOtaPreviewLocked({...stage,DESKTOP_AGENT_OTA_PROBE_ONLY:'0'}), false);
  const main = {VERCEL_GIT_COMMIT_REF:'main',DATABASE_URL:'unchanged'};
  assert.equal(isOtaPreviewLocked(main), false);
  assert.equal(guardOtaPreviewDatabaseUrl(main), 'unchanged');
});

test('private build category cannot disclose connection details', () => {
  assert.equal(otaStageConfigurationCode(stage), null);
  assert.equal(otaStageConfigurationCode({...stage,VERCEL_ENV:'production'}), 'ENV_METADATA');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:direct.replace(OTA_STAGE_REF,prod)}), 'FOREIGN_DB_REF');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:pooled.replace(OTA_STAGE_REF,prod)}), 'FOREIGN_DB_REF');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:pooled.replace('postgres.','foreign.')}), 'URL_SHAPE');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:pooled.replace(':6543',':6432')}), 'URL_SHAPE');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:undefined}), 'URL_SHAPE');
  assert.equal(otaStageConfigurationCode({...stage,SUPABASE_URL:'https://foreign.example'}), 'STAGE_STORAGE_SCOPE');
});
