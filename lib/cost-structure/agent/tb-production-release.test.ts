import assert from 'node:assert/strict';
import test from 'node:test';
import {tb2000JanuaryStageJobPin,tbStagingDatabase, usesTbStagingDatabase} from './tb-staging-database';
import { advertisedProductionTbCompanies, advertisedProductionTbScopes, availableProductionTbScopes, matchesProductionTbScope, productionTbArchiveConfig, productionTbScopes, tbRuntimeArchiveConfig, TB_PRODUCTION_SCOPE } from './tb-production-release';

const ref = 'qkduwopjxagzcdvzsddf';
const stage = 'hrphqahroytajufkfkxg';
const config = {
  VERCEL_ENV: 'production',
  COST_TB_PRODUCTION_ENABLED: 'true',
  COST_TB_PRODUCTION_PROJECT: ref,
  COST_TB_PRODUCTION_DEVICE_ID: '00000000-0000-4000-8000-000000000001',
  COST_TB_PRODUCTION_ARCHIVE_ACCESS: 'a'.repeat(64),
  COST_TB_PRODUCTION_ARCHIVE_BUCKET: 'cost-tb-workbooks-production',
  SUPABASE_URL: `https://${ref}.supabase.co`,
  DATABASE_URL: `postgresql://postgres.${ref}:unit-test-placeholder@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
};

test('explicit production release uses only the pinned production database and archive', () => {
  assert.equal(productionTbArchiveConfig(config)?.origin, config.SUPABASE_URL);
  assert.equal(productionTbArchiveConfig(config)?.bucket, config.COST_TB_PRODUCTION_ARCHIVE_BUCKET);
  for (const override of [
    { VERCEL_ENV:'preview' }, { COST_TB_PRODUCTION_ENABLED:'false' }, { COST_TB_PREVIEW:'true' },
    { COST_TB_PREVIEW_DATABASE_URL:'unexpected' }, { COST_TB_PRODUCTION_PROJECT:stage },
    { SUPABASE_URL:`https://${stage}.supabase.co` },
    { DATABASE_URL:config.DATABASE_URL.replace(ref,stage) },
    { COST_TB_PRODUCTION_ARCHIVE_BUCKET:'cost-tb-workbooks-preview' },
    { COST_TB_PRODUCTION_ARCHIVE_ACCESS:'' },
  ]) assert.equal(productionTbArchiveConfig({ ...config, ...override }), null);
});

test('Preview is pinned to a separate staging database and private archive', () => {
  const stageEnv = {
    VERCEL_ENV: 'preview',
    COST_TB_MULTIPERIOD_STAGING_ENABLED: 'true',
    COST_TB_STAGING_DEVICE_ID: config.COST_TB_PRODUCTION_DEVICE_ID,
    COST_TB_STAGING_ARCHIVE_ACCESS: 'b'.repeat(64),
    COST_TB_STAGING_ARCHIVE_BUCKET: 'cost-tb-workbooks-staging',
    SUPABASE_URL: `https://${stage}.supabase.co`,
    DATABASE_URL: config.DATABASE_URL.replace(ref,stage),
  };
  assert.equal(tbRuntimeArchiveConfig(stageEnv)?.bucket, 'cost-tb-workbooks-staging');
  assert.equal(tbRuntimeArchiveConfig(config)?.bucket, 'cost-tb-workbooks-production');
  for (const override of [
    {COST_TB_MULTIPERIOD_STAGING_ENABLED:'false'},
    {COST_TB_PRODUCTION_ENABLED:'true'}, {COST_TB_PRODUCTION_ARCHIVE_ACCESS:'c'.repeat(64)},
    {COST_TB_STAGING_ARCHIVE_BUCKET:config.COST_TB_PRODUCTION_ARCHIVE_BUCKET},
    {SUPABASE_URL:config.SUPABASE_URL}, {DATABASE_URL:config.DATABASE_URL},
    {COST_TB_STAGING_ARCHIVE_ACCESS:''}, {VERCEL_ENV:'production'},
  ]) assert.equal(tbRuntimeArchiveConfig({...stageEnv,...override}),null);
});

test('existing staging secret never falls back to the Production connection or changes production', () => {
 const ca='-----BEGIN CERTIFICATE-----\nplaceholder-for-unit-test\n-----END CERTIFICATE-----';
 const legacy=`postgres://sigactiva_tb_preview.${stage}:unit-test@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require`;
 const env={...config, VERCEL_ENV:'preview', COST_TB_PRODUCTION_ENABLED:'false', COST_TB_PRODUCTION_ARCHIVE_ACCESS:'',
  COST_TB_MULTIPERIOD_STAGING_ENABLED:'true', SUPABASE_URL:`https://${stage}.supabase.co`,
  COST_TB_PREVIEW_DATABASE_URL:legacy,COST_TB_PREVIEW_DB_CA:ca};
 assert.equal(tbStagingDatabase(env)?.ca,ca);
 assert.equal(new URL(tbStagingDatabase(env)!.connectionString).searchParams.has('sslmode'),false);
 assert.equal(tbStagingDatabase({...env,COST_TB_PREVIEW_DATABASE_URL:config.DATABASE_URL}),null);
 assert.equal(tbStagingDatabase({...env,COST_TB_PREVIEW_DATABASE_URL:legacy.replace('sigactiva_tb_preview','postgres')}),null);
 assert.equal(tbStagingDatabase({...env,COST_TB_PREVIEW_DB_CA:''}),null);
 assert.equal(usesTbStagingDatabase({...env,VERCEL_ENV:'production'}),false);
});

test('release scope is only the approved November 2026 company 7000 run', () => {
  assert.equal(matchesProductionTbScope(TB_PRODUCTION_SCOPE), true);
  assert.equal(matchesProductionTbScope({...TB_PRODUCTION_SCOPE, companyCode:'2000'}, {}), false);
  assert.equal(matchesProductionTbScope({...TB_PRODUCTION_SCOPE, fiscalPeriod:12}), false);
});

test('permits November 2000 only if flag and exact worker capability are present', () => {
 const enabled={COST_TB_2000_PRODUCTION_ENABLED:'true'};
 assert.equal(matchesProductionTbScope({...TB_PRODUCTION_SCOPE,companyCode:'2000'},enabled),true);
 assert.equal(matchesProductionTbScope({...TB_PRODUCTION_SCOPE,companyCode:'2009'},enabled),false);
 assert.equal(matchesProductionTbScope({...TB_PRODUCTION_SCOPE,companyCode:'2000',fiscalPeriod:12},enabled),false);
 assert.deepEqual(advertisedProductionTbCompanies({tbCompanyCode:'7000'},enabled),['7000']);
 assert.deepEqual(advertisedProductionTbCompanies({tbCompanyCodes:['7000','2000','2009']},enabled),['7000','2000']);
 assert.deepEqual(advertisedProductionTbCompanies({tbCompanyCodes:['7000','2000']},{}),['7000']);
});

test('period picker and queue authorization share the exact permitted company and period', () => {
  assert.deepEqual(productionTbScopes({}), [TB_PRODUCTION_SCOPE]);
  const enabled={COST_TB_2000_PRODUCTION_ENABLED:'true'};
  const scopes = productionTbScopes(enabled);
  assert.deepEqual(scopes.map(({companyCode,fiscalYear,fiscalPeriod})=>[companyCode,fiscalYear,fiscalPeriod]), [
    ['7000',2026,11], ['2000',2026,11],
  ]);
  assert.ok(scopes.every(scope=>matchesProductionTbScope(scope, enabled)));
  assert.ok(scopes.every(scope=>!matchesProductionTbScope({...scope,fiscalYear:2027}, enabled)));
});

const launch={COST_TB_MULTIPERIOD_ENABLED:'true',COST_TB_2000_PRODUCTION_ENABLED:'true'};
const december={companyCode:'7000',fiscalYear:2026,fiscalPeriod:12};
const december2000={...december,companyCode:'2000'};
const january={...december,fiscalYear:2027,fiscalPeriod:1};
const current=new Date('2026-12-13T03:00:00Z');

test('fresh exact pairs only; legacy worker never claims another period',()=>{
 assert.deepEqual(advertisedProductionTbScopes({tbCompanyCodes:['7000','2000']},launch,current),productionTbScopes(launch));
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[december2000,january]},launch,current),[december2000]);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[{...december,fiscalPeriod:'12'}]},launch,current),[]);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[],tbCompanyCodes:['7000']},launch,current),[]);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[december]},launch,current),[december]);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[december]},launch,new Date('2026-11-30T16:59:00Z')),[]);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[december]},launch,new Date('2026-11-30T17:00:00Z')),[december]);
});

test('website additional months intersect server rollout, canary and last ready capability',()=>{
 assert.deepEqual(availableProductionTbScopes([december2000,december,january],current,current,launch),[
  december2000,december,
 ]);
 assert.deepEqual(availableProductionTbScopes([december],new Date(current.valueOf()-180001),current,launch),productionTbScopes(launch));
 assert.deepEqual(availableProductionTbScopes([december],current,current,{}),productionTbScopes({}));
 assert.deepEqual(availableProductionTbScopes([december2000,december],current,current,{...launch,COST_TB_ADDITIONAL_PERIODS:'7000:2026-12'}),[
  december,
 ]);
 assert.deepEqual(availableProductionTbScopes([december],current,current,{...launch,COST_TB_ADDITIONAL_PERIODS:'7000:2026-12,7000:2026-99'}),[]);
 assert.deepEqual(availableProductionTbScopes([],current,current,launch),[]);
});

test('staging exposes no November fallback and only a current October capability', () => {
 const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',...launch};
 const oct={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10};
 assert.deepEqual(availableProductionTbScopes(undefined,undefined,current,env),[]);
 assert.equal(matchesProductionTbScope(TB_PRODUCTION_SCOPE,env,current),false);
 assert.equal(matchesProductionTbScope(december,env,current),false);
 assert.deepEqual(availableProductionTbScopes([oct,TB_PRODUCTION_SCOPE,december],current,current,env),[oct]);
});

test('January admission is only explicitly armed 2000 Jan 2026 on separately pinned Stage',()=>{
 const january2026={companyCode:'2000',fiscalYear:2026,fiscalPeriod:1};
 const env={...launch,VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',
   COST_TB_STAGING_PILOT_PERIOD:'2026-01',COST_TB2000_JANUARY_STAGING_ENABLED:'true',
   COST_TB_STAGING_DEVICE_ID:'00000000-0000-4000-8000-000000000002',
   COST_TB_STAGING_ARCHIVE_ACCESS:'b'.repeat(64),
   COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-staging',
   SUPABASE_URL:`https://${stage}.supabase.co`,DATABASE_URL:config.DATABASE_URL.replace(ref,stage)};
 assert.equal(productionTbArchiveConfig(env),null);
 assert.equal(matchesProductionTbScope(january2026,env,current),true);
 assert.deepEqual(advertisedProductionTbScopes({tbSupportedPeriods:[january2026,{...january2026,fiscalYear:2025},{...january2026,companyCode:'7000'},december2000]},env,current),[january2026]);
 assert.deepEqual(advertisedProductionTbScopes({tbCompanyCodes:['2000']},env,current),[]);
 assert.deepEqual(availableProductionTbScopes([january2026],current,current,env),[january2026]);
 assert.deepEqual(availableProductionTbScopes([january2026],new Date(current.valueOf()-180_001),current,env),[]);
 for(const override of [{VERCEL_ENV:'production'}, {COST_TB2000_JANUARY_STAGING_ENABLED:undefined},
   {COST_TB_STAGING_PILOT_PERIOD:'2025-01'},{COST_TB_STAGING_PILOT_PERIOD:'2026-10'},
   {COST_TB2000_FORM_PILOT_ENABLED:'true'},{COST_TB_MULTIPERIOD_STAGING_ENABLED:'false'},
   {COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-production'}, {COST_TB_STAGING_ARCHIVE_ACCESS:''},
   {COST_TB_STAGING_DEVICE_ID:''},{COST_TB_PRODUCTION_ENABLED:'true'},
   {SUPABASE_URL:config.SUPABASE_URL},{DATABASE_URL:config.DATABASE_URL}])
   assert.equal(matchesProductionTbScope(january2026,{...env,...override},current),false);
 assert.equal(matchesProductionTbScope(january2026,{...config,...launch},current),false);
 assert.deepEqual(productionTbScopes({...config,...launch}),[TB_PRODUCTION_SCOPE,{companyCode:'2000',fiscalYear:2026,fiscalPeriod:11}]);
});

test('the single January Stage key is never returned in other environments',()=>{
 const id='00000000-0000-4000-8000-000000000003';
 const stageEnv={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',
  COST_TB2000_JANUARY_STAGING_ENABLED:'true',COST_TB2000_JANUARY_STAGING_JOB_ID:id,
  COST_TB_STAGING_PILOT_PERIOD:'2026-01',SUPABASE_URL:`https://${stage}.supabase.co`,
  DATABASE_URL:config.DATABASE_URL.replace(ref,stage)};
 assert.equal(tb2000JanuaryStageJobPin(stageEnv),id);
 for(const override of [{VERCEL_ENV:'production'},{COST_TB_STAGING_PILOT_PERIOD:'2026-09'},
  {COST_TB2000_JANUARY_STAGING_JOB_ID:'wrong'},{COST_TB2000_FORM_PILOT_ENABLED:'true'},
  {DATABASE_URL:config.DATABASE_URL}])
   assert.equal(tb2000JanuaryStageJobPin({...stageEnv,...override}),null);
});
