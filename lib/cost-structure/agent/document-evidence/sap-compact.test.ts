import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvidencePlan } from './model';
import { reconcileCompactJournal } from './sap-compact';
const plan:EvidencePlan={key:'x',version:1,companyCode:'7000',currency:'IDR',
 current:{periodId:2,runId:3,uploadId:4,fiscalYear:2026,fiscalPeriod:7},
 previous:{periodId:1,runId:2,uploadId:3,fiscalYear:2026,fiscalPeriod:6},
 accounts:[{gl:'60000001',group:'ADUM',groupId:1,before:'100.00',after:'200.00',delta:'100.00'}]};
const input={format:'SIG_FBL3N_JOURNAL_V1',accounts:[{gl:'60000001',status:'EXPORTED',before:'100.00',after:'200.00',
 beforeCount:2,afterCount:3,items:[{kind:'INVOICE',type:'KR',before:'20.00',after:'89.00'},
 {kind:'ACCRUAL',type:'SA',before:'40.00',after:'62.00'},{kind:'OTHER',type:'SA',before:'40.00',after:'49.00'}]}]};
test('real proof needs matched pinned balances and a net 70 percent with known items',()=>{
 const [x]=reconcileCompactJournal(plan,input);
 assert.equal(x.status,'VERIFIED_ITEMS');assert.equal(x.coverage,9100);assert.equal(x.remainder,'9.00');
 const unknown={...input,accounts:input.accounts.map(a=>({...a,items:a.items.map(i=>({...i,kind:'OTHER'}))}))};
 assert.equal(reconcileCompactJournal(plan,unknown)[0].status,'PARTIAL_ITEMS');
 const wrong={...plan,accounts:[{...plan.accounts[0],before:'101.00',after:'201.00'}]};
 assert.equal(reconcileCompactJournal(wrong,input)[0].status,'SCOPE_MISMATCH');
});
test('corrupt totals and raw identifiers cannot be accepted',()=>{
 const altered={...input,accounts:input.accounts.map(a=>({...a,after:'201.00'}))};
 assert.throws(()=>reconcileCompactJournal(plan,altered),/JOURNAL_TOTAL_MISMATCH/);
 const raw={...input,accounts:input.accounts.map(a=>({...a,vendor:'not allowed'}))};
 assert.throws(()=>reconcileCompactJournal(plan,raw),/JOURNAL_EXTRA_FIELDS/);
});
