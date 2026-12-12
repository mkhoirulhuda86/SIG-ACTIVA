import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWaterfall, parseAccountEvidenceKey, readWorkspaceContext, trailingMonths, waterfallChangeScale, workspaceHref } from './workspace';

const periods=[
  {id:7,companyCode:'7000',fiscalYear:2026,fiscalPeriod:11},
  {id:2,companyCode:'2000',fiscalYear:2026,fiscalPeriod:11},
  {id:1,companyCode:'2000',fiscalYear:2026,fiscalPeriod:10},
];
test('preserves company, period and comparison across destinations',()=>{
  const context=readWorkspaceContext({company:'2000',periodId:'1',comparison:'YTD'},periods);
  assert.equal(context.periodId,1);
  assert.equal(workspaceHref('/cost-fluctuation',context,{group:'basis:SI:group:2'}),'/cost-fluctuation?company=2000&periodId=1&comparison=YTD&group=basis%3ASI%3Agroup%3A2');
  assert.equal(readWorkspaceContext({company:'7000',periodId:'1',comparison:'invalid'},periods).periodId,7);
  assert.equal(readWorkspaceContext({periodId:'1'},periods).comparison,'MOM');
  assert.equal(readWorkspaceContext({company:'2000'},[]).periodId,undefined);
});
test('twelve-month timeline keeps each missing month position and crosses years',()=>{
  const months=trailingMonths({fiscalYear:2026,fiscalPeriod:2});
  assert.equal(months.length,12);
  assert.deepEqual(months[0],{fiscalYear:2025,fiscalPeriod:3});
  assert.deepEqual(months.at(-1),{fiscalYear:2026,fiscalPeriod:2});
});
test('waterfall reconciles exactly including offset and residual at large rupiah amounts',()=>{
  const result=buildWaterfall('9007199254740993.11','9007199254741000.11',[
    {key:'a',label:'GHoPO',variance:'8.99'},{key:'b',label:'DERIV',variance:'-2.01'},{key:'c',label:'ADUM',variance:'0.02'},
  ],1);
  assert.ok(result);
  assert.deepEqual(result.map(row=>[row.label,row.start,row.end]),[
    ['Pembanding','0.00','9007199254740993.11'],
    ['GHoPO','9007199254740993.11','9007199254741002.10'],
    ['Lainnya (2)','9007199254741002.10','9007199254741000.11'],
    ['Periode dipilih','0.00','9007199254741000.11'],
  ]);
  assert.equal(buildWaterfall('1.00','1.02',[{key:'a',label:'HPP',variance:'0.01'}]),null);
});
test('account evidence only accepts basis-qualified positive GL scope',()=>{
  assert.deepEqual(parseAccountEvidenceKey('basis:SI:group:2:nature:8:coa:45'),{companyCode:'2000',costGroupId:2,natureId:8,coaId:45});
  assert.equal(parseAccountEvidenceKey('basis:GHOPO:group:2147483648:nature:8:coa:45'),null);
  assert.equal(parseAccountEvidenceKey('basis:DERIV:group:2:nature:8:coa:45'),null);
  assert.equal(parseAccountEvidenceKey('basis:SI:group:2:nature:8:calculated:FORGED:45'),null);
});

test('2000 is always SI; company 7000 may choose combined, GHoPO or Derivatif',()=>{
  const si=readWorkspaceContext({company:'2000',basis:'DERIV'},periods);
  assert.equal(si.basis,'SI');
  const combined=readWorkspaceContext({company:'7000'},periods);
  assert.equal(combined.basis,'COMBINED');
  const separate=readWorkspaceContext({company:'7000',basis:'DERIV',comparison:'YOY'},periods);
  assert.equal(separate.basis,'DERIV');
  assert.equal(workspaceHref('/cost-fluctuation',separate),'/cost-fluctuation?company=7000&periodId=7&comparison=YOY&basis=DERIV');
  assert.equal(readWorkspaceContext({company:'7000',basis:'SI'},periods).basis,'COMBINED');
});


test('large synthetic GHoPO changes reconcile and are visible without plotting the absolute totals',()=>{
  const base='500000000000.00';
  const total='502000000000.00';
  const waterfall=buildWaterfall(base,total,[
    {key:'pasar',label:'PASAR',variance:'10000000000.00'},
    {key:'hpp',label:'HPP',variance:'-7400000000.00'},
    {key:'adum',label:'ADUM',variance:'-600000000.00'},
  ]);
  assert.ok(waterfall);
  const chart=waterfallChangeScale(base,waterfall.filter(row=>!row.total));
  assert.equal(chart.baseline,0);
  assert.deepEqual(chart.rows.map(row=>row.runningChange),['10000000000.00','2600000000.00','2000000000.00']);
  assert.equal(chart.rows[0].width,100);
  assert.ok(chart.rows[1].width>=74);
  assert.ok(chart.rows[2].width>5);
});

test('relative change scale supports negative excursions and avoids double precision loss',()=>{
  const base='9007199254740993.11';
  assert.deepEqual(waterfallChangeScale(base,[
    {start:base,end:'9007199254740993.09'},
    {start:'9007199254740993.09',end:'9007199254740993.12'},
  ]),{baseline:200/3,rows:[
    {left:0,width:200/3,runningChange:'-0.02'},
    {left:0,width:100,runningChange:'0.01'},
  ]});
  assert.deepEqual(waterfallChangeScale(base,[]),{baseline:50,rows:[]});
});
