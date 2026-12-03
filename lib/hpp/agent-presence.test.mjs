import test from 'node:test';
import assert from 'node:assert/strict';
import {presence,isAgentState} from './agent-presence.ts';
const time=Date.parse('2026-12-04T00:00:00Z');
const base={lastSeenAt:new Date(time).toISOString(),revokedAt:null};
for(const [state,label] of [['READY','Online'],['RUNNING','Sedang Menarik'],['WAITING_LOGIN','Menunggu Login SAP'],['SAP_BLOCKED','SAP Belum Siap']]){
 test(state+' remains visible only with a live heartbeat',()=>{
  assert.ok(isAgentState(state));
  assert.equal(presence({...base,runtimeState:state},time+59_999).label,label);
  assert.equal(presence({...base,runtimeState:state},time+60_000).label,'Offline');
 });
}
test('never connected, revoked, legacy and rejected state',()=>{
 assert.equal(presence({...base,lastSeenAt:null},time).label,'Belum terhubung');
 assert.equal(presence({...base,revokedAt:base.lastSeenAt,runtimeState:'RUNNING'},time).label,'Dicabut');
 assert.equal(presence(base,time).label,'Online');
 assert.equal(presence({...base,lastSeenAt:'invalid'},time).label,'Offline');
 assert.equal(isAgentState({state:'READY'}),false);
});
