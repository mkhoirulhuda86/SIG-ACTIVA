import test from 'node:test';
import assert from 'node:assert/strict';
import type { ComparedNode } from '../analysis/types';
import type { MaterialityNode } from '../materiality/types';
import { explainTrendDrivers, trendHoverNotes } from './trend-suggestion';
import { generateCommentary } from './generator';

const node=(key:string,nodeType:ComparedNode['nodeType'],change:string,children:MaterialityNode[]=[],status:MaterialityNode['materialityStatus']='REQUIRES_EXPLANATION'):MaterialityNode=>({
  id:1, key, label:key, code:key, nodeType, order:1, currentAmount:change, comparisonAmount:'0.00', varianceAmount:change,
  variancePercent:null,variancePercentStatus:'NM',contribution:null,contributionStatus:'NOT_APPLICABLE',contributionBasis:null,
  materialityStatus:status,ruleId:null,ruleScope:null,criteria:{amount:'NOT_CONFIGURED',percent:'NOT_CONFIGURED'},
  thresholds:{amount:null,percent:null,operator:null},children,
});
test('a net increase distinguishes actual primary GLs, an offset, and the exact residual',()=>{
  const result=explainTrendDrivers(node('Biaya','NATURE','20.00',[
    node('6001','COA','130.00'),node('6002','COA','-100.00'),node('6003','COA','-10.00'),
  ]));
  assert.deepEqual(result.primary.map(x=>[x.code,x.amount]),[['6001','130.00']]);
  assert.deepEqual(result.offsets.map(x=>[x.code,x.amount]),[['6002','-100.00']]);
  assert.equal(result.remainder,'-10.00');
  assert.equal(result.reconciled,true);
});
test('a decrease retains the REAL GL number and distinguishes a non-GL formula',()=>{
  const result=explainTrendDrivers(node('Biaya','NATURE','-70.00',[node('6101','COA','-100.00'),node('Alokasi','CALCULATED_ITEM','30.00')]));
  assert.equal(result.primary[0].code,'6101');
  assert.equal(result.offsets[0].code,null);
  assert.equal(result.remainder,'0.00');
  assert.equal(explainTrendDrivers(node('Biaya','NATURE','9.00',[node('6101','COA','7.00')])).reconciled,false);
  assert.equal(explainTrendDrivers(node('Biaya','NATURE','9.00')).hasDetails,false);
});
test('a saved user reason wins over a suggestion for the same item; filters keep basis and group',()=>{
  const base=node('GHOPO','ANALYSIS_BASIS','50.00',[
    node('HPP','COST_GROUP','40.00',[node('A','NATURE','30.00'),node('B','NATURE','10.00',[],'NOT_CONFIGURED')]),
    node('ADUM','COST_GROUP','10.00',[node('C','NATURE','10.00',[],'NORMAL')]),
  ]);
  const deriv=node('DERIV','ANALYSIS_BASIS','80.00',[node('HPP','COST_GROUP','80.00',[node('D','NATURE','80.00')])]);
  const result=trendHoverNotes(node('7000','COMPANY','130.00',[base,deriv]),'GHOPO',new Map([['A','Dikoreksi user']]));
  assert.deepEqual(result.HPP.map(x=>x.key),['A','B']);
  assert.equal(result.HPP[0].reason,'Dikoreksi user');
  assert.equal(result.HPP[0].suggestion,undefined);
  assert.equal(result.HPP[1].suggestion?.material,false);
  assert.deepEqual(result.ADUM,[]);
});
test('negative comparison becoming zero is an increase, not a decrease',()=>{
  const compared={...node('Biaya','NATURE','30.00'),currentAmount:'0.00',comparisonAmount:'-30.00'};
  assert.match(generateCommentary(compared,'MOM','Agu vs Jul','test')!.text,/naik menjadi nol/);
});
