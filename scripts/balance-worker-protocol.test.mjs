import test from 'node:test';import assert from 'node:assert/strict';
import {uploadXlsx,readMasterXlsx} from '../app/balance-monitoring/upload-xlsx.mjs';
function mockWorker(events){let stopped=false,index=0;const w={postMessage(){if(stopped)return;const data=events[index++];if(data)queueMicrotask(()=>{if(!stopped)w.onmessage?.({data});});},terminate(){stopped=true;},get stopped(){return stopped;}};return w;}
const manifest={type:'manifest',counts:{AP:1},total:1,missing:['AR'],totals:[{sheet:'AP',currency:'IDR',count:1,signed:'-10',gross:'10'}]};
const batch={type:'batch',batchNo:0,rows:[{sourceSheet:'AP',sourceRow:3}]};
const options={file:{name:'test.xlsx'},baseline:'2026-09-30',movement:'2026-11-20',onProgress:()=>{}};
test('worker handshake, one batch retry, same idempotency ID, finish only after count',async()=>{
 const worker=mockWorker([manifest,batch,{type:'done'}]),calls=[];let tries=0;
 const result=await uploadXlsx({...options,workerFactory:()=>worker,api:async(_,v)=>{calls.push(v);if(v.action==='start')return {id:'x'};if(v.action==='batch'){if(++tries===1)throw new TypeError('network');return {accepted:1};}return {state:'READY',partial:true};}});
 assert.equal(result.state,'READY');assert.equal(calls[0].requestId.length,36);assert.deepEqual(calls[1],calls[2]);assert.deepEqual(calls.map(x=>x.action),['start','batch','batch','finish']);assert.equal(worker.stopped,true);
});
test('manifest rejected before any network operation',async()=>{const w=mockWorker([manifest]);let calls=0;await assert.rejects(uploadXlsx({...options,workerFactory:()=>w,onManifest:()=>{throw Error('declined')},api:async()=>{calls++;}}),/declined/);assert.equal(calls,0);assert.equal(w.stopped,true);});
test('wrong count never finishes',async()=>{const w=mockWorker([manifest,batch,{type:'done'}]);const calls=[];await assert.rejects(uploadXlsx({...options,workerFactory:()=>w,api:async(_,v)=>{calls.push(v.action);return v.action==='start'?{id:'x'}:{accepted:0};}}),/Jumlah batch/);assert.deepEqual(calls,['start','batch']);});
test('abort prevents subsequent network operations',async()=>{const w=mockWorker([manifest,batch,{type:'done'}]);const controller=new AbortController();let n=0;await assert.rejects(uploadXlsx({...options,signal:controller.signal,workerFactory:()=>w,api:async()=>{n++;controller.abort();return {id:'x'};}}),/dibatalkan/);assert.equal(n,1);assert.equal(w.stopped,true);});
test('master worker returns valid and quarantined codes',async()=>{const w=mockWorker([{type:'master',valid:[{code:'1'}],conflicts:['2'],invalid:0}]);const r=await readMasterXlsx({file:options.file,kind:'party',workerFactory:()=>w});assert.deepEqual(r.conflicts,['2']);assert.equal(w.stopped,true);});
