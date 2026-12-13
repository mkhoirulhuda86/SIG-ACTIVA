import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeMadSummary, type MadExportReceipt, type MadExportScope } from './mad-summary';
const scope:MadExportScope={companyCode:'7000',gl:'62140001',fiscalYear:2026,fiscalPeriod:11,from:'2026-11-01',to:'2026-11-30',currency:'IDR'};
const row={companyCode:'7000',gl:'62140001',postingPeriod:11,postingDate:'2026-11-10',documentType:'SA',documentCurrency:'USD',localAmount:'100.00'};
const receipt:MadExportReceipt={scope,rowCount:2,verifiedFromSapResult:true,fiscalYearVerified:false,localCurrencyVerified:false};
test('MAD fallbacks remain observational, and document currency is never substituted for local currency',()=>{
  const result=normalizeMadSummary(scope,receipt,[row,{...row,localAmount:'-40.00'}]);
  assert.equal(result.status,'OBSERVED_ONLY');assert.equal(result.localCurrency,null);
  assert.equal(result.localAmount,'60.00');assert.equal(result.reversalLinkage,false);
  assert.deepEqual(result.documentTypes,[{code:'SA',rows:2,localAmount:'60.00'}]);
});
test('verified fiscal and currency controls only verify scope; the format has no document-line proof',()=>{
  const result=normalizeMadSummary(scope,{...receipt,fiscalYearVerified:true,localCurrencyVerified:true},[row,row]);
  assert.equal(result.status,'VERIFIED_SCOPE');assert.equal(result.localCurrency,'IDR');
  assert.equal(result.documentLineIdentity,false);assert.equal(result.localAmount,'200.00');
});
test('scope, count, verified no-data receipt, and export date must agree',()=>{
  assert.throws(()=>normalizeMadSummary(scope,receipt,[row]),/RECEIPT/);
  assert.throws(()=>normalizeMadSummary(scope,{...receipt,rowCount:1},[{...row,postingDate:'2026-11-31'}]),/LAYOUT/);
  assert.throws(()=>normalizeMadSummary(scope,{...receipt,rowCount:0,verifiedFromSapResult:false},[]),/RECEIPT/);
  assert.equal(normalizeMadSummary(scope,{...receipt,rowCount:0},[]).localAmount,'0.00');
});

test('item and header cues are jointly represented without sending free text or charging the row twice',()=>{
  const result=normalizeMadSummary(scope,receipt,[
    {...row,headerText:'Akrual angkutan - confidential vendor',itemText:'Reversal tagihan - user private'},
    {...row,headerText:'AKRUAL',itemText:'AKRUAL',localAmount:'-15.00'},
  ]);
  assert.equal(result.format,'FBL3N_MAD_SUMMARY_V2');
  assert.deepEqual(result.textExplanations.map(entry=>[entry.cues,entry.rows,entry.localAmount,entry.bothRows]),[
    [['REVERSAL_MENTION','ACCRUAL_MENTION','FREIGHT_MENTION','INVOICE_MENTION'],1,'100.00',1],
    [['ACCRUAL_MENTION'],1,'-15.00',1],
  ]);
  assert.equal(result.localAmount,'85.00');
  assert.doesNotMatch(JSON.stringify(result),/confidential vendor|user private/);
  assert.equal(result.reversalLinkage,false);
});
test('the clearing document is a candidate reference, not a reversal or an inferred year',()=>{
  const r=normalizeMadSummary(scope,receipt,[
    {...row,itemText:'Bukan reversal',clearingDocument:'1000000001'},
    {...row,headerText:'Reversal akrual',clearingDocument:'1000000002',clearingFiscalYear:2027,localAmount:'10.00'},
  ]);
  assert.deepEqual(r.textExplanations[0].cues,[]);
  assert.deepEqual(r.clearingReferences.map(ref=>[ref.reference,ref.fiscalYear,ref.kind]),[
    ['1000000001',null,'CLEARING_REFERENCE'],['1000000002',2027,'CLEARING_REFERENCE'],
  ]);
  assert.equal(r.reversalLinkage,false);
});
