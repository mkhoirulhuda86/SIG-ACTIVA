import test from 'node:test';
import assert from 'node:assert/strict';
import {canResumeTb7000Form,tb7000FormPilot,tb7000PilotScope} from './tb7000-form-pilot';
import {matchesProductionTbScope} from './tb-production-release';
import {tbStagingCanaryPeriod} from './tb-staging-database';
const other={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:9};
const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_MULTIPERIOD_ENABLED:'true'};
const now=new Date('2026-12-15T03:00:00Z');
test('preview defaults to the existing pilot; its configured period can be narrowed without a production change',()=>{
  assert.deepEqual(tbStagingCanaryPeriod({}),{fiscalYear:2026,fiscalPeriod:10});
  assert.equal(tbStagingCanaryPeriod({COST_TB_STAGING_PILOT_PERIOD:'2026-01'}),null);
  assert.equal(tbStagingCanaryPeriod({COST_TB_STAGING_PILOT_PERIOD:'2026-9'}),null);
  assert.equal(matchesProductionTbScope(other,env,now),false);
  assert.equal(matchesProductionTbScope(other,{...env,COST_TB_STAGING_PILOT_PERIOD:'2026-09'},now),true);
  assert.equal(matchesProductionTbScope(tb7000PilotScope,{...env,COST_TB_STAGING_PILOT_PERIOD:'2026-09'},now),false);
  assert.equal(tb7000FormPilot({...env,VERCEL_ENV:'production',COST_TB_FORM_PILOT_ENABLED:'true'}),null);
});
test('older workers keep only the known pilot; a different month needs positive exact form support',()=>{
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true},tb7000PilotScope),true);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true},other),false);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[tb7000PilotScope]},other),false);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[other]},other),true);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[{...other,fiscalPeriod:'9'}]},other),false);
});
