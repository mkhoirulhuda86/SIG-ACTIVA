import test from 'node:test';
import assert from 'node:assert/strict';
import type {DesktopMaster} from './desktop-workbook';
import {appendTb7000FormAdjustment,tb7000FormAdjustmentTargets} from './tb7000-form-adjustment';
const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:9};
const master:DesktopMaster={scope,revision:1,coaDirectory:[],mappings:[],adjustments:[],natures:[
 {costGroupId:2,natureId:3,groupCode:'HPP',natureCode:'H01',groupLabel:'Group biaya',natureLabel:'Detail biaya',calculationType:'MAPPED',active:true,ruleCode:null},
 {costGroupId:2,natureId:4,groupCode:'HPP',natureCode:'H04',calculationType:'FORMULA',active:true,ruleCode:'COAL'},
 {costGroupId:2,natureId:5,groupCode:'HPP',natureCode:'H02',calculationType:'MAPPED',active:false,ruleCode:null},
 {costGroupId:6,natureId:7,groupCode:'ADUM',natureCode:'N01',calculationType:'MAPPED',active:true,ruleCode:null},
]};
const form={groupId:2,natureId:3,amount:'-5,25',reason:'Valid job reason',reference:'Sample support material'};
test('same-period approved target list excludes inactive and calculated subgroups',()=>{
 assert.deepEqual(tb7000FormAdjustmentTargets(master),[
  {groupId:2,natureId:3,groupName:'Group biaya',natureName:'Detail biaya'},
  {groupId:6,natureId:7,groupName:'ADUM',natureName:'N01'},
 ]);
 assert.deepEqual(tb7000FormAdjustmentTargets({...master,scope:{...scope,companyCode:'2000'}}),[]);
});
test('signed input adds only a job-local adjustment with its explicit provenance and HPP basis effect',()=>{
 const adjusted=appendTb7000FormAdjustment(master,form);
 assert.equal(master.adjustments.length,0);
 assert.equal(adjusted.adjustments[0].impactKind,'HPP_BASIS_AND_NATURE');
 assert.equal(adjusted.adjustments[0].amount,'-5.25');
 assert.match(adjusted.adjustments[0].reason,/^Input form TB:/);
 assert.equal(appendTb7000FormAdjustment(adjusted,{...form,groupId:6,natureId:7,amount:'12'}).adjustments[1].impactKind,'NATURE');
 assert.equal(appendTb7000FormAdjustment(master,undefined),master);
});
test('reject forged cross-group identifiers, calculated targets, zero, grouping and formula-like references',()=>{
 for(const rejected of [{...form,groupId:6},{...form,natureId:4},{...form,natureId:5},{...form,amount:'-0.00'},
     {...form,amount:'1.234,56'},{...form,amount:'1e5'},{...form,reference:'=1+1xx'},{...form,reason:'bad\nline'},
     {...form,other:true}])assert.throws(()=>appendTb7000FormAdjustment(master,rejected));
});
