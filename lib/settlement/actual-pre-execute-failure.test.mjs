import test from 'node:test';
import assert from 'node:assert/strict';
import { actualSummary } from './actual-result.ts';

const manifest='a'.repeat(64);
const reason='LOCAL_POSTING_PERMIT_READ_FAILED';
for(const company of ['2000','7000']){
 const scope={company,year:2026,period:12};
 const base={...scope,mode:'ACTUAL_RUN',orders:2};
 const report={...base,status:'PRE_EXECUTE_FAILED',permitManifest:manifest,reason};
 test(company+' only accepts the explicit before-Execute failure for its granted manifest',()=>{
   assert.deepEqual(actualSummary(scope,report,2,manifest),{
     ...scope,status:'PRE_EXECUTE_FAILED',orders:2,processedOrders:null,reason,executed:false,
   });
   for(const changed of [{permitManifest:'b'.repeat(64)},{reason:'OTHER'},{orders:1},{processedOrders:1}]){
     assert.throws(()=>actualSummary(scope,{...report,...changed},2,manifest),/pre-execute failure evidence/);
   }
   assert.throws(()=>actualSummary(scope,report,null,null),/pre-execute failure evidence/);
   assert.throws(()=>actualSummary(scope,report,2,null),/pre-execute failure evidence/);
 });
 test(company+' does not turn an uncertain outcome or generic hold into a safe failure',()=>{
   assert.equal(actualSummary(scope,{...base,status:'ACTUAL_UNVERIFIED'},2,manifest).executed,null);
   assert.throws(()=>actualSummary(scope,{...base,status:'HELD'},2,manifest),/Actual state mismatch/);
 });
}
