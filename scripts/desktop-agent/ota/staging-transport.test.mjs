import assert from 'node:assert/strict';
import {test} from 'node:test';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {createStagingOtaTransport,nativeHttpsRequest} from './staging-transport.mjs';
const now=Date.parse('2026-12-14T21:00:00Z'),origin='https://sigactiva-a12345678-fixture-team.vercel.app';
const jwt=claims=>'eyJhbGciOiJSUzI1NiJ9.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.synthetic';
const credential=jwt({exp:Math.floor(now/1000)+3600});
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const key=publicKey.export({type:'spki',format:'pem'});
const before={startId:randomUUID(),sequence:1,version:'1.0.0',packageSha256:'e'.repeat(64),healthy:true};
const token='a'.repeat(64),claim='b'.repeat(64),restart='c'.repeat(64);
const zip=Buffer.from('mock data; not executable'),sha=x=>createHash('sha256').update(x).digest('hex');
const releaseId=randomUUID(),targetId=randomUUID();
const fixture={schemaVersion:1,platform:'windows',architecture:'x64',channel:'staging',releaseId,version:'1.1.0',sequence:2,
 notBefore:'2026-12-14T00:00:00Z',expiresAt:'2026-12-15T00:00:00Z',packageSha256:sha(zip),packageBytes:zip.length,
 files:[{path:'Run-DesktopAgent.ps1',bytes:1,sha256:'d'.repeat(64)}]};
function rig({manifest=fixture,tweak=()=>{},wrapper={}}={}){
 const body=Buffer.from(JSON.stringify(manifest));
 const payload={id:targetId,releaseId,keyId:'fixture',manifestBase64:body.toString('base64'),
  signatureBase64:sign('sha256',body,privateKey).toString('base64'),artifactPath:'/api/desktop-agent/ota/artifact'};
 tweak(payload);
 const calls=[];
 const api=createStagingOtaTransport({origin,pinnedOrigin:origin,machineOidc:credential,deviceToken:token,keyId:'fixture',publicKeyPem:key,clock:()=>now,...wrapper.transport,request:async r=>{
  assert.equal(r.method,'POST');assert.equal(r.headers.Authorization,'Bearer '+token);
  assert.equal(r.headers['x-vercel-trusted-oidc-idp-token'],credential);assert.ok(!r.endpoint.includes(credential)&&!r.body.includes(credential));
  const body=JSON.parse(r.body);
  assert.equal(body.protocol,1);assert.ok([15000,90000].includes(r.timeoutMs));
  calls.push(body.action??'artifact');
  if(body.action===undefined){
   assert.equal(r.endpoint,origin+'/api/desktop-agent/ota/artifact');
   assert.deepEqual(body,{protocol:1,targetId,claimToken:claim});assert.equal(r.exactBytes,zip.length);
   return wrapper.artifact??zip;
  }
  assert.equal(r.endpoint,origin+'/api/desktop-agent/ota');
  if(body.action==='arm')assert.deepEqual(body,{protocol:1,action:'arm',targetId,claimToken:claim,restartNonce:restart});
  const data=body.action==='heartbeat'?{pending:true}:body.action==='claim'?{target:payload}:body.action==='arm'?{armed:true}:{status:body.outcome};
  return Buffer.from(JSON.stringify(wrapper[body.action]??data));
 }});
 return {api,calls};
}
const stage=async({release,zip:stagedZip})=>{
 assert.deepEqual(stagedZip,zip);
 return {status:'STAGED',releaseId:release.releaseId,sequence:release.sequence,version:release.version,manifestSha256:release.manifestSha256};
};
const replacement=()=>({startId:randomUUID(),sequence:2,version:'1.1.0',packageSha256:sha(zip),healthy:true});
const begin=async(params)=>{const {api,calls}=rig(params);return {api,calls,prepared:await api.prepare(before,claim,stage)}};
const activated=(api,prepared,supervise)=>api.activate({before,prepared,claimToken:claim,restartNonce:restart,supervise});
test('prepare, arm, fresh process, success',async()=>{
 const {api,calls,prepared}=await begin();
 const result=await activated(api,prepared,async({arm})=>{assert.equal(await arm(),true);return {status:'HEALTHY',observed:replacement()}});
 assert.deepEqual(result,{status:'SUCCEEDED'});assert.deepEqual(calls,['heartbeat','claim','artifact','arm','finish']);
 assert.ok(!JSON.stringify({prepared,result}).includes(claim));
});
test('rollback uses old exact digest and fresh PID identity',async()=>{
 const {api,calls,prepared}=await begin();
 const result=await activated(api,prepared,async({arm})=>{await arm();return {status:'ROLLED_BACK',observed:{...before,startId:randomUUID()}}});
 assert.deepEqual(result,{status:'ROLLED_BACK'});assert.equal(calls.at(-1),'finish');
});
test('no local reservation or denied arm prevents finish',async()=>{
 for(const useArm of [false,true]){
  const {api,calls,prepared}=await begin({wrapper:{arm:{armed:false}}});
  const r=await activated(api,prepared,async({arm})=>{if(useArm)assert.equal(await arm(),false);return {status:'HEALTHY',observed:replacement()}});
  assert.deepEqual(r,{status:'DEFERRED'});assert.ok(!calls.includes('finish'));
 }
});
test('stale process, wrong digest, or unhealthy worker prevents finish',async()=>{
 for(const observed of [{...replacement(),startId:before.startId},{...replacement(),packageSha256:'f'.repeat(64)},{...replacement(),healthy:false}]){
  const {api,calls,prepared}=await begin();
  await assert.rejects(activated(api,prepared,async({arm})=>{await arm();return {status:'HEALTHY',observed}}),/OTA_RESTART_UNVERIFIED|OTA_WORKER_UNVERIFIED/);
  assert.ok(!calls.includes('finish'));
 }
});
test('unknown remains open and retries only via known journal evidence',async()=>{
 const {api,calls,prepared}=await begin();
 assert.deepEqual(await activated(api,prepared,async({arm})=>{await arm();return {status:'RECOVERY_REQUIRED'}}),{status:'UNVERIFIED'});
 assert.ok(!calls.includes('finish'));
 const result={status:'HEALTHY',observed:replacement()};
 assert.deepEqual(await api.resumeFinish({before,prepared,restartNonce:restart,result}),{status:'SUCCEEDED'});
});
test('wrong origin rejected including production, userinfo, paths and ports',()=>{
 for(const o of ['https://sigactiva.vercel.app','https://other.invalid','https://u@sigactiva-a.vercel.app',origin+'/x',origin+':443',origin+'#a','http://sigactiva-a.vercel.app']){
  assert.throws(()=>createStagingOtaTransport({origin:o,deviceToken:token,keyId:'fixture',publicKeyPem:key}),/OTA_PINNED_PREVIEW_REQUIRED/);
 }
});
test('cross-origin and malformed artifact path rejected before fetch',async()=>{
 for(const artifactPath of ['https://other.invalid/a','/arbitrary','//other.invalid','/api/desktop-agent/ota/artifact?w=1']){
  const {api,calls}=rig({tweak:p=>p.artifactPath=artifactPath});
  await assert.rejects(api.prepare(before,claim,stage),/OTA_TARGET_REJECTED/);
  assert.deepEqual(calls,['heartbeat','claim']);
 }
});
test('wrong key/signature, stale, non-staging, expired and oversize release rejected before fetch',async()=>{
 for(const params of [{tweak:p=>p.keyId='wrong'},{tweak:p=>p.signatureBase64=Buffer.alloc(256).toString('base64')},
  {manifest:{...fixture,channel:'production'}},{manifest:{...fixture,sequence:1}},{manifest:{...fixture,expiresAt:'2026-12-14T20:00:00Z'}},
  {manifest:{...fixture,packageBytes:8*1024*1024+1}}]){
  const {api,calls}=rig(params);await assert.rejects(api.prepare(before,claim,stage),/OTA_.*REJECTED/);assert.deepEqual(calls,['heartbeat','claim']);
 }
});
test('truncated, oversized or damaged bytes rejected before staging',async()=>{
 for(const artifact of [zip.subarray(1),Buffer.concat([zip,zip]),Buffer.alloc(zip.length)]){
  const {api}=rig({wrapper:{artifact}});
  await assert.rejects(api.prepare(before,claim,()=>assert.fail('verifier must not run')),/OTA_RESPONSE_SIZE_INVALID|OTA_PACKAGE_HASH_MISMATCH/);
 }
});
test('no pending or no leased target skips artifact',async()=>{
 for(const wrapper of [{heartbeat:{pending:false}},{claim:{target:null}}]){
  const {api,calls}=rig({wrapper});assert.deepEqual(await api.prepare(before,claim,stage),{status:'NO_UPDATE'});assert.ok(!calls.includes('artifact'));
 }
});
test('unmatched local verified-stage identity prevents arm',async()=>{
 const {api,calls}=rig();
 await assert.rejects(api.prepare(before,claim,async x=>({...await stage(x),manifestSha256:'e'.repeat(64)})),/OTA_LOCAL_STAGE_UNVERIFIED/);
 assert.ok(!calls.includes('arm'));
});
test('network failures never expose bearer, nonce or claim in error',async()=>{
 const api=createStagingOtaTransport({origin,pinnedOrigin:origin,machineOidc:credential,clock:()=>now,deviceToken:token,keyId:'fixture',publicKeyPem:key,request:async()=>{throw new Error(token+claim+restart+credential)}});
 await assert.rejects(api.prepare(before,claim,stage),{message:'OTA_COMMUNICATION_FAILED'});
});
async function wire(statusCode,headers,chunks,check){
 const original=https.request;let count=0;
 https.request=(_url,_params,onResponse)=>{
  count++;const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   const res=new EventEmitter();res.statusCode=statusCode;res.headers=headers;res.destroy=()=>{};onResponse(res);
   if(chunks){for(const b of chunks)res.emit('data',b);res.emit('end')}
  });
  return req;
 };
 try{
  await check(nativeHttpsRequest({endpoint:origin+'/api/desktop-agent/ota/artifact',method:'POST',headers:{},body:Buffer.alloc(0),
   timeoutMs:25,maxBytes:5,exactBytes:5,contentType:'application/zip'}));
  assert.equal(count,1);
 }finally{https.request=original}
}
const good={'content-type':'application/zip','content-length':'5'};
test('native wire rejects redirect, wrong content, compression and invalid declared length',async()=>{
 for(const [status,headers] of [[302,{...good,location:'https://other.invalid'}],[200,{...good,'content-type':'text/html'}],
  [200,{...good,'content-encoding':'gzip'}],[200,{...good,'content-length':'6'}],[200,{'content-type':'application/zip'}]]){
  await wire(status,headers,[],p=>assert.rejects(p,/OTA_HTTP_REJECTED/));
 }
});
test('native wire rejects truncation/overrun and accepts exact byte count',async()=>{
 await wire(200,good,[Buffer.from('aaaa')],p=>assert.rejects(p,/OTA_HTTP_TRUNCATED/));
 await wire(200,good,[Buffer.from('aaaa'),Buffer.from('bb')],p=>assert.rejects(p,/OTA_RESPONSE_TOO_LARGE/));
 await wire(200,good,[Buffer.from('aaa'),Buffer.from('bb')],async p=>assert.deepEqual(await p,Buffer.from('aaabb')));
});
test('native wire whole-request deadline stops stalled response',async()=>{
 await wire(200,good,null,p=>assert.rejects(p,/OTA_HTTP_TIMEOUT/));
});

test('missing, expired, near expiry, malformed and future credentials fail before network',()=>{
 for(const machineOidc of [undefined,'',jwt({exp:Math.floor(now/1000)-1}),jwt({exp:Math.floor(now/1000)+119}),credential+'\n','abc\r\ndef',jwt({exp:Math.floor(now/1000)+3600,nbf:Math.floor(now/1000)+1})]){
  assert.throws(()=>rig({wrapper:{transport:{machineOidc}}}),{message:'OTA_MACHINE_AUTH_UNAVAILABLE'});
 }
});
test('wrong host, port, path, query or alias cannot reach network',()=>{
 for(const candidate of ['https://sigactiva-b12345678-fixture-team.vercel.app',origin+':443',origin+'/',origin+'?x=1',origin+'\n','https://sig-activa-ota-test.vercel.app']){
  assert.throws(()=>rig({wrapper:{transport:{origin:candidate}}}),{message:'OTA_PINNED_PREVIEW_REQUIRED'});
 }
 const alias='https://sig-activa-ota-test.vercel.app';
 assert.throws(()=>rig({wrapper:{transport:{origin:alias,pinnedOrigin:alias}}}),{message:'OTA_PINNED_PREVIEW_REQUIRED'});
});
test('credential expiring during loop suppresses further requests',async()=>{
 let time=now;
 const {api,calls}=rig({wrapper:{transport:{clock:()=>time}}});
 time=now+3590*1000;
 await assert.rejects(api.prepare(before,claim,stage),{message:'OTA_MACHINE_AUTH_UNAVAILABLE'});
 assert.deepEqual(calls,[]);
});
