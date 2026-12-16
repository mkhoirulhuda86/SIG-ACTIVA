import assert from 'node:assert/strict';
import {parseOtaListing,otaCanQueue} from './productionOtaView.mjs';
const d={id:'821b4a4a-0a83-4a04-a2e6-b09c7c8027a3',installedVersion:'1.0.0',availableRelease:{id:'b8fd0f27-aab1-4b05-b30f-ac5468250fbd',version:'1.1.0'},eligible:true,state:'IDLE'};
for(const state of ['IDLE','SUCCEEDED','ROLLED_BACK','CANCELLED'])assert.equal(otaCanQueue(parseOtaListing({device:{...d,state}})),true);
for(const state of ['QUEUED','CLAIMED','INSTALLING','UNKNOWN'])assert.equal(otaCanQueue(parseOtaListing({device:{...d,state}})),false);
for(const x of [null,{}, {device:{...d,eligible:'yes'}},{device:{...d,id:'other'}},{device:{...d,state:'__proto__'}},{device:{...d,availableRelease:{...d.availableRelease,id:'bad'}}}])assert.equal(parseOtaListing(x),null);
for(const p of [{eligible:false},{installedVersion:null},{availableRelease:null},{installedVersion:'1.1.0'}])assert.equal(otaCanQueue(parseOtaListing({device:{...d,...p}})),false);
