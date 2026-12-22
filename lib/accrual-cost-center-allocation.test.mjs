import test from 'node:test';
import assert from 'node:assert/strict';
import { accrualJournalDetails, validateCostCenterAllocations, parseAllocationDraft, percentageBasisPoints, costCenterAllocationLabel } from './accrual-cost-center-allocation.ts';
const allocations = [{costCenter:'2003000100',basisPoints:6000},{costCenter:'2003000200',basisPoints:4000}];
const item = {kdAkunBiaya:'61110002',costCenter:'OTHER',costCenterAllocations:allocations};
test('percentages validated in integer basis points and preserve SAP leading zeros', () => {
  assert.equal(percentageBasisPoints('33,33'),3333);
  assert.equal(percentageBasisPoints('66.67'),6667);
  assert.equal(percentageBasisPoints('50.123'),null);
  assert.deepEqual(parseAllocationDraft([{costCenter:'0001234567',percentage:'33,33'},{costCenter:'2003000200',percentage:'66.67'}]),[{costCenter:'0001234567',basisPoints:3333},{costCenter:'2003000200',basisPoints:6667}]);
  assert.deepEqual(validateCostCenterAllocations([]),[]);
});
test('rejects invalid, duplicate, zero, negative, and non-100% allocations', () => {
  for(const bad of [null, {}, [{costCenter:'1',basisPoints:10000}], [{costCenter:'1',basisPoints:5000},{costCenter:'1',basisPoints:5000}], [{costCenter:' ',basisPoints:6000},{costCenter:'2',basisPoints:4000}], [{costCenter:'1',basisPoints:5000},{costCenter:'2',basisPoints:4999}], [{costCenter:'1',basisPoints:-1},{costCenter:'2',basisPoints:10001}], [{costCenter:'1',basisPoints:0},{costCenter:'2',basisPoints:10000}], [...Array(21)].map((_,i)=>({costCenter:String(i),basisPoints:500}))]) {
    assert.throws(()=>validateCostCenterAllocations(bad));
  }
});
test('60:40 allocation produces two expense rows with correct GL and nominal', () => {
  assert.deepEqual(accrualJournalDetails(item,[],100000000),[
    {kdAkunBiaya:'61110002',costCenter:'2003000100',amount:60000000},
    {kdAkunBiaya:'61110002',costCenter:'2003000200',amount:40000000}
  ]);
});
test('deliberate period detail is authoritative, unchanged',() => {
  const detail=[{id:1,costCenter:'PERIOD',kdAkunBiaya:'70000001',amount:123}];
  assert.strictEqual(accrualJournalDetails(item,detail,1000),detail);
  assert.deepEqual(accrualJournalDetails({...item,costCenterAllocations:[]},[],1000),[]);
  assert.equal(costCenterAllocationLabel(item),'2003000100 (60%), 2003000200 (40%)');
});
test('largest-remainder rounding never loses a rupiah or creates zero rows',()=>{
 const rows=[{costCenter:'1',basisPoints:3333},{costCenter:'2',basisPoints:3333},{costCenter:'3',basisPoints:3334}];
 for(let n=0;n<1000;n++){
  const result=accrualJournalDetails({...item,costCenterAllocations:rows},[],n+0.4);
  assert.equal(result.reduce((s,r)=>s+r.amount,0),n);
  assert.ok(result.every(r=>r.amount>0));
 }
 assert.equal(accrualJournalDetails(item,[],1234567890123).reduce((s,r)=>s+r.amount,0),1234567890123);
 assert.throws(()=>accrualJournalDetails(item,[],Infinity));
});
