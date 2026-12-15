import { describe, it } from 'node:test'; import assert from 'node:assert/strict';
import { detectSource, sourceDefinitions } from './source-registry';
describe('source registry',()=>{
  it('normalizes only controlled exact aliases',()=>{assert.equal(detectSource('cc_prod','2000')?.code,'CC_PROD');assert.equal(detectSource('cc_adm','2000')?.code,'CC_ADUM');assert.equal(detectSource('cc pasar','2000')?.code,'CC_PASAR');assert.equal(detectSource('monthly cc prod export','2000'),undefined);});
  it('uses company-specific requirements',()=>{assert.equal(sourceDefinitions('2000').some(x=>x.code==='COAL'),false);assert.equal(sourceDefinitions('7000').find(x=>x.code==='COAL')?.required,true);assert.equal(sourceDefinitions('2000').find(x=>x.code==='AUDIT_CC_DRV')?.required,false);});
  it('resolves verified Company 7000 production and audit sheet aliases',()=>{assert.equal(detectSource('WHRPG','7000')?.code,'CC_WHRPG');assert.equal(detectSource('Batu bara','7000')?.code,'COAL');assert.equal(detectSource('beli','7000')?.code,'CLINKER_PURCHASE');assert.equal(detectSource('statistical pasar','7000')?.code,'OA_STAT');assert.equal(detectSource('rincian biaya','7000')?.code,'AUDIT_RINCIAN');assert.equal(detectSource('GHoPO','7000')?.code,'AUDIT_GHOPO');assert.equal(detectSource('DERIV','7000')?.code,'AUDIT_DERIV');});
  it('maps historical Company 7000 SI to the stable summary code without changing Company 2000 SI',()=>{assert.equal(detectSource('SI','7000')?.code,'AUDIT_GHOPO');assert.equal(detectSource('SI','2000')?.code,'AUDIT_SI');});
});

it('loads the final Company 2000 workbook names without loosening Company 7000', () => {
  assert.equal(detectSource('cc_psr', '2000')?.code, 'CC_PASAR');
  assert.equal(detectSource('CS SIG', '2000')?.code, 'AUDIT_SI');
  assert.equal(detectSource('CS SIG', '7000'), undefined);
  assert.equal(sourceDefinitions('2000').find(x => x.code === 'CC_PROD')?.required, false);
  assert.equal(sourceDefinitions('7000').find(x => x.code === 'CC_PROD')?.required, true);
});
