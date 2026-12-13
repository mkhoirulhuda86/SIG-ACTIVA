import assert from 'node:assert/strict';
import test from 'node:test';
import { explainGapTree, gapCents, gapAmount } from './review';
test('shows signed offsets and retains a mandatory nature outside the Pareto selection',()=>{
 const result=explainGapTree([{group:'HPP',key:'h',label:'HPP',amount:'100.00',children:[
 {key:'fuel',code:'H06',label:'Bahan Bakar',amount:'105.00',children:[{key:'fuel-gl',code:'62110005',label:'GL',amount:'105.00',isAccount:true}]},
 {key:'tax',code:'H13',label:'Pajak dan Asuransi',amount:'-5.00',children:[{key:'tax-gl',code:'67610004',label:'GL',amount:'-5.00',isAccount:true}]},
 ]}])[0];
 assert.equal(result.coverage,10000);
 assert.deepEqual(result.natures.map(n=>[n.key,n.journalRequired,n.coverage]),[['tax',true,10000],['fuel',false,10000]]);
});
test('negative fractional cents remain signed when converting back to a financial string',()=>{
 assert.equal(gapAmount(gapCents('-0.02')),'-0.02');
 assert.throws(()=>gapCents('1.001'),/INVALID_GAP_AMOUNT/);
});
