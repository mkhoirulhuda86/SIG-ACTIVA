import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aggregateOiExp,compareOiExp,postingPeriod} from './sap-dry-run.mjs';
const scope={periods:['2026.03'],accounts:['62301001','62301002','62301003'],companies:['2000','7000'],currency:'IDR'};
const base={accountCode:'62301001',postingDate:'2026-03-31',companyCode:'2000',currency:'IDR',documentNumber:'0000000010'};
const row=(amount,overrides={})=>({...base,amount,...overrides});
const agg=(...rows)=>aggregateOiExp(rows,scope);
test('keeps signs, genuine zero and same-document detail multiplicity',()=>{
 const groups=agg(row('-10'),row('5'),row('5'),row('0',{accountCode:'62301002'}));
 assert.deepEqual([...groups.values()].map(x=>[x.amount,x.rows]),[[0,3],[0,1]]);
});
test('rejects wrong company, period, account, currency or document',()=>{
 for(const key of [{companyCode:'7900'},{postingDate:'2026-04-01'},{accountCode:'99999999'},{currency:'USD'},{documentNumber:''}])assert.throws(()=>agg(row(10,key)));
});
test('ignores Document Date and uses Posting Date, with calendar validation',()=>{
 assert.equal(postingPeriod('2024-02-29'),'2024.02');
 assert.throws(()=>postingPeriod('2026-02-29'));
 assert.equal([...agg(row(9,{documentDate:'2026-02-01'})).values()][0].periode,'2026.03');
});
test('fails closed on formatted, blank, decimal or overflow amounts',()=>{
 for(const a of ['1.240,00','1,240','',null,'1e4','0.1',0.1,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>agg(row(a)));
 assert.throws(()=>agg(row(Number.MAX_SAFE_INTEGER),row(1)));
});
test('empty report and duplicate scope are blocked',()=>{
 assert.throws(()=>agg());
 assert.throws(()=>aggregateOiExp([row(1)],{...scope,companies:['2000','2000']}));
});
test('missing is not zero and difference stays separate from new data',()=>{
 const groups=agg(row(0),row(10,{accountCode:'62301002'}));
 const compare=reference=>compareOiExp(groups,reference,scope);
 const ref=(accountCode,amount)=>({accountCode,periode:'2026.03',amount});
 assert.deepEqual(compare([ref('62301001',1),ref('62301003',0)]),{same:0,changed:1,missing:1,new:1,absentBoth:0});
 assert.deepEqual(compare([ref('62301001',0),ref('62301002',10)]),{same:2,changed:0,missing:0,new:0,absentBoth:1});
 assert.throws(()=>compare([ref('62301001',0),ref('62301001',0)]));
});
