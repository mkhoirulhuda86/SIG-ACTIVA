import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectCompany7000CcPeriod } from './company-7000-cc-scope';

const scope={fiscalYear:2026,fiscalPeriod:11};
test('individual SAP CC report fiscal period is authoritative for a TB job',()=>{
  const october=[[null,'  Fiscal Year         2026'],[null,'From Period',10],[null,'To Period : 10'],
    [null,'Cost Elements','Act. Costs'],[null,'From Period',11],[null,'To Period',11]];
  assert.deepEqual(inspectCompany7000CcPeriod(october,scope),{status:'MISMATCH',cover:{year:2026,from:10,to:10}});
  assert.deepEqual(inspectCompany7000CcPeriod([['Fiscal Year',2026],['From Period','011'],['To Period',11]],scope),{status:'AMBIGUOUS'});
  assert.deepEqual(inspectCompany7000CcPeriod([['Fiscal Year',2026],['From Period','11'],['To Period',11]],scope),{status:'MATCHED',cover:{year:2026,from:11,to:11}});
});

test('detects incomplete and conflicting cover data, without interpreting GL details as metadata',()=>{
  assert.equal(inspectCompany7000CcPeriod([['Cost Elements','Act. Costs'],['From Period',11]],scope).status,'ABSENT');
  assert.equal(inspectCompany7000CcPeriod([['Fiscal Year',2026],['From Period',11]],scope).status,'AMBIGUOUS');
  assert.equal(inspectCompany7000CcPeriod([['Fiscal Year',2026],['From Period',10],['From Period',11],['To Period',11]],scope).status,'AMBIGUOUS');
});

test('does not confuse a second archived report to the right with the primary report',()=>{
 const rows=[['Fiscal Year 2026','','','','','','','','','Fiscal Year 2017'],
   ['From Period 10','','','','','','','','','From Period 12'],
   ['To Period 10','','','','','','','','','To Period 12'],
   ['Cost Elements','Act. Costs']];
 assert.deepEqual(inspectCompany7000CcPeriod(rows,scope),{status:'MISMATCH',cover:{year:2026,from:10,to:10}});
});
