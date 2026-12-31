import assert from 'node:assert/strict';
import test from 'node:test';
import { desktopQueueDecision, canClaimRevisionOnly, expectedTbCompanyMatches, expectedTbRevisionMatches } from './tb-queue-order';

const early=new Date(1000), late=new Date(2000);
test('the three jobs share one oldest-first queue and existing ties remain stable',()=>{
  const hpp={oldest:late}, settlement={oldest:late}, tb={oldest:early};
  assert.equal(desktopQueueDecision({hpp,settlement,tb,tbCapable:true}).nextKind,'COST_TB_EXTRACT');
  assert.equal(desktopQueueDecision({hpp,settlement,tb,tbCapable:false}).nextKind,'HPP_EXTRACT');
  assert.equal(desktopQueueDecision({hpp,settlement:{oldest:early},tb:{oldest:late},tbCapable:true}).nextKind,'SETTLEMENT_ACTUAL');
});
test('any active job blocks a new SAP job even after capability changes',()=>{
  for(const kind of ['hpp','settlement','tb']){
    const result=desktopQueueDecision({hpp:{oldest:early},tbCapable:false,[kind]:{oldest:early,active:true}});
    assert.deepEqual(result,{hasQueued:true,nextKind:null});
  }
  assert.deepEqual(desktopQueueDecision({tb:{oldest:early},tbCapable:false}),{hasQueued:false,nextKind:null});
});

test('revision-only poll requires capability and cannot share the active device slot',()=>{
  assert.equal(canClaimRevisionOnly({capable:true}),true);
  assert.equal(canClaimRevisionOnly({capable:false}),false);
  for(const active of ['hppActive','settlementActive','tbActive']){
    assert.equal(canClaimRevisionOnly({capable:true,[active]:true}),false);
  }
});

test('TB expected company is optional for legacy clients and rejects a mixed-company queue race',()=>{
  assert.equal(expectedTbCompanyMatches(undefined,'2000'),true);
  assert.equal(expectedTbCompanyMatches(undefined,'7000'),true);
  assert.equal(expectedTbCompanyMatches('7000','7000'),true);
  assert.equal(expectedTbCompanyMatches('2000','2000'),true);
  assert.equal(expectedTbCompanyMatches('7000','2000'),false);
  assert.equal(expectedTbCompanyMatches('2000','7000'),false);
  assert.equal(expectedTbCompanyMatches('7000',null),false);
  assert.equal(expectedTbCompanyMatches('3000','3000'),false);
});

test('revision opt-in rejects a race to a live TB row and leaves legacy clients unchanged',()=>{
  assert.equal(expectedTbRevisionMatches(undefined,true),true);
  assert.equal(expectedTbRevisionMatches(undefined,false),true);
  assert.equal(expectedTbRevisionMatches(true,true),true);
  assert.equal(expectedTbRevisionMatches(false,false),true);
  assert.equal(expectedTbRevisionMatches(true,false),false);
  assert.equal(expectedTbRevisionMatches(false,true),false);
  assert.equal(expectedTbRevisionMatches('true',true),false);
});
