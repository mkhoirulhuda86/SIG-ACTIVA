import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeFollowUp} from '../lib/balance-monitoring/follow-up.mjs';
const note={category:'Trade Payable - Third parties',pic:'Accounting',reasonLo:'A',actionLo:'B',reasonAb:'C',actionAb:'D',revision:null};
test('follow-up is category notes only; cannot override movement',()=>{const v=normalizeFollowUp({...note,state:'CLOSED',amount:0});assert.deepEqual(v,note);assert.throws(()=>normalizeFollowUp({...note,category:'TOTAL'}));assert.throws(()=>normalizeFollowUp({...note,revision:0}));assert.throws(()=>normalizeFollowUp({...note,reasonLo:'x'.repeat(2001)}));});
