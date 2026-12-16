import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createDesktopAgentOtaTransport} from './desktop-agent-ota-transport.mjs';
const {publicKey}=generateKeyPairSync('rsa',{modulusLength:3072,publicKeyEncoding:{type:'spki',format:'pem'}});
const common={channel:'production',origin:'https://sigactiva.vercel.app',pinnedOrigin:'https://sigactiva.vercel.app',deviceToken:'a'.repeat(64),keyId:'fixture-key',publicKeyPem:publicKey,signBaseline:async()=> 'S'.repeat(86)};
const uid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const before={startId:uid(1),sequence:1,version:'1.0.0',packageSha256:'b'.repeat(64),healthy:true};
const p={targetId:uid(2),releaseId:uid(3)},token='c'.repeat(64);
function fixture(target){
 const calls=[];
 const t=createDesktopAgentOtaTransport({...common,request:async({body})=>{
  const w=JSON.parse(body); calls.push(w);
  if(w.action==='baselineChallenge')return Buffer.from(JSON.stringify({restartNonce:'A'.repeat(43)}));
  if(w.action==='heartbeat')return Buffer.from(JSON.stringify({pending:true}));
  if(w.action==='claim')return Buffer.from(JSON.stringify({target}));
  throw Error('unexpected network action');
 }});
 return {t,calls};
}
test('production baseline unassigned never claims',async()=>{const {t,calls}=fixture(null);assert.equal((await t.prepare(before,token,()=>{})).status,'NO_UPDATE');assert.deepEqual(calls.map(x=>x.action),['baselineChallenge','heartbeat']);});
test('production claim carries both assignment identifiers',async()=>{const {t,calls}=fixture(null);assert.equal((await t.prepare(before,token,()=>{},p)).status,'NO_UPDATE');assert.deepEqual(calls.at(-1),{protocol:1,action:'claim',claimToken:token,...p});});
test('a mismatched release is rejected without artifact download',async()=>{const {t,calls}=fixture({id:p.targetId,releaseId:uid(9)});await assert.rejects(t.prepare(before,token,()=>{},p),/OTA_UNEXPECTED_ASSIGNMENT/);assert.equal(calls.length,3);});

