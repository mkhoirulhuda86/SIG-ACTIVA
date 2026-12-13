import assert from 'node:assert/strict';
import test from 'node:test';
import type {DesktopMaster} from './desktop-workbook';
import {buildTb2000ResumeSnapshot,tb2000FormAdjustmentTargets} from './tb2000-form-resume';

const scope={companyCode:'2000' as const,fiscalYear:2026,fiscalPeriod:10};
const cap={scope,jobId:'12345678-abcd-1234-abcd-1234567890ab',sourceSha256:'a'.repeat(64),capturedAt:1};
const item={costGroupId:1,natureId:2,groupCode:'ADUM',natureCode:'N01',groupLabel:'Adum',natureLabel:'Tenaga Kerja',
  calculationType:'MAPPED',active:true} as DesktopMaster['natures'][number];
const master:DesktopMaster={scope,revision:1,coaDirectory:[],mappings:[],adjustments:[],natures:[item,
  {...item,natureId:3,active:false},{...item,natureId:4,groupCode:'HPP'},
  {...item,natureId:5,calculationType:'RESIDUAL'}]};
const adjustment={groupId:1,natureId:2,amount:'-123,45',reason:'Koreksi uji',reference:'CONTOH'};
const make=(body:Record<string,unknown>,capture=cap,m=master)=>buildTb2000ResumeSnapshot(capture,m,body,2,'b'.repeat(64));

test('2000 adjustment selects active mapped ADUM/PASAR only; preserves empty baseline',()=>{
  assert.deepEqual(tb2000FormAdjustmentTargets(master).map(x=>x.natureId),[2]);
  const out=make({jobAdjustment:adjustment});
  assert.equal(out.adjustments[0].amount,'-123.45');
  assert.equal(out.adjustments[0].impactKind,'NATURE');
  assert.equal(master.adjustments.length,0);
  assert.deepEqual(make({}).adjustments,[]);
  assert.ok(!Object.hasOwn(out,'prices')&&!Object.hasOwn(out,'giCorrection'));
  assert.notEqual(out.inputsSha256,make({jobAdjustment:{...adjustment,amount:'5'}}).inputsSha256);
  assert.notEqual(out.inputsSha256,make({jobAdjustment:adjustment},{...cap,sourceSha256:'c'.repeat(64)}).inputsSha256);
});
test('rejects cross-period, non-2000, malformed, unsupported or DMO/GI inputs',()=>{
  assert.throws(()=>make({dmo:[]}),/tanpa DMO/);
  assert.throws(()=>make({giRule:'x'}),/tanpa DMO/);
  assert.throws(()=>make({},cap,{...master,scope:{...scope,companyCode:'7000'}}),/periode/);
  assert.throws(()=>make({},cap,{...master,scope:{...scope,fiscalPeriod:11}}),/periode/);
  assert.throws(()=>make({jobAdjustment:{...adjustment,amount:'0'}}),/bukan nol/);
  for(const natureId of [3,4,5,6])assert.throws(()=>make({jobAdjustment:{...adjustment,natureId}}),/tidak tersedia/);
  assert.throws(()=>make({}, {...cap,sourceSha256:'NA'}),/periode/);
});
