import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OTA_PREVIEW_BRANCH, OTA_STAGE_REF, guardOtaPreviewDatabaseUrl, guardOtaPreviewDatabaseConfig,
  isOtaPreviewLocked, verifiedOtaStageDatabaseUrl, otaStageConfigurationCode,
} from './ota-stage-safety.mjs';

const prod = 'qkduwopjxagzcdvzsddf';
const host = 'db.' + OTA_STAGE_REF + '.supabase.co';
const pool = 'aws-1-ap-southeast-1.pooler.supabase.com';
const direct = 'postgresql://postgres:fixture@' + host + ':5432/postgres';
const pooled = 'postgresql://postgres.' + OTA_STAGE_REF + ':fixture@' + pool + ':5432/postgres?pgbouncer=true&sslmode=require';
const pem = '-----BEGIN CERTIFICATE-----\nQQ==\n-----END CERTIFICATE-----';
const stage = {
  VERCEL:'1', VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:OTA_PREVIEW_BRANCH,
  DESKTOP_AGENT_OTA_STAGING_REF:OTA_STAGE_REF, SUPABASE_URL:'https://' + OTA_STAGE_REF + '.supabase.co',
  DATABASE_URL:pooled, DESKTOP_AGENT_OTA_ENABLED:'0', DESKTOP_AGENT_OTA_STAGING_DB_CA:pem,
  DESKTOP_AGENT_OTA_DB_PASSWORD:'new-role-secret%:/-fixture-value',
};
test('only exact old staging Session address is accepted with verified TLS', () => {
  for (const url of [pooled, pooled.replace('aws-1','aws-0')]) {
    assert.equal(new URL(verifiedOtaStageDatabaseUrl(url)).searchParams.get('sslmode'), 'verify-full');
  }
});
test('rejects production, lookalikes, foreign role, port, CA and unsafe overrides', () => {
  for (const url of [undefined, direct, pooled.replace(':5432',':6543'), direct.replace(OTA_STAGE_REF,prod), pooled.replace(OTA_STAGE_REF,prod),
    pooled.replace('aws-1-ap-southeast-1','fake'), pooled.replace('ap-southeast-1','us-east-1'),
    pooled.replace('.supabase.com','.supabase.com.example'), direct.replace(host,'localhost'),
    pooled.replace(':5432',':6432'), pooled.replace('postgres.','foreign.'),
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
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:pooled.replace(':5432',':6432')}), 'URL_SHAPE');
  assert.equal(otaStageConfigurationCode({...stage,DATABASE_URL:undefined}), 'URL_SHAPE');
  assert.equal(otaStageConfigurationCode({...stage,SUPABASE_URL:'https://foreign.example'}), 'STAGE_STORAGE_SCOPE');
});

test('staging config pins only the exact CA and keeps default hostname verification', () => {
  for (const DATABASE_URL of [pooled]) {
    const cfg = guardOtaPreviewDatabaseConfig({...stage,DATABASE_URL});
    const origin = new URL(DATABASE_URL);
    const uri = new URL(cfg.connectionString);
    assert.equal(uri.searchParams.has('sslmode'), false);
    assert.equal(uri.searchParams.get('pgbouncer'),origin.searchParams.get('pgbouncer'));
    assert.equal(uri.hostname, origin.hostname);
    assert.equal(uri.username,'sig_ota_preview_runtime.' + OTA_STAGE_REF);
    assert.equal(decodeURIComponent(uri.password),stage.DESKTOP_AGENT_OTA_DB_PASSWORD);
    assert.notEqual(uri.password,origin.password);
    assert.deepEqual(cfg.ssl,{ca:pem,rejectUnauthorized:true,servername:origin.hostname});
    assert.equal(cfg.ssl.checkServerIdentity,undefined);
  }
  assert.deepEqual(guardOtaPreviewDatabaseConfig({VERCEL_GIT_COMMIT_REF:'main',DATABASE_URL:'unchanged'}),{connectionString:'unchanged'});
  for (const certificate of [undefined,'not a certificate','-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----']) {
    const env = {...stage,DESKTOP_AGENT_OTA_STAGING_DB_CA:certificate};
    assert.equal(otaStageConfigurationCode(env),'STAGE_TRUST_CHAIN');
    assert.throws(()=>guardOtaPreviewDatabaseConfig(env),{message:'OTA_PREVIEW_CONFIGURATION_REJECTED'});
  }
});

test('missing dedicated password fails closed without old credential fallback', () => {
  const env = {...stage,DESKTOP_AGENT_OTA_DB_PASSWORD:undefined};
  assert.equal(otaStageConfigurationCode(env), 'STAGE_ROLE_SECRET');
  assert.throws(()=>guardOtaPreviewDatabaseConfig(env), {message:'OTA_PREVIEW_CONFIGURATION_REJECTED'});
});
