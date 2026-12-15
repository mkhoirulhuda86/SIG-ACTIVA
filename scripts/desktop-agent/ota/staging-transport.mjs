import https from 'node:https';
import {createHash,createPublicKey,verify,constants} from 'node:crypto';
const API='/api/desktop-agent/ota', ARTIFACT=API+'/artifact';
const DIRECT_HTTPS=new https.Agent({rejectUnauthorized:true});
const MAX_PACKAGE=8*1024*1024, MAX_JSON=128*1024;
const is=(x,re)=>typeof x==='string'&&re.test(x);
const HASH=/^[0-9a-f]{64}$/, UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const VERSION=/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[a-z0-9.-]{1,24})?$/;
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const sha=x=>createHash('sha256').update(x).digest('hex');
const fail=code=>{throw new Error(code)};
const keys=(m,...expected)=>m&&typeof m==='object'&&!Array.isArray(m)&&Object.keys(m).sort().join(',')===expected.sort().join(',');
function b64(s,max){
  if(!is(s,/^[A-Za-z0-9+/]+={0,2}$/)||s.length>Math.ceil(max/3)*4)fail('OTA_BAD_ENCODING');
  const v=Buffer.from(s,'base64');
  if(v.length<1||v.length>max||v.toString('base64')!==s)fail('OTA_BAD_ENCODING');
  return v;
}
function observation(o){
  if(!keys(o,'startId','sequence','version','packageSha256','healthy')||!is(o.startId,UUID)||!positive(o.sequence)||
    !is(o.version,VERSION)||!is(o.packageSha256,HASH)||o.healthy!==true)fail('OTA_WORKER_UNVERIFIED');
  return {startId:o.startId,sequence:o.sequence,version:o.version,packageSha256:o.packageSha256,healthy:true};
}
function parse(buf){try{return JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buf))}catch{fail('OTA_INVALID_JSON')}}
const instant=s=>is(s,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/)?Date.parse(s):NaN;
function negotiate(t,pin,old,clock){
  if(!keys(t,'id','releaseId','keyId','manifestBase64','signatureBase64','artifactPath')||
    !is(t.id,UUID)||!is(t.releaseId,UUID)||t.keyId!==pin.keyId||t.artifactPath!==ARTIFACT)fail('OTA_TARGET_REJECTED');
  const manifest=b64(t.manifestBase64,65536),signature=b64(t.signatureBase64,1024);
  if(signature.length<256||!verify('sha256',manifest,{key:pin.key,padding:constants.RSA_PKCS1_PADDING},signature))fail('OTA_SIGNATURE_REJECTED');
  const m=parse(manifest), begin=instant(m?.notBefore),end=instant(m?.expiresAt), now=clock();
  if(!keys(m,'schemaVersion','platform','architecture','channel','releaseId','version','sequence','notBefore','expiresAt','packageSha256','packageBytes','files')||
    m.schemaVersion!==1||m.platform!=='windows'||m.architecture!=='x64'||m.channel!=='staging'||m.releaseId!==t.releaseId||
    !is(m.version,VERSION)||!positive(m.sequence)||m.sequence<=old.sequence||!is(m.packageSha256,HASH)||
    !positive(m.packageBytes)||m.packageBytes>MAX_PACKAGE||!Array.isArray(m.files)||m.files.length<1||m.files.length>6||
    !(end>begin&&end-begin<=30*86400000&&now>=begin&&now<end))fail('OTA_RELEASE_REJECTED');
  return {targetId:t.id,releaseId:m.releaseId,sequence:m.sequence,version:m.version,packageSha256:m.packageSha256,packageBytes:m.packageBytes,
    manifestSha256:sha(manifest),manifest,signature};
}
// Native HTTPS does not follow redirects. No cookie jar, shell, proxy setter or URL supplied by the server.
export function nativeHttpsRequest({endpoint,method,headers,body,timeoutMs,maxBytes,exactBytes,contentType}){
  return new Promise((resolve,reject)=>{
    let req, res, timer, finished=false;
    const stop=(err,value)=>{
      if(finished)return;
      finished=true;clearTimeout(timer);
      if(err){res?.destroy();req?.destroy();reject(new Error(err));} else resolve(value);
    };
    try{
      req=https.request(endpoint,{method,headers,agent:DIRECT_HTTPS,rejectUnauthorized:true},incoming=>{
        res=incoming;
        const type=(incoming.headers['content-type']??'').split(';')[0].trim().toLowerCase();
        const rawLen=incoming.headers['content-length'];
        const n=typeof rawLen==='string'&&/^\d+$/.test(rawLen)?Number(rawLen):null;
        if(incoming.statusCode!==200||type!==contentType||(incoming.headers['content-encoding']??'identity')!=='identity'||
          (n!==null&&n>maxBytes)||(exactBytes!==null&&n!==exactBytes))return stop('OTA_HTTP_REJECTED');
        const pieces=[];let count=0;
        incoming.on('data',x=>{count+=x.length;if(count>maxBytes||(n!==null&&count>n))stop('OTA_RESPONSE_TOO_LARGE');else pieces.push(x)});
        incoming.on('end',()=>{if((n!==null&&count!==n)||(exactBytes!==null&&count!==exactBytes))stop('OTA_HTTP_TRUNCATED');else stop(null,Buffer.concat(pieces,count))});
        incoming.on('error',()=>stop('OTA_HTTP_IO'));
        incoming.on('aborted',()=>stop('OTA_HTTP_TRUNCATED'));
      });
      timer=setTimeout(()=>stop('OTA_HTTP_TIMEOUT'),timeoutMs);
      req.on('error',()=>stop('OTA_HTTP_IO'));
      req.end(body);
    }catch{stop('OTA_HTTP_IO')}
  });
}
// Client-side time gate only; Vercel validates the signature, issuer and audience.
const deploymentOrigin=/^https:\/\/sig-?activa-[a-z0-9]{9}-[a-z0-9-]+\.vercel\.app$/;
export function requirePreviewMachineAuth(origin,pinnedOrigin,credential,now,minimumSeconds=0){
  if(!is(pinnedOrigin,deploymentOrigin)||origin!==pinnedOrigin||new URL(pinnedOrigin).origin!==pinnedOrigin)fail('OTA_PINNED_PREVIEW_REQUIRED');
  if(!is(credential,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)||credential.length>8192||/\s/.test(credential))fail('OTA_MACHINE_AUTH_UNAVAILABLE');
  let claims;
  try{
    const encoded=credential.split('.')[1],json=Buffer.from(encoded,'base64url');
    if(json.toString('base64url')!==encoded)fail('OTA_MACHINE_AUTH_UNAVAILABLE');
    claims=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(json));
  }catch{fail('OTA_MACHINE_AUTH_UNAVAILABLE')}
  const seconds=Math.floor(now/1000);
  if(!Number.isFinite(seconds)||!Number.isSafeInteger(claims?.exp)||claims.exp<=seconds+minimumSeconds||
     (claims.nbf!==undefined&&(!Number.isSafeInteger(claims.nbf)||claims.nbf>seconds)))fail('OTA_MACHINE_AUTH_UNAVAILABLE');
}
export function createStagingOtaTransport({origin,pinnedOrigin,machineOidc,deviceToken,keyId,publicKeyPem,request=nativeHttpsRequest,clock=Date.now}){
  requirePreviewMachineAuth(origin,pinnedOrigin,machineOidc,clock(),120);
  if(!is(deviceToken,HASH)||!is(keyId,/^[A-Za-z0-9_-]{1,64}$/))fail('OTA_INVALID_LOCAL_CONFIG');
  if(typeof publicKeyPem!=='string'||!publicKeyPem.startsWith('-----BEGIN PUBLIC KEY-----'))fail('OTA_INVALID_LOCAL_PIN');
  let key;try{key=createPublicKey(publicKeyPem)}catch{fail('OTA_INVALID_LOCAL_PIN')}
  if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<2048)fail('OTA_INVALID_LOCAL_PIN');
  const call=async(path,args,expected=null)=>{
    if(path!==API&&path!==ARTIFACT)fail('OTA_INVALID_ENDPOINT');
    const mode=path===ARTIFACT?'application/zip':'application/json', body=Buffer.from(JSON.stringify({protocol:1,...args}));
    requirePreviewMachineAuth(origin,pinnedOrigin,machineOidc,clock(),expected===null?20:95);
    const maxBytes=expected??MAX_JSON;let response;
    try{
      response=await request({endpoint:origin+path,method:'POST',headers:{Authorization:'Bearer '+deviceToken,'x-vercel-trusted-oidc-idp-token':machineOidc,Accept:mode,'Content-Type':'application/json','Content-Length':String(body.length),'Accept-Encoding':'identity'},
        body,timeoutMs:expected===null?15000:90000,maxBytes,exactBytes:expected,contentType:mode});
    }catch{fail('OTA_COMMUNICATION_FAILED')}
    if(!Buffer.isBuffer(response)||response.length>maxBytes||(expected!==null&&response.length!==expected))fail('OTA_RESPONSE_SIZE_INVALID');
    return expected===null?parse(response):response;
  };
  const field=(reply,key)=>{
    if(!keys(reply,key))fail('OTA_INVALID_RESPONSE');
    return reply[key];
  };
  async function finishAuthorized(targetId,restartNonce,outcome,before,expected,current){
    const after=observation(current);
    if(!is(targetId,UUID)||!is(restartNonce,HASH)||!['SUCCEEDED','ROLLED_BACK'].includes(outcome)||
      after.startId===before.startId||after.sequence!==expected.sequence||after.version!==expected.version||
      after.packageSha256!==expected.packageSha256)fail('OTA_RESTART_UNVERIFIED');
    const status=field(await call(API,{action:'finish',targetId,restartNonce,outcome,...after}),'status');
    return {status:status===outcome?status:'UNVERIFIED'};
  }
  return Object.freeze({
    async prepare(before,claimToken,verifyStage){
      before=observation(before);
      if(!is(claimToken,HASH)||typeof verifyStage!=='function')fail('OTA_INVALID_LOCAL_ATTEMPT');
      const pending=field(await call(API,{action:'heartbeat',...before}),'pending');
      if(typeof pending!=='boolean')fail('OTA_INVALID_RESPONSE');
      if(!pending)return {status:'NO_UPDATE'};
      const target=field(await call(API,{action:'claim',claimToken}),'target');
      if(target===null)return {status:'NO_UPDATE'};
      const release=negotiate(target,{keyId,key},before,clock);
      const zip=await call(ARTIFACT,{targetId:release.targetId,claimToken},release.packageBytes);
      if(sha(zip)!==release.packageSha256)fail('OTA_PACKAGE_HASH_MISMATCH');
      const staged=await verifyStage({release:{...release},zip});
      if(!staged||staged.status!=='STAGED'||staged.releaseId!==release.releaseId||staged.sequence!==release.sequence||
        staged.version!==release.version||staged.manifestSha256!==release.manifestSha256)fail('OTA_LOCAL_STAGE_UNVERIFIED');
      return {status:'STAGED',targetId:release.targetId,releaseId:release.releaseId,sequence:release.sequence,version:release.version,
        manifestSha256:release.manifestSha256,packageSha256:release.packageSha256,staged};
    },
    async activate({before,prepared,claimToken,restartNonce,supervise}){
      before=observation(before);
      if(!prepared||prepared.status!=='STAGED'||!is(prepared.targetId,UUID)||!is(claimToken,HASH)||!is(restartNonce,HASH)||
        restartNonce===claimToken||typeof supervise!=='function')fail('OTA_INVALID_LOCAL_ATTEMPT');
      let armed=false;const targetId=prepared.targetId;
      const result=await supervise({prepared,arm:async()=>{
        const ack=field(await call(API,{action:'arm',targetId,claimToken,restartNonce}),'armed');
        if(typeof ack!=='boolean')fail('OTA_INVALID_RESPONSE');
        armed=ack;return armed;
      }});
      if(!armed)return {status:'DEFERRED'};
      if(!result||!['HEALTHY','ROLLED_BACK'].includes(result.status))return {status:'UNVERIFIED'};
      return finishAuthorized(targetId,restartNonce,result.status==='HEALTHY'?'SUCCEEDED':'ROLLED_BACK',before,
        result.status==='HEALTHY'?prepared:before,result.observed);
    },
    async resumeFinish({before,prepared,restartNonce,result}){
      before=observation(before);
      if(!result||!['HEALTHY','ROLLED_BACK'].includes(result.status))return {status:'UNVERIFIED'};
      return finishAuthorized(prepared.targetId,restartNonce,result.status==='HEALTHY'?'SUCCEEDED':'ROLLED_BACK',before,
        result.status==='HEALTHY'?prepared:before,result.observed);
    },
  });
}
