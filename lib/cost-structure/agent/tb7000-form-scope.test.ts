import test from 'node:test';
import assert from 'node:assert/strict';
import {canResumeTb7000Form,matchesTb7000ScopedCaptureWindow,tb7000ScopedCaptureWindow,tb7000FormPilot,tb7000PilotScope} from './tb7000-form-pilot';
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
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[other]},other),false);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tb7000ScopedFormCapable:true,tbFormResumeSupportedPeriods:[other]},other),true);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[{...other,fiscalPeriod:'9'}]},other),false);
});

test('typed capture bounds are calendar-derived, not a rollout month list',()=>{
  for(const [year,month,end] of [[2026,1,31],[2026,3,31],[2026,4,30],[2026,6,30],[2026,9,30],[2026,10,31],[2028,2,29],[2100,2,28]]){
    const scope={companyCode:'7000' as const,fiscalYear:year,fiscalPeriod:month};
    const prefix=`${year}-${String(month).padStart(2,'0')}`;
    const window={postingFrom:prefix+'-01',postingTo:prefix+'-'+end};
    assert.deepEqual(tb7000ScopedCaptureWindow(scope),window);
    assert.equal(matchesTb7000ScopedCaptureWindow(window,scope),true);
    assert.equal(matchesTb7000ScopedCaptureWindow({...window,postingTo:prefix+'-01'},scope),false);
    assert.equal(matchesTb7000ScopedCaptureWindow({...window,extra:true},scope),false);
  }
  assert.equal(tb7000ScopedCaptureWindow({...other,fiscalPeriod:13}),null);
  assert.equal(tb7000ScopedCaptureWindow({...other,companyCode:'2000'}),null);
  assert.equal(canResumeTb7000Form({tbFormResumeCapable:true,tbFormResumeSupportedPeriods:[tb7000PilotScope]},tb7000PilotScope,true),false);
});
