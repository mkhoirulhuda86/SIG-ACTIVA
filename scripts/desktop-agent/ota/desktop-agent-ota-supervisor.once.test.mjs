import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopAgentOtaSupervisor} from './desktop-agent-ota-supervisor.mjs';
const uid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const expected={targetId:uid(1),releaseId:uid(4)};
const baseline={startId:uid(3),sequence:1,version:'1.0.0',packageSha256:'a'.repeat(64),healthy:true};
const target={...expected,status:'STAGED',attempt:1,generation:uid(2),sequence:2,version:'2.0.0',manifestSha256:'b'.repeat(64),packageSha256:'c'.repeat(64)};
const make=({prepare,observe=async()=>baseline,saved=null,stage=async()=>{throw Error('must not stage')},activate=async()=>{throw Error('must not activate')}}={})=> createDesktopAgentOtaSupervisor({transport:{prepare,activate},local:{observe,stage,acquireIdle:async()=>{throw Error('must not reserve')}},journal:{read:async()=>saved}});
test('malformed assignment does not inspect or contact server',async()=>{assert.deepEqual(await make({observe:async()=>{throw Error('must not run')}}).cycle({targetId:'bad',releaseId:uid(4)}),{status:'UNVERIFIED'})});
test('mismatch from transport cannot stage or arm',async()=>{let calls=0;const wrong={...target,targetId:uid(9)};assert.deepEqual(await make({prepare:async(b,t,verify,pin)=>{assert.equal(pin,expected);assert.equal(await verify({release:wrong}),null);calls++;return wrong}}).cycle(expected),{status:'UNVERIFIED'});assert.equal(calls,1)});
test('different saved assignment is not recovered',async()=>{const saved={phase:'ARMED',before:baseline,prepared:{...target,releaseId:uid(8)},restartNonce:'f'.repeat(64)};assert.deepEqual(await make({saved}).cycle(expected),{status:'UNVERIFIED'})});
test('one no-update invocation does one transport preparation',async()=>{let n=0;assert.deepEqual(await make({prepare:async(b,t,v,pin)=>{assert.equal(pin,expected);n++;return {status:'NO_UPDATE'}}}).cycle(expected),{status:'NO_UPDATE'});assert.equal(n,1)});

