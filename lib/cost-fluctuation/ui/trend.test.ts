import assert from 'node:assert/strict';
import test from 'node:test';
import { decimal, ZERO } from '../analysis/math';
import type { AnalysisBasisCode, AnalyticalSnapshot, SnapshotBasis } from '../analysis/types';
import { lineageKey } from '../commentary/context';
import { trendAmounts, trendMomKey, trendNotes } from './trend';
import { trendDriversByDirection } from './trend-display';

function snapshot(month:number, specs: [AnalysisBasisCode, string, number][], companyCode='7000'):AnalyticalSnapshot {
  const pieces:SnapshotBasis[]=specs.map(([basis,group,amount],i)=>{
    const key=`basis:${basis}:group:${group}`; const value=decimal(amount);
    return {key:`basis:${basis}`,basisCode:basis,code:basis,label:basis,id:null,order:i,amount:value,groups:[
      {key,code:group,label:group,id:i,order:i,amount:value,natures:[{key:`${key}:nature:1`,code:'N01',label:'Subbiaya',id:1,order:1,amount:value,items:[]}]},
    ]};
  });
  const bases:SnapshotBasis[]=[];
  for(const part of pieces) {
    const match=bases.find(item=>item.code===part.code);
    if(match) {match.groups.push(...part.groups);match.amount=match.amount.add(part.amount);}
    else bases.push(part);
  }
  return {companyCode,companyId:1,bases,amount:bases.reduce((sum,basis)=>sum.add(basis.amount),ZERO),
    lineage:[...new Set(bases.map(basis=>basis.basisCode))].map(basisCode=>({fiscalYear:2026,fiscalPeriod:month,periodId:month,runId:month*10,uploadId:month*100,ruleSetVersion:'TEST',basisCode}))};
}

test('trend reads canonical groups by basis, excludes HPP for SI, and shows missing Derivatif as a gap',()=>{
  const report=snapshot(2,[['GHOPO','HPP',100],['DERIV','HPP',16],['GHOPO','ADUM',20]]);
  assert.deepEqual(trendAmounts(report,'COMBINED'),{TOTAL:'136.00',HPP:'116.00',ADUM:'20.00',PASAR:null});
  assert.deepEqual(trendAmounts(report,'DERIV'),{TOTAL:'16.00',HPP:'16.00',ADUM:null,PASAR:null});
  const si=snapshot(2,[['SI','ADUM',90],['SI','PASAR',20]],'2000');
  assert.deepEqual(trendAmounts(si,'SI'),{TOTAL:'110.00',HPP:null,ADUM:'90.00',PASAR:'20.00'});
  assert.deepEqual(trendAmounts(si,'DERIV'),{TOTAL:null,HPP:null,ADUM:null,PASAR:null});
});

test('MoM trend uses the same lineage as Analisis Fluktuasi and invalidates notes when a version changes',()=>{
  const current=snapshot(2,[['GHOPO','HPP',130],['DERIV','HPP',12]]);
  const previous=snapshot(1,[['GHOPO','HPP',100]]);
  assert.equal(trendMomKey(current,previous,'COMBINED'),lineageKey('MOM',current.lineage,previous.lineage));
  assert.equal(trendMomKey(current,previous,'GHOPO'),trendMomKey(current,previous,'COMBINED'));
  assert.equal(trendMomKey(current,previous,'DERIV'),null);
  const old=trendMomKey(current,previous,'GHOPO');
  previous.lineage[0].uploadId+=1;
  assert.notEqual(trendMomKey(current,previous,'GHOPO'),old);
  assert.equal(trendMomKey(current,null,'GHOPO'),null);
});

test('notes rank signed changes by magnitude, keep basis and group scope, and omit blank or unknown rows',()=>{
  const current=snapshot(2,[['GHOPO','HPP',130],['GHOPO','PASAR',9],['DERIV','HPP',12]]);
  const previous=snapshot(1,[['GHOPO','HPP',100],['GHOPO','PASAR',25],['DERIV','HPP',13]]);
  const first='basis:GHOPO:group:HPP:nature:1',second='basis:GHOPO:group:PASAR:nature:1',third='basis:DERIV:group:HPP:nature:1';
  const saved=[{analysisKey:second,reason:'Koreksi tarif'},{analysisKey:third,reason:'Nota Derivatif'},{analysisKey:first,reason:'Kenaikan volume'},{analysisKey:'unknown',reason:'Tidak boleh tampil'}];
  const notes=trendNotes(current,previous,'COMBINED',saved);
  assert.deepEqual(notes.TOTAL.map(x=>[x.key,x.change]),[[first,'30.00'],[second,'-16.00'],[third,'-1.00']]);
  assert.deepEqual(notes.HPP.map(x=>x.key),[first,third]);
  assert.deepEqual(notes.PASAR.map(x=>x.key),[second]);
  assert.deepEqual(trendNotes(current,previous,'DERIV',saved).TOTAL.map(x=>x.key),[third]);
  assert.deepEqual(trendNotes(current,previous,'GHOPO',[{analysisKey:first,reason:'  '}]).TOTAL,[]);
});

test('trend headings reflect the signed GL even when the net movement is a decrease', () => {
  const decrease={code:'60000001',label:'Biaya A',amount:'-4300000000.00'};
  const increase={code:'60000002',label:'Biaya B',amount:'12000000.00'};
  const flat={code:'12345678',label:'Nol',amount:'0.00'};
  const flags={remainder:'0.00',material:false,reconciled:true,hasDetails:true};
  const expected={increases:[increase],decreases:[decrease]};
  assert.deepEqual(trendDriversByDirection({...flags,primary:[decrease,flat],offsets:[increase]}),expected);
  assert.deepEqual(trendDriversByDirection({...flags,primary:[increase],offsets:[decrease]}),expected);
});
