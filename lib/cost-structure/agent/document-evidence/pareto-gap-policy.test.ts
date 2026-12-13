import assert from 'node:assert/strict';
import test from 'node:test';
import { selectGapDrivers, wantsJournal } from './pareto-gap-policy';

test('uses signed movement and requires an offset when an increase overshoots the actual gap', () => {
  const result=selectGapDrivers(BigInt(100),[{key:'offset',delta:BigInt(-70)},{key:'primary',delta:BigInt(170)}]);
  assert.deepEqual(result.picked.map(row=>row.key),['primary','offset']);
  assert.equal(result.residual,BigInt(0));
  assert.equal(result.meetsTarget,true);
});

test('journal level needs the next item when the first reaches 69% only', () => {
  const result=selectGapDrivers(BigInt(100),[{key:'first',delta:BigInt(69)},{key:'second',delta:BigInt(22)},{key:'third',delta:BigInt(9)}]);
  assert.deepEqual(result.picked.map(row=>row.key),['first','second']);
  assert.equal(result.coverageBasisPoints,9100);
});

test('mandatory review survives a zero movement and never invents a percentage', () => {
  const result=selectGapDrivers(BigInt(0),[{key:'tax',delta:BigInt(0),mandatory:true},{key:'offset',delta:BigInt(-2)},{key:'increase',delta:BigInt(2)}]);
  assert.deepEqual(result.picked.map(row=>row.key),['tax']);
  assert.equal(result.coverageBasisPoints,null);
  assert.equal(result.meetsTarget,false);
  assert.throws(()=>selectGapDrivers(BigInt(1),[{key:'dup',delta:BigInt(1)},{key:'dup',delta:BigInt(1)}]),/DUPLICATE_GAP_DRIVER/);
});

test('requires general/admin and taxes/insurance journals across groups', () => {
  for (const group of ['HPP','ADUM','PASAR'] as const) {
    for (const nature of group==='HPP'?['H11','H13']:['N07','N09']) assert.equal(wantsJournal(group,nature,false),true);
  }
  assert.equal(wantsJournal('HPP','H06',true),false);
  assert.equal(wantsJournal('PASAR','OA',true),true);
  assert.equal(wantsJournal('ADUM','N05',true),true);
});
