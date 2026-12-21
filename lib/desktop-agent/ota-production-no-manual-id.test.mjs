import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOtaListing,otaCanQueue} from '../../app/admin/desktop-agents/productionOtaView.mjs';
const id='10000000-0000-4000-8000-000000000001', packageId='10000000-0000-4000-8000-000000000002';
const base={id,state:'IDLE',eligible:true,installedVersion:'1.0.8',availableRelease:null};
test('a vetted catalog candidate can be offered without user-entered IDs',()=>{
 const d=parseOtaListing({device:{...base,candidateRelease:{id:packageId,version:'1.0.9'}}});
 assert.equal(d.candidateRelease.version,'1.0.9');
 assert.equal(otaCanQueue(d),true);
 assert.equal(otaCanQueue({...d,eligible:false}),false);
 assert.equal(otaCanQueue({...d,state:'INSTALLING'}),false);
});
test('update panel rejects malformed versions and IDs',()=>{
 for(const candidateRelease of [{id:'not-a-release',version:'2.0.0'},{id:packageId,version:'<script>'}]){
  assert.equal(parseOtaListing({device:{...base,candidateRelease}}),null);
 }
 assert.equal(otaCanQueue(parseOtaListing({device:base})),false);
});
