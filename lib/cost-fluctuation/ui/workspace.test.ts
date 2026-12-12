import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWaterfall, parseAccountEvidenceKey, readWorkspaceContext, trailingMonths, comparisonBarScale, workspaceHref } from './workspace';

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


test('paired bars use a shared scale with the comparison as a shadow',()=>{
  assert.deepEqual(comparisonBarScale([
    {current:'200000000000.00',previous:'190000000000.00'},
    {current:'100000000000.00',previous:'120000000000.00'},
    {current:'0.00',previous:'0.00'},
  ]),{baseline:0,rows:[
    {current:{left:0,width:100},previous:{left:0,width:95}},
    {current:{left:0,width:50},previous:{left:0,width:60}},
    {current:{left:0,width:0},previous:{left:0,width:0}},
  ]});
});

test('paired bar geometry handles negative values and empty data',()=>{
  assert.deepEqual(comparisonBarScale([{current:'-10.50',previous:'31.50'}]),{baseline:25,rows:[
    {current:{left:0,width:25},previous:{left:25,width:75}},
  ]});
  assert.deepEqual(comparisonBarScale([]),{baseline:0,rows:[]});
});
