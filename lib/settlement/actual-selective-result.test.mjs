import assert from 'node:assert/strict';
import test from 'node:test';
import {actualSummary,settlementSuccessCount} from './actual-result.ts';

const scope={company:'7000',year:2026,period:12};
const input=(status,orders,orderSummary,extra={})=>({...scope,mode:'ACTUAL_RUN',status,orders,orderSummary,...extra});
const order=(data={})=>({candidateCount:4,successfulCount:1,skippedTestOrders:['101'],
  failedPostingOrders:['102'],unresolvedCount:1,...data});

test('selective result separates candidates, exclusions, failed posting, and verified successes',()=>{
 const result=actualSummary(scope,input('ACTUAL_EXCEPTION',3,order({rawEvidence:'not exposed'}),{processedOrders:1,evidence:'discarded'}),3);
 assert.deepEqual(result.orderSummary,{candidateCount:4,successfulCount:1,
  skippedTestOrders:['000000000101'],failedPostingOrders:['000000000102'],unresolvedCount:1});
 assert.equal(result.orders,3);
 assert.equal(result.processedOrders,1);
 assert.equal(result.executed,true);
 assert.equal(result.evidence,undefined);
 assert.equal(settlementSuccessCount(result,3),1);
});

test('explicit clean actual completion counts admitted orders; ambiguity never infers success',()=>{
 const result=actualSummary(scope,input('ACTUAL_COMPLETED',3,order({
  successfulCount:null,failedPostingOrders:[],unresolvedCount:null,
 }),{processedOrders:null}),3);
 assert.equal(result.processedOrders,3);
 assert.equal(result.orderSummary.successfulCount,3);
 assert.equal(result.orderSummary.unresolvedCount,0);
 assert.equal(settlementSuccessCount(result,3),3);
 const historical=input('ACTUAL_COMPLETED',3,order({successfulCount:null,failedPostingOrders:[],unresolvedCount:null}),{processedOrders:null,executed:true});
 assert.equal(settlementSuccessCount(historical,3),3);
 assert.equal(settlementSuccessCount(historical,2),null);
 assert.equal(settlementSuccessCount({...historical,executed:false},3),null);
 assert.equal(settlementSuccessCount({...historical,status:'ACTUAL_EXCEPTION'},3),null);
 const legacy=actualSummary(scope,input('ACTUAL_COMPLETED',3,undefined),3);
 assert.equal(legacy.processedOrders,3);
 assert.equal(actualSummary(scope,input('ACTUAL_COMPLETED',3,undefined,{processedOrders:4}),3).processedOrders,null);
 assert.equal(actualSummary(scope,input('ACTUAL_COMPLETED',3,undefined,{processedOrders:-1}),3).processedOrders,null);
 assert.equal(legacy.orderSummary,undefined);
 assert.equal(actualSummary(scope,input('ACTUAL_EXCEPTION',3,undefined),3).processedOrders,null);
});

test('all skipped or held on ambiguity are terminal results with no permit or posting',()=>{
 const both=order({candidateCount:2,successfulCount:0,skippedTestOrders:['101','102'],failedPostingOrders:[],unresolvedCount:0});
 const all=actualSummary(scope,input('TEST_ALL_SKIPPED',0,both),null);
 assert.equal(all.executed,false);
 assert.equal(all.orders,0);
 assert.equal(all.processedOrders,0);
 assert.equal(all.orderSummary.skippedTestOrders.length,2);
 const held=actualSummary(scope,input('HELD',0,{...both,skippedTestOrders:['101'],unresolvedCount:1}),null);
 assert.equal(held.executed,false);
 assert.equal(held.orderSummary.unresolvedCount,1);
 assert.throws(()=>actualSummary(scope,input('TEST_ALL_SKIPPED',0,both),1));
 assert.throws(()=>actualSummary(scope,input('TEST_ALL_SKIPPED',0,undefined),null));
 assert.throws(()=>actualSummary(scope,input('TEST_ALL_SKIPPED',0,{...both,unresolvedCount:1}),null));
 assert.throws(()=>actualSummary(scope,input('HELD',0,both),null));
 assert.throws(()=>actualSummary(scope,input('HELD',0,{...both,failedPostingOrders:['105']}),null));
});

test('malformed, duplicate, out-of-scope, or contradictory summaries fail closed',()=>{
 const cases=[
  {skippedTestOrders:['101','000000000101']},
  {failedPostingOrders:['000000000101']},
  {failedPostingOrders:['000000000000']},
  {failedPostingOrders:[102]},
  {failedPostingOrders:['0000000000102']},
  {candidateCount:5},
  {candidateCount:2147483648},
  {successfulCount:3},
  {successfulCount:1.5},
  {successfulCount:null},
  {unresolvedCount:null},
  {skippedTestOrders:'101'},
  {skippedTestOrders:Array.from({length:500},(_,i)=>String(1000+i))},
 ];
 for(const invalid of cases)assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order(invalid)),3),
  /Invalid selective Settlement summary/);
 assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order(),{processedOrders:2}),3),/Conflicting/);
 assert.throws(()=>actualSummary(scope,input('ACTUAL_COMPLETED',3,order()),3));
 assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order()),null));
 assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order()),2));
 assert.throws(()=>actualSummary(scope,input('ACTUAL_UNVERIFIED',3,order()),3));
 assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order(),{mode:'TEST_RUN'}),3));
 assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order(),{company:'2000'}),3));
});

test('GL evidence only follows the verified order and phase, preserving SAP formatting',()=>{
 const gl=[
  {order:'101',phase:'TEST_RUN',glAccounts:['0000600123','611111']},
  {order:'000000000102',phase:'POSTING',glAccounts:[]},
 ];
 const result=actualSummary(scope,input('ACTUAL_EXCEPTION',3,order({errorAccounts:gl})),3);
 assert.deepEqual(result.orderSummary.errorAccounts,[
  {...gl[0],order:'000000000101'},gl[1],
 ]);
 assert.equal(actualSummary(scope,input('ACTUAL_EXCEPTION',3,order()),3).orderSummary.errorAccounts,undefined);
});

test('extra, mismatched, repeated and nonnumeric GL entries fail closed',()=>{
 const exact={order:'101',phase:'TEST_RUN',glAccounts:['600123']};
 const invalid=[
   null,
   [{...exact,order:'555'}],
   [{...exact,phase:'POSTING'}],
   [exact,{...exact,order:'000000000101'}],
   [{...exact,glAccounts:['600123','0000600123']}],
   [{...exact,glAccounts:['0000']}],
   [{...exact,glAccounts:[600123]}],
   [{...exact,glAccounts:['60012300000']}],
   [{...exact,glAccounts:['GL 600123']}],
   [{...exact,glAccounts:Array.from({length:9},(_,i)=>String(500001+i))}],
 ];
 for(const errorAccounts of invalid)assert.throws(()=>actualSummary(scope,input('ACTUAL_EXCEPTION',3,order({errorAccounts})),3),
  /Invalid Settlement GL evidence/);
});
