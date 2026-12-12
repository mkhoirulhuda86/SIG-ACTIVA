import assert from 'node:assert/strict';
import test from 'node:test';
import {impactFromTarget,parseAdjustmentDraft} from './input';

const base={groupId:2,natureId:5,direction:'ADD',amount:'1300.50',reference:'DOC-UJI-01',reason:'Koreksi terverifikasi'};
test('only accepts explicit category, leaf, positive magnitude and evidence',()=>{
 assert.equal(parseAdjustmentDraft(base)?.amount,'1300.50');
 assert.equal(parseAdjustmentDraft({...base,direction:'SUBTRACT'})?.amount,'-1300.50');
 for(const testCase of [
  {...base,impactKind:'HPP_BASIS_AND_NATURE'},{...base,total:'1.00'},
  {...base,groupId:0},{...base,natureId:0},{...base,amount:'0.00'},
  {...base,amount:'1234567890123456789'},{...base,amount:'-5'},{...base,amount:'1,000'},
  {...base,amount:'1.001'}, {...base,reference:' '},{...base,coaCode:'ABC'},
 ])assert.equal(parseAdjustmentDraft(testCase),null,JSON.stringify(testCase));
});
test('financial impact is assigned by mapped subgroup, not user-supplied totals',()=>{
 assert.equal(impactFromTarget('7000','HPP','MAPPED'),'HPP_BASIS_AND_NATURE');
 assert.equal(impactFromTarget('7000','HPP','RESIDUAL'),null);
 assert.equal(impactFromTarget('7000','PASAR','FORMULA'),null);
 assert.equal(impactFromTarget('2000','ADUM','MAPPED'),'NATURE');
 assert.equal(impactFromTarget('2000','HPP','MAPPED'),null);
 assert.equal(impactFromTarget('7000','TOTAL','MAPPED'),null);
});

test('only exact 7000 HPP coal formula targets may use a basis adjustment',()=>{
 assert.equal(impactFromTarget('7000','HPP','FORMULA','H04','COAL_7000_EXISTING'),'HPP_BASIS_AND_NATURE');
 assert.equal(impactFromTarget('7000','HPP','FORMULA','H05','COAL_INBOUND_7000_EXISTING'),'HPP_BASIS_AND_NATURE');
 assert.equal(impactFromTarget('7000','HPP','FORMULA','H04','COAL_INBOUND_7000_EXISTING'),null);
 assert.equal(impactFromTarget('7000','PASAR','FORMULA','OA','OA_7000_EXISTING'),null);
 assert.equal(impactFromTarget('2000','HPP','FORMULA','H04','COAL_7000_EXISTING'),null);
 assert.equal(parseAdjustmentDraft({...base,coalSourceUploadId:42})?.coalSourceUploadId,42);
 assert.equal(parseAdjustmentDraft({...base,coalSourceUploadId:'42'}),null);
});
