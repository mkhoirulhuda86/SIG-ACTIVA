import assert from 'node:assert/strict';
import test from 'node:test';
import { desktopQueueDecision } from './tb-queue-order';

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
