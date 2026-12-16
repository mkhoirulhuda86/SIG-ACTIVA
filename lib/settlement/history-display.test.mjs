import test from 'node:test';
import assert from 'node:assert/strict';
import {settlementHistoryClearCutoff,settlementHistoryIsVisible} from './history-display.mjs';
const early='2026-12-16T02:00:00Z', late='2026-12-16T02:20:00Z';
const row=(status,updatedAt=early,result)=>({status,updatedAt,result});
test('clear hides closed jobs only and leaves queue/unverified/unknown visible',()=>{
 const before=settlementHistoryClearCutoff([row('DONE'),row('QUEUED',late),row('UNVERIFIED',late)],0);
 assert.equal(before,Date.parse(early));
 for(const status of ['QUEUED','RUNNING','POSTING','UNVERIFIED','NEW_STATUS'])assert.equal(settlementHistoryIsVisible(row(status),before),true,status);
 for(const status of ['DONE','EXPIRED'])assert.equal(settlementHistoryIsVisible(row(status),before),false,status);
 assert.equal(settlementHistoryIsVisible(row('DONE',early,{status:'ACTUAL_UNVERIFIED'}),before),true);
 assert.equal(settlementHistoryIsVisible(row('DONE','invalid'),before),true);
});
test('a job completed after clearing remains visible, even when created earlier',()=>{
 const before=Date.parse(early);
 assert.equal(settlementHistoryIsVisible({...row('DONE',late),createdAt:early},before),true);
 assert.equal(settlementHistoryClearCutoff([row('DONE')],before),before);
});
