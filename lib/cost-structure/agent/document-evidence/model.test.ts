import assert from 'node:assert/strict';
import test from 'node:test';
import { decimal } from '../../../cost-fluctuation/analysis/math';
import type { MaterialityRuleValue } from '../../../cost-fluctuation/materiality/types';
import { bridgePriceVolume, compactSapDocumentEvidence, type SapEvidenceLine, type SapEvidenceReceipt } from './collector-model';
import { evidencePlan, reconcileAgentEvidence, type EvidenceGlBalance, type EvidencePlan } from './model';

const amount=(gl:string,amount:string,groupId=1):EvidenceGlBalance=>({gl,groupId,group:groupId===1?'HPP':'ADUM',amount});
const at=new Date('2026-11-30T00:00:00Z');
const rule:MaterialityRuleValue={id:1,companyId:7,costGroupId:null,comparisonType:'MOM',amountThreshold:decimal(15),percentThreshold:null,operator:'OR',validFrom:at,validTo:null};
const config={companyId:7,companyCode:'7000' as const,current:{periodId:12,runId:61,uploadId:71,fiscalYear:2026,fiscalPeriod:11},
  previous:{periodId:11,runId:60,uploadId:70,fiscalYear:2026,fiscalPeriod:10},at,rules:[rule],
  currentAmounts:[amount('62110004','120.00'),amount('65110001','65.00'),amount('66110002','310.00')],
  previousAmounts:[amount('62110004','100.00'),amount('65110001','25.00'),amount('66110002','300.00')]};
const getPlan=()=>evidencePlan(config)!;
test('planners choose material GLs by absolute contribution, independent of row order',()=>{
  const plan=getPlan();
  assert.deepEqual(plan.accounts.map(x=>[x.gl,x.delta]),[['65110001','40.00'],['62110004','20.00']]);
  assert.deepEqual(evidencePlan({...config,currentAmounts:config.currentAmounts.slice().reverse()}),plan);
  assert.notEqual(evidencePlan({...config,previous:{...config.previous,runId:50}})?.key,plan.key);
  assert.deepEqual(evidencePlan({...config,rules:[]})?.accounts,[]);
  assert.equal(evidencePlan({...config,previous:{...config.previous,fiscalPeriod:9}}),null);
});
test('shared GL is not silently attributed to one group',()=>{
  const plan=evidencePlan({...config,currentAmounts:[...config.currentAmounts,amount('62110004','80.00',2)]})!;
  assert.deepEqual(plan.accounts.map(x=>x.gl),['65110001']);
});
const line=(gl:string,period:number,doc:string,amount:string,type='SA',reversalOf?:string):SapEvidenceLine=>({
  companyCode:'7000',gl,year:2026,period,document:doc,lineItem:'001',currency:'IDR',documentType:type,amount,reversalOf,
});
function makeReceipts(plan:EvidencePlan,lines:SapEvidenceLine[]):SapEvidenceReceipt[]{
  return plan.accounts.flatMap(({gl})=>[plan.current,plan.previous].map(p=>({companyCode:plan.companyCode,currency:'IDR',gl,
    year:p.fiscalYear,period:p.fiscalPeriod,rowCount:lines.filter(l=>l.gl===gl&&l.period===p.fiscalPeriod&&l.year===p.fiscalYear).length})));
}
const source=[
  line('62110004',10,'5000000001','100.00','KR'),
  line('62110004',11,'5000000002','140.00','KR'),
  line('62110004',11,'5000000003','-20.00','SA','5000000002'),
  line('65110001',10,'5000000004','25.00'),
  line('65110001',11,'5000000005','60.00'),
];
test('automatic evidence model classifies from document fields, and returns partial when the TB does not reconcile',()=>{
  const plan=getPlan();
  const out=compactSapDocumentEvidence(plan,source,makeReceipts(plan,source),new Map([['KR','INVOICE']]));
  const [partial,matched]=reconcileAgentEvidence(plan,out);
  assert.equal(partial.matched,false);
  assert.equal(partial.remainder,'5.00');
  assert.equal(matched.matched,true);
  assert.equal(matched.classificationMatched,true);
  assert.deepEqual(matched.classification,[{kind:'REVERSAL',delta:'-20.00'},{kind:'INVOICE',delta:'40.00'}]);
  assert.equal(partial.classification[0].kind,'OTHER');
  assert.equal(matched.references.length,3);
});
test('missing extraction receipts, duplicate rows, wrong company and excess documents fail closed',()=>{
  const plan=getPlan(), rcpt=makeReceipts(plan,source), mapping=new Map<never,never>();
  assert.throws(()=>compactSapDocumentEvidence(plan,source,rcpt.slice(1),mapping),/INCOMPLETE_SAP_RECEIPTS/);
  assert.throws(()=>compactSapDocumentEvidence(plan,[source[0],...source],rcpt,mapping),/DUPLICATE_SAP_LINE/);
  assert.throws(()=>compactSapDocumentEvidence(plan,[{...source[0],companyCode:'2000'},...source.slice(1)],rcpt,mapping),/SAP_SCOPE_OR_LAYOUT/);
  const result=compactSapDocumentEvidence(plan,source,rcpt,mapping);
  result[0].references.push(...result[0].references,...result[0].references);
  assert.throws(()=>reconcileAgentEvidence(plan,result),/INVALID_EVIDENCE/);
});
test('price and volume explain the net change with a separate TB residual and reject mismatched units',()=>{
  const old={quantity:'100',amount:'1000.00',unit:'TON',currency:'IDR'};
  const current={quantity:'120',amount:'1440.00',unit:'TON',currency:'IDR'};
  assert.deepEqual(bridgePriceVolume(old,current,'450.00'),{unit:'TON',beforePrice:'10.0000',afterPrice:'12.0000',volume:'200.00',price:'240.00',remainder:'10.00'});
  assert.equal(bridgePriceVolume(old,{...current,unit:'KG'},'450.00'),null);
  assert.equal(bridgePriceVolume({...old,quantity:'0'},current,'450.00'),null);
});
