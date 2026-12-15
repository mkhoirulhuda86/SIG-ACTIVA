import assert from 'node:assert/strict';
import test from 'node:test';
import {createStagingSupervisor} from './staging-supervisor.mjs';
const h=c=>c.repeat(64),id=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0');
const before={startId:id(1),sequence:1,version:'1.0.0',packageSha256:h('a'),healthy:true};
const prepared={status:'STAGED',targetId:id(2),releaseId:id(3),sequence:2,version:'2.0.0',packageSha256:h('b'),manifestSha256:h('c'),staged:{path:'opaque local reference'}};
const next={startId:id(4),sequence:2,version:'2.0.0',packageSha256:h('b'),healthy:true};
const rollback={...before,startId:id(5)};
function setup(){
 let current=before,saved=null,i=0;
 const calls=[], flags={};
 const journal={read:async()=>saved,write:async r=>{calls.push(r.phase);saved=structuredClone(r);},clear:async()=>{calls.push('CLEAR');saved=null;}};
 const transport={
  prepare:async(o,t,stage)=>{calls.push('PREPARE');assert.equal(o,before);assert.equal(t,h('d'));await stage({});return prepared;},
  activate:async({supervise})=>{
   const r=await supervise({arm:async()=>{calls.push('ARM');if(flags.armLost)throw Error();return !flags.denied;}});
   if(flags.denied)return {status:'DEFERRED'};
   if(!r)return {status:'UNVERIFIED'};
   assert.equal(saved.phase,'RESULT');calls.push('FINISH');if(flags.finishLost)throw Error();return {status:r.status==='HEALTHY'?'SUCCEEDED':'ROLLED_BACK'};
  },
  resumeFinish:async({result})=>{calls.push('RESUME');assert.equal(saved.phase,'RESULT');return {status:result.status==='HEALTHY'?'SUCCEEDED':'ROLLED_BACK'};},
 };
 const local={
  observe:async()=>current,
  stage:async()=>{calls.push('VERIFY');return prepared.staged;},
  acquireIdle:async()=>{calls.push('RESERVE');if(flags.busy)return null;
   if(flags.changed)current={...before,startId:id(9)};
   if(flags.racing)saved={phase:'ARM_REQUESTED',before,restartNonce:h('f'),prepared};
   return {release:async()=>{calls.push('RELEASE');}};},
  activateVerified:async({verifiedStage})=>{calls.push('ACTIVATE');assert.equal(saved.phase,'ARMED');assert.equal(verifiedStage,prepared.staged);
   if(flags.crash)throw Error();
   current=next;return {status:'HEALTHY',observed:flags.stale?{...next,startId:before.startId}:next};},
  recover:async()=>{calls.push('RECOVER');current=rollback;return {status:'ROLLED_BACK',observed:rollback};},
 };
 return {ctl:createStagingSupervisor({transport,local,journal,nonce:()=>h(++i%2?'d':'e')}),calls,flags,saved:()=>saved,change:()=>{current=before;}};
}
test('staged and current worker must be proven before success',async()=>{
 const s=setup();assert.equal((await s.ctl.cycle()).status,'SUCCEEDED');
 assert.deepEqual(s.calls,['PREPARE','VERIFY','RESERVE','ARM_REQUESTED','ARM','ARMED','ACTIVATE','RESULT','FINISH','CLEAR','RELEASE']);
});
for(const [flag,status] of [['busy','DEFERRED'],['changed','DEFERRED'],['denied','DEFERRED'],['armLost','UNVERIFIED'],['racing','UNVERIFIED']])
 test(flag+' never switches worker',async()=>{
  const s=setup();s.flags[flag]=true;assert.equal((await s.ctl.cycle()).status,status);
  assert.ok(!s.calls.includes('ACTIVATE'));
  if(flag==='armLost'){assert.equal(s.saved().phase,'ARM_REQUESTED');await s.ctl.cycle();assert.equal(s.calls.filter(x=>x==='ARM').length,1);}
  if(flag==='racing'){assert.equal(s.saved().restartNonce,h('f'));assert.ok(!s.calls.includes('ARM'));}
 });
test('crash after arm rolls back to a distinct known worker',async()=>{
 const s=setup();s.flags.crash=true;assert.equal((await s.ctl.cycle()).status,'UNVERIFIED');
 assert.equal(s.saved().phase,'ARMED');assert.equal((await s.ctl.cycle()).status,'ROLLED_BACK');
});
test('missing finish acknowledgment uses saved evidence without a second update',async()=>{
 const s=setup();s.flags.finishLost=true;assert.equal((await s.ctl.cycle()).status,'UNVERIFIED');
 assert.doesNotMatch(JSON.stringify(s.saved()),new RegExp(h('d')+'|opaque local reference'));
 assert.equal((await s.ctl.cycle()).status,'SUCCEEDED');assert.equal(s.calls.filter(x=>x==='ACTIVATE').length,1);
});
test('no resume if current signed package differs from durable success',async()=>{
 const s=setup();s.flags.finishLost=true;await s.ctl.cycle();s.change();
 assert.equal((await s.ctl.cycle()).status,'UNVERIFIED');assert.ok(!s.calls.includes('RESUME'));
});
test('old process cannot supply replacement evidence',async()=>{
 const s=setup();s.flags.stale=true;assert.equal((await s.ctl.cycle()).status,'UNVERIFIED');
 assert.ok(!s.calls.includes('FINISH'));
});
