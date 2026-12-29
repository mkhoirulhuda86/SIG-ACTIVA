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
  if(!keys(t,'id','releaseId','keyId','manifestBase64','signatureBase64','artifactPath','attempt','generation')||!positive(t.attempt)||!is(t.generation,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/)||
    !is(t.id,UUID)||!is(t.releaseId,UUID)||t.keyId!==pin.keyId||t.artifactPath!==ARTIFACT)fail('OTA_TARGET_REJECTED');
  const manifest=b64(t.manifestBase64,65536),signature=b64(t.signatureBase64,1024);
  if(signature.length<256||!verify('sha256',manifest,{key:pin.key,padding:constants.RSA_PKCS1_PADDING},signature))fail('OTA_SIGNATURE_REJECTED');
  const m=parse(manifest), begin=instant(m?.notBefore),end=instant(m?.expiresAt), now=clock();
  if(!keys(m,'schemaVersion','platform','architecture','channel','releaseId','version','sequence','notBefore','expiresAt','packageSha256','packageBytes','files')||
    m.schemaVersion!==1||m.platform!=='windows'||m.architecture!=='x64'||m.channel!==pin.channel||m.releaseId!==t.releaseId||
    !is(m.version,VERSION)||!positive(m.sequence)||m.sequence<=old.sequence||!is(m.packageSha256,HASH)||
    !positive(m.packageBytes)||m.packageBytes>MAX_PACKAGE||!Array.isArray(m.files)||m.files.length<1||m.files.length>500||
    !(end>begin&&end-begin<=30*86400000&&now>=begin&&now<end))fail('OTA_RELEASE_REJECTED');
  return {targetId:t.id,attempt:t.attempt,generation:t.generation,releaseId:m.releaseId,sequence:m.sequence,version:m.version,packageSha256:m.packageSha256,packageBytes:m.packageBytes,
    manifestSha256:sha(manifest),manifest,signature};
}
// Native HTTPS does not follow redirects. No cookie jar, shell, proxy setter or URL supplied by the server.
export function nativeHttpsRequest({endpoint,method,headers,body,timeoutMs,maxBytes,exactBytes,contentType,onFraming=()=>{}}){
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
        const rawType=incoming.headers['content-type'];
        const type=typeof rawType==='string'?rawType.split(';')[0].trim().toLowerCase():'';
        const rawLen=incoming.headers['content-length'];
        // A CDN may use chunked framing rather than provide Content-Length.
        // The signed manifest's exact byte count and SHA-256 remain authoritative.
        // Reject inconsistent or malformed length headers when present, and cap
        // actual bytes independently of the advertised length.
        const n=typeof rawLen==='string'&&/^\d+$/.test(rawLen)?Number(rawLen):null;
        if(incoming.statusCode!==200)return stop('OTA_HTTP_STATUS');
        if(type!==contentType)return stop('OTA_HTTP_TYPE');
        if((incoming.headers['content-encoding']??'identity')!=='identity')return stop('OTA_HTTP_ENCODING');
        if(rawLen!==undefined&&(!Number.isSafeInteger(n)||n<0))return stop('OTA_HTTP_LENGTH_HEADER');
        if(n!==null&&(n>maxBytes||(exactBytes!==null&&n!==exactBytes)))return stop('OTA_HTTP_LENGTH_MISMATCH');
        const pieces=[];let count=0;
        incoming.on('data',x=>{count+=x.length;if(count>maxBytes||(n!==null&&count>n))stop('OTA_RESPONSE_TOO_LARGE');else pieces.push(x)});
        incoming.on('end',()=>{
          if(finished)return;
          if((n!==null&&count!==n)||(exactBytes!==null&&count!==exactBytes))return stop('OTA_HTTP_TRUNCATED');
          if(exactBytes!==null&&n===null){try{onFraming('OTA_HTTP_LENGTH_ABSENT');}catch{/* Diagnostics only. */}}
          stop(null,Buffer.concat(pieces,count));
        });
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

export function createDesktopAgentOtaTransport({origin,pinnedOrigin,channel,machineOidc,deviceToken,keyId,publicKeyPem,signBaseline,onBaselineAccepted=async()=>{},request=nativeHttpsRequest,clock=Date.now,onFraming=()=>{}}){
  if(!['staging','production'].includes(channel)||origin!==pinnedOrigin||new URL(origin).origin!==origin||
      !origin.startsWith('https://')||typeof signBaseline!=='function'||!is(deviceToken,HASH)||!is(keyId,/^[A-Za-z0-9_-]{1,64}$/))fail('OTA_INVALID_BOUND_CONFIG');
  if(machineOidc)requirePreviewMachineAuth(origin,pinnedOrigin,machineOidc,clock(),120);
  const key=createPublicKey(publicKeyPem);
  if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<3072)fail('OTA_INVALID_LOCAL_PIN');
  const call=async(path,args,expected=null)=>{
   if(path!==API&&path!==ARTIFACT)fail('OTA_INVALID_ENDPOINT');
   const mode=path===ARTIFACT?'application/zip':'application/json',body=Buffer.from(JSON.stringify({protocol:1,...args}));
   if(machineOidc)requirePreviewMachineAuth(origin,pinnedOrigin,machineOidc,clock(),expected===null?20:95);
   const headers={Authorization:'Bearer '+deviceToken,Accept:mode,'Content-Type':'application/json','Content-Length':String(body.length),'Accept-Encoding':'identity'};
   if(machineOidc)headers['x-vercel-trusted-oidc-idp-token']=machineOidc;
   const maxBytes=expected??MAX_JSON;
   const result=await request({endpoint:origin+path,method:'POST',headers,body,timeoutMs:expected===null?15000:90000,maxBytes,exactBytes:expected,contentType:mode,onFraming});
   if(!Buffer.isBuffer(result)||result.length>maxBytes||(expected!==null&&result.length!==expected))fail('OTA_RESPONSE_SIZE');
   return expected===null?parse(result):result;
  };
  const field=(x,k)=>{if(!keys(x,k))fail('OTA_INVALID_RESPONSE');return x[k];};
  const tuple=x=>({startId:x.startId,sequence:x.sequence,packageSha256:x.packageSha256});
  async function finish(before,p,restartNonce,result){
   before=observation(before);
   if(!result||!['HEALTHY','ROLLED_BACK'].includes(result.status)||!is(result.proof,/^[A-Za-z0-9_-]{86}$/))return {status:'UNVERIFIED'};
   const after=observation(result.observed), expected=result.status==='HEALTHY'?p:before;
   if(after.startId===before.startId||after.sequence!==expected.sequence||after.version!==expected.version||after.packageSha256!==expected.packageSha256)fail('OTA_RESTART_UNVERIFIED');
   const outcome=result.status==='HEALTHY'?'SUCCEEDED':'ROLLED_BACK';
   const status=field(await call(API,{action:'finish',targetId:p.targetId,generation:p.generation,attempt:p.attempt,restartNonce,outcome,healthy:true,...tuple(after),proof:result.proof}),'status');
   return {status:status===outcome?status:'UNVERIFIED'};
  }
  return Object.freeze({
   async prepare(before,claimToken,verifyStage,assignment=null){
    if(assignment!==null&&(!keys(assignment,'targetId','releaseId')||!is(assignment.targetId,UUID)||!is(assignment.releaseId,UUID)))fail('OTA_INVALID_ASSIGNMENT');
    before=observation(before);
    if(!is(claimToken,HASH)||typeof verifyStage!=='function')fail('OTA_INVALID_LOCAL_ATTEMPT');
    const restartNonce=field(await call(API,{action:'baselineChallenge',...tuple(before)}),'restartNonce');
    if(!is(restartNonce,/^[A-Za-z0-9_-]{43}$/)||Buffer.from(restartNonce,'base64url').toString('base64url')!==restartNonce)fail('OTA_CHALLENGE');
    const wire={action:'heartbeat',healthy:true,...tuple(before),restartNonce};
    const proof=await signBaseline({protocol:1,...wire});
    if(!is(proof,/^[A-Za-z0-9_-]{86}$/))fail('OTA_PROOF');
    const pending=field(await call(API,{...wire,proof}),'pending');
    if(typeof pending!=='boolean')fail('OTA_INVALID_RESPONSE');
    await onBaselineAccepted(before);
    if(!pending||(channel==='production'&&!assignment))return {status:'NO_UPDATE'};
    const target=field(await call(API,{action:'claim',claimToken,...(channel==='production'?assignment:{})}),'target');
    if(target===null)return {status:'NO_UPDATE'};
    if(assignment&&(target.targetId??target.id)!==assignment.targetId||assignment&&target.releaseId!==assignment.releaseId)fail('OTA_UNEXPECTED_ASSIGNMENT');
    const release=negotiate(target,{keyId,key,channel},before,clock);
    const zip=await call(ARTIFACT,{targetId:release.targetId,generation:release.generation,claimToken},release.packageBytes);
    if(sha(zip)!==release.packageSha256)fail('OTA_PACKAGE_HASH_MISMATCH');
    const staged=await verifyStage({release,zip});
    if(!staged||staged.status!=='STAGED'||staged.releaseId!==release.releaseId||staged.sequence!==release.sequence||staged.version!==release.version||staged.manifestSha256!==release.manifestSha256)fail('OTA_LOCAL_STAGE_UNVERIFIED');
    const {manifest,signature,packageBytes,...meta}=release;
    return {status:'STAGED',...meta,staged};
   },
   async activate({before,prepared,claimToken,restartNonce,supervise}){
    let armed=false;
    const result=await supervise({prepared,arm:async()=>{
     const ack=field(await call(API,{action:'arm',targetId:prepared.targetId,generation:prepared.generation,claimToken,restartNonce}),'armed');
     if(typeof ack!=='boolean')fail('OTA_INVALID_RESPONSE');
     armed=ack;return armed;
    }});
    return armed?finish(before,prepared,restartNonce,result):{status:'DEFERRED'};
   },
   async resumeFinish({before,prepared,restartNonce,result}){return finish(before,prepared,restartNonce,result);},
  });
}
