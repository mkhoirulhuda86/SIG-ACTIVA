import test from 'node:test';
import assert from 'node:assert/strict';
import {canResumeTb2000Form,tb2000FormPilot} from './tb2000-form-pilot';
import {TB_STAGING_ORIGIN,TB_STAGING_PROJECT} from './tb-staging-database';

const scope={companyCode:'2000' as const,fiscalYear:2026,fiscalPeriod:10};
const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_MULTIPERIOD_ENABLED:'true',
 COST_TB2000_FORM_PILOT_ENABLED:'true',COST_TB_2000_PRODUCTION_ENABLED:'true',COST_TB_STAGING_PILOT_PERIOD:'2026-10',
 COST_TB_STAGING_DEVICE_ID:'12345678-abcd-1234-abcd-1234567890ab',COST_TB_STAGING_ARCHIVE_ACCESS:'a'.repeat(64),
 COST_TB_STAGING_ARCHIVE_BUCKET:'cost-tb-workbooks-staging',SUPABASE_URL:TB_STAGING_ORIGIN,
 DATABASE_URL:'postgresql://postgres:test@db.'+TB_STAGING_PROJECT+'.supabase.co/postgres'};

test('2000 adjustment pilot requires all staging gates, explicit flag, archive and supported period',()=>{
 assert.deepEqual(tb2000FormPilot(env)?.scope,scope);
 for(const override of [{VERCEL_ENV:'production'},{COST_TB2000_FORM_PILOT_ENABLED:'false'},
   {COST_TB_2000_PRODUCTION_ENABLED:'false'},{COST_TB_STAGING_PILOT_PERIOD:'2026-01'},{SUPABASE_URL:'https://other.invalid'},{COST_TB_STAGING_ARCHIVE_ACCESS:''}]){
  assert.equal(tb2000FormPilot({...env,...override}),null);
 }
});
test('2000 form requires explicit adjustment-only worker and exact company/period',()=>{
 const worker={tbFormResumeCapable:true,tb2000AdjustOnlyResumeCapable:true,tbFormResumeSupportedPeriods:[scope]};
 assert.equal(canResumeTb2000Form(worker,scope),true);
 assert.equal(canResumeTb2000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[scope]},scope),false);
 assert.equal(canResumeTb2000Form({...worker,tbFormResumeSupportedPeriods:[{...scope,fiscalPeriod:11}]},scope),false);
 assert.equal(canResumeTb2000Form({...worker,tbFormResumeSupportedPeriods:[{...scope,companyCode:'7000'}]},scope),false);
});
