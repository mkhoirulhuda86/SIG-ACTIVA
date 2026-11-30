import test from 'node:test';import assert from 'node:assert/strict';import {validateManifest,reconcile} from '../lib/balance-monitoring/manifest.mjs';
const expected={AP:2},total=[{sheet:'AP',currency:'IDR',count:2,signed:'-100.01',gross:'200.01'}];
test('exact reconciliation accepts equivalent decimal representation',()=>assert.equal(reconcile(expected,total,[{...total[0],signed:'-100.010000000000',gross:'200.010000000000'}]),true));
test('detect wrong sign, gross, count, extra currency, missing sheet or duplicate',()=>{for(const patch of [{signed:'100.01'},{gross:'200.02'},{count:1},{currency:'USD'},{sheet:'AR'}])assert.equal(reconcile(expected,total,[{...total[0],...patch}]),false);assert.throws(()=>validateManifest(expected,[...total,...total]));});
test('reject count-only manifests and invalid gross',()=>{assert.throws(()=>validateManifest(expected,[]));assert.throws(()=>validateManifest(expected,[{...total[0],gross:'-200'}]));});
