import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReport, readFilters } from './report';
import { compareAmounts, compareRows, commonPlantWindow, costSeries, limitCostWindow } from './analysis';

const report=buildReport({periods:[],lines:[
 {period:'2026-10',account:'62110005',accountName:'Batu bara',plant:'7303',plantName:'Tuban 2',group:'Bahan Bakar',costType:'VAR',cents:800000},
 {period:'2026-11',account:'62110005',accountName:'Batu bara',plant:'7303',plantName:'Tuban 2',group:'Bahan Bakar',costType:'VAR',cents:1200000},
 {period:'2026-10',account:'62110005',accountName:'Batu bara',plant:'7304',plantName:'Tuban 3',group:'Bahan Bakar',costType:'VAR',cents:600000},
 {period:'2026-11',account:'62210004',accountName:'Listrik',plant:'7303',plantName:'Tuban 2',group:'Listrik',costType:'VAR',cents:0},
]},readFilters(new URLSearchParams('from=2026-10&to=2026-12')));

test('same totals flow into the three trend dimensions and keep missing months distinct',()=>{
 for(const mode of ['group','account','plant'] as const) {
   const series=costSeries(report.rows,mode);
   assert.equal(series.reduce((n,s)=>n+s.total,0),report.total);
   assert(series.every(s=>s.monthly['2026-12']===undefined));
 }
 assert.equal(costSeries(report.rows,'account').find(a=>a.id==='62210004')?.monthly['2026-11'],0);
});
test('plant comparison totals use only common months without inventing a zero',()=>{
 const [a,b]=costSeries(report.rows,'plant');
 const months=commonPlantWindow(a,b,report.months);
 assert.deepEqual(months,['2026-10']);
 const split=(id:string)=>costSeries(limitCostWindow(report.rows.filter(r=>r.plant===id),months),'group');
 assert.deepEqual(compareRows(split(a.id),split(b.id)).map(({base,current,delta,pct})=>({base,current,delta,pct})),[{base:800000,current:600000,delta:-200000,pct:-0.25}]);
});
test('compare arbitrary months on the same dimension, including true zero and unmatched rows',()=>{
 const by=costSeries(report.rows,'group');
 const rows=compareRows(by,by,'2026-10','2026-11');
 assert.equal(rows[0].label,'Bahan Bakar');
 assert.equal(rows[0].delta,-200000);
 assert.equal(rows[1].base,undefined);
 assert.equal(rows[1].current,0);
 assert.equal(rows[1].delta,undefined);
 assert.deepEqual(compareAmounts(0,20),{base:0,current:20,delta:20,pct:undefined});
});