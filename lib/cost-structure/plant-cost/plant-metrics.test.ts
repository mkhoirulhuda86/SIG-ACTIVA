import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReport, readFilters, type PlantDataset } from './report';
import { allPlantSeries, drillRows, type Metric } from './plant-metrics';
import { compareAmounts } from './analysis';
import { plantDemoReport } from './demo';

const rows:PlantDataset['lines']=[
  {plant:'7303',plantName:'Tuban 2',account:'62110005',accountName:'Batu bara',group:'Bahan Bakar',costType:'VAR',period:'2026-10',cents:90},
  {plant:'7303',plantName:'Tuban 2',account:'62110005',accountName:'Batu bara',group:'Bahan Bakar',costType:'VAR',period:'2026-11',cents:100},
  {plant:'7303',plantName:'Tuban 2',account:'63110001',accountName:'Gaji',group:'Tenaga Kerja',costType:'FIXED',period:'2026-11',cents:25},
  {plant:'7304',plantName:'Tuban 3',account:'62110005',accountName:'Batu bara',group:'Bahan Bakar',costType:'VAR',period:'2026-11',cents:0},
  {plant:'7415',plantName:'Cigading Packer',account:'63110001',accountName:'Gaji',group:'Tenaga Kerja',costType:'FIXED',period:'2026-11',cents:7},
];
const filters=readFilters(new URLSearchParams('from=2026-10&to=2026-12'));
const report=buildReport({periods:[],lines:rows},filters);
test('all plant series survive metric selection, with explicit zero and missing data distinct',()=>{
 const variable=allPlantSeries(report,{kind:'variable'});
 assert.deepEqual(variable.map(x=>x.id),['7303','7304','7415']);
 assert.equal(variable[0].monthly['2026-11'],100);
 assert.equal(variable[1].monthly['2026-11'],0);
 assert.equal(variable[2].monthly['2026-11'],undefined);
 assert(variable.every(p=>p.monthly['2026-12']===undefined));
 assert.equal(allPlantSeries(report,{kind:'fixed'})[0].monthly['2026-11'],25);
 assert.equal(allPlantSeries(report,{kind:'total'})[0].monthly['2026-11'],125);
});
test('selected group and account chart totals reconcile to clickable drill scope',()=>{
 for(const metric of [{kind:'group',id:JSON.stringify(['VAR','Bahan Bakar'])},{kind:'account',id:'62110005'}] as Metric[]){
  const s=allPlantSeries(report,metric).find(x=>x.id==='7303')!;
  const details=drillRows(report,{plant:'7303',period:'2026-11',metric});
  assert.equal(s.monthly['2026-11'],details.reduce((n,x)=>n+x.total,0));
  assert.equal(details.length,1);
 }
});
test('one combined plant-period comparison permits same plant and real zero',()=>{
 const metric={kind:'variable'} as const;
 const amount=(plant:string,period:string)=>{const r=drillRows(report,{plant,period,metric});return r.length?r.reduce((n,row)=>n+row.total,0):undefined;};
 assert.equal(compareAmounts(amount('7303','2026-10'),amount('7303','2026-11')).delta,10);
 assert.equal(compareAmounts(amount('7303','2026-10'),amount('7304','2026-11')).delta,-90);
 assert.equal(compareAmounts(amount('7303','2026-10'),amount('7304','2026-12')).delta,undefined);
});
test('preview renders every one of 17 simulated plants across all cost modes',()=>{
 const demo=plantDemoReport(filters);
 for(const metric of [{kind:'total'},{kind:'fixed'},{kind:'variable'},{kind:'account',id:'62110005'},{kind:'group',id:JSON.stringify(['VAR','Bahan Bakar'])}] as Metric[])
  assert.equal(allPlantSeries(demo,metric).length,17);
});