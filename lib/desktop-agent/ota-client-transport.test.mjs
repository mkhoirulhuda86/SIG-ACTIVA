import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {createHash,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {nativeHttpsRequest,createDesktopAgentOtaTransport} from '../../scripts/desktop-agent/ota/desktop-agent-ota-transport.mjs';
import {createDesktopAgentOtaSupervisor,otaDiagnosticCode} from '../../scripts/desktop-agent/ota/desktop-agent-ota-supervisor.mjs';

const bytes=Buffer.from('signed package fixture');
const baseHeaders={'content-type':'application/zip'};
function fakeHttp(t,{headers=baseHeaders,chunks=[bytes],status=200,event='end',onFraming=()=>{}}={}){
 t.mock.method(https,'request',(_url,opts,callback)=>{
  assert.equal(opts.rejectUnauthorized,true);
  const req=new EventEmitter(),res=new EventEmitter();
  req.destroy=()=>{};res.destroy=()=>{};res.statusCode=status;res.headers=headers;
  req.end=()=>queueMicrotask(()=>{callback(res);for(const c of chunks)res.emit('data',c);res.emit(event);});
  return req;
 });
 return nativeHttpsRequest({endpoint:'https://fixture.invalid',method:'POST',headers:{'Accept-Encoding':'identity'},body:Buffer.alloc(0),timeoutMs:1000,maxBytes:bytes.length,exactBytes:bytes.length,contentType:'application/zip',onFraming});
}
test('accepts chunked identity response with no Content-Length when byte count matches signed manifest',async t=>{
 const framing=[];
 const got=await fakeHttp(t,{headers:{...baseHeaders,'transfer-encoding':'chunked'},chunks:[bytes.subarray(0,3),bytes.subarray(3)],onFraming:code=>framing.push(code)});
 assert.deepEqual(got,bytes);
 assert.deepEqual(framing,['OTA_HTTP_LENGTH_ABSENT']);
});
test('accepts matching Content-Length',async t=>assert.deepEqual(await fakeHttp(t,{headers:{...baseHeaders,'content-length':String(bytes.length)}}),bytes));
for(const [label,details,code] of [
 ['short body without Content-Length',{chunks:[bytes.subarray(0,-1)]},'OTA_HTTP_TRUNCATED'],
 ['long body without Content-Length',{chunks:[Buffer.concat([bytes,Buffer.from('x')])]},'OTA_RESPONSE_TOO_LARGE'],
 ['contradictory Content-Length',{headers:{...baseHeaders,'content-length':String(bytes.length-1)}},'OTA_HTTP_LENGTH_MISMATCH'],
 ['malformed Content-Length',{headers:{...baseHeaders,'content-length':'bogus'}},'OTA_HTTP_LENGTH_HEADER'],
 ['non-safe numeric Content-Length',{headers:{...baseHeaders,'content-length':'999999999999999999999'}},'OTA_HTTP_LENGTH_HEADER'],
 ['non-200 response',{status:302},'OTA_HTTP_STATUS'],
 ['wrong MIME',{headers:{'content-type':'text/html'}},'OTA_HTTP_TYPE'],
 ['compressed body',{headers:{...baseHeaders,'content-encoding':'gzip'}},'OTA_HTTP_ENCODING'],
 ['aborted response',{event:'aborted'},'OTA_HTTP_TRUNCATED'],
])test(`rejects ${label}`,async t=>assert.rejects(fakeHttp(t,details),{message:code}));

const fixtureKey=generateKeyPairSync('rsa',{modulusLength:3072});
const sha=b=>createHash('sha256').update(b).digest('hex');
const before={startId:randomUUID(),sequence:13,version:'1.0.12',packageSha256:'1'.repeat(64),healthy:true};
const releaseId=randomUUID(),targetId=randomUUID(),generation=randomUUID();
const clock=()=>Date.parse('2026-12-29T12:00:00Z');
const manifest=Buffer.from(JSON.stringify({schemaVersion:1,platform:'windows',architecture:'x64',channel:'production',releaseId,version:'1.0.13',sequence:14,notBefore:'2026-12-29T00:00:00Z',expiresAt:'2026-12-30T00:00:00Z',packageSha256:sha(bytes),packageBytes:bytes.length,files:[{path:'Run-DesktopAgent.ps1',sha256:'2'.repeat(64)}]}));
const target={id:targetId,releaseId,generation,attempt:1,keyId:'fixture',manifestBase64:manifest.toString('base64'),signatureBase64:sign('sha256',manifest,fixtureKey.privateKey).toString('base64'),artifactPath:'/api/desktop-agent/ota/artifact'};
function fixtureTransport(zip,targetOverride=target){
 return createDesktopAgentOtaTransport({origin:'https://fixture.invalid',pinnedOrigin:'https://fixture.invalid',channel:'production',deviceToken:'a'.repeat(64),keyId:'fixture',publicKeyPem:fixtureKey.publicKey.export({format:'pem',type:'spki'}),signBaseline:async()=> 'A'.repeat(86),clock,request:async x=>{
 const q=JSON.parse(x.body);if(x.endpoint.endsWith('/artifact'))return zip;
 const replies={baselineChallenge:{restartNonce:Buffer.alloc(32).toString('base64url')},heartbeat:{pending:true},claim:{target:targetOverride}};
 return Buffer.from(JSON.stringify(replies[q.action]));}});
}
test('same-length corruption is rejected before staging even without an HTTP length header',async()=>{
 let staged=0;const altered=Buffer.from(bytes);altered[0]^=1;
 await assert.rejects(fixtureTransport(altered).prepare(before,'b'.repeat(64),async()=>{staged++;},{targetId,releaseId}),{message:'OTA_PACKAGE_HASH_MISMATCH'});
 assert.equal(staged,0);
});
test('signed correct payload reaches the local verifier',async()=>{
 let staged=0;const got=await fixtureTransport(bytes).prepare(before,'b'.repeat(64),async ({release,zip})=>{staged++;assert.deepEqual(zip,bytes);return {status:'STAGED',releaseId:release.releaseId,version:release.version,sequence:release.sequence,manifestSha256:release.manifestSha256}},{targetId,releaseId});
 assert.equal(got.status,'STAGED');assert.equal(staged,1);
});
test('tampered signature rejected before stage',async()=>{
 const bad=Buffer.from(target.signatureBase64,'base64');bad[0]^=1;
 await assert.rejects(fixtureTransport(bytes,{...target,signatureBase64:bad.toString('base64')}).prepare(before,'b'.repeat(64),async()=>assert.fail('stage must not run'),{targetId,releaseId}),{message:'OTA_SIGNATURE_REJECTED'});
});
test('supervisor emits only fixed diagnostic code and preserves its fail-closed result',async()=>{
 for(const error of [new Error('OTA_HTTP_TYPE'),new Error('secret token abc; private path'),Object.assign(new Error('path with secret'),{code:'EACCES'})]){
 const records=[];const s=createDesktopAgentOtaSupervisor({transport:{prepare:async()=>{throw error}},local:{observe:async()=>before,acquireIdle:async()=>assert.fail('reserve must not run')},journal:{read:async()=>null},onDiagnostic:async d=>records.push(d)});
 assert.deepEqual(await s.cycle({targetId,releaseId}),{status:'UNVERIFIED'});
 assert.deepEqual(records,[{phase:'prepare',code:otaDiagnosticCode(error)}]);
 assert.ok(!JSON.stringify(records).includes('secret'));
 }
});
test('diagnostic failure never changes fail-closed behavior',async()=>{
 const s=createDesktopAgentOtaSupervisor({transport:{prepare:async()=>{throw Error('OTA_HTTP_TYPE')}},local:{observe:async()=>before},journal:{read:async()=>null},onDiagnostic:async()=>{throw Error('disk full')}});
 assert.deepEqual(await s.cycle({targetId,releaseId}),{status:'UNVERIFIED'});
});
test('stage failure logs local phase without attempting reservation or activation',async()=>{
 const records=[];const s=createDesktopAgentOtaSupervisor({transport:{prepare:async(_b,_t,stage)=>stage({release:{targetId,releaseId}})},local:{observe:async()=>before,stage:async()=>{throw Error('OTA_HOST_REJECTED')},acquireIdle:async()=>assert.fail('must not reserve')},journal:{read:async()=>null},onDiagnostic:async d=>records.push(d)});
 assert.deepEqual(await s.cycle({targetId,releaseId}),{status:'UNVERIFIED'});
 assert.deepEqual(records,[{phase:'stage',code:'OTA_HOST_REJECTED'}]);
});
test('failed new worker preserves verified rollback and durable journal ordering',async()=>{
 const events=[];let saved=null;
 const prepared={status:'STAGED',targetId,releaseId,generation,attempt:1,sequence:14,version:'1.0.13',manifestSha256:'2'.repeat(64),packageSha256:'3'.repeat(64)};
 const rolled={status:'ROLLED_BACK',proof:'A'.repeat(86),observed:{...before,startId:randomUUID()}};
 const s=createDesktopAgentOtaSupervisor({transport:{prepare:async()=>prepared,activate:async({supervise})=>{const got=await supervise({arm:async()=>{assert.equal(saved.phase,'ARM_REQUESTED');events.push('arm');return true;}});assert.deepEqual(got,rolled);assert.equal(saved.phase,'RESULT');return {status:'ROLLED_BACK'};}},local:{observe:async()=>before,acquireIdle:async()=>({release:async()=>events.push('release')}),activateVerified:async()=>{assert.equal(saved.phase,'ARMED');events.push('rollback');return rolled;}},journal:{read:async()=>saved,write:async r=>{saved=r;events.push(r.phase);},clear:async()=>{saved=null;events.push('clear');}},onDiagnostic:async()=>assert.fail('no diagnostic on verified rollback')});
 assert.deepEqual(await s.cycle({targetId,releaseId}),{status:'ROLLED_BACK'});
 assert.deepEqual(events,['ARM_REQUESTED','arm','ARMED','rollback','RESULT','clear','release']);
 assert.equal(saved,null);
});
