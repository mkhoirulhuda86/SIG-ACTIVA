import {createPublicKey,verify} from 'node:crypto';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const seq=(n)=>Number.isSafeInteger(n)&&n>0;
export function processProofBytes(d,mode,x){
 return Buffer.from(JSON.stringify(['sigactiva-ota-process-proof-v1',d,mode,x.protocol,x.action,x.startId,x.sequence,x.packageSha256,x.healthy,x.targetId??null,x.generation??null,x.attempt??null,x.restartNonce??null,x.outcome??null]),'utf8');
}
export function createProcessProofVerifier({deviceId,publicKey}){
 try{
  if(typeof deviceId!=='string'||!UUID.test(deviceId)||typeof publicKey!=='string'||publicKey.length>2048)return null;
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null;
  return async ({d,mode,request:x,attempt,requestedSeq,target,baselineBoot,presence})=>{
   if(d!==deviceId||!x||x.protocol!==1||x.healthy!==true||!UUID.test(x.startId??'')||
     !seq(x.sequence)||!HASH.test(x.packageSha256??'')||
     typeof x.proof!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(x.proof))return false;
   if(mode==='baseline'){
    if(x.action!=='heartbeat'||typeof x.restartNonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(x.restartNonce)||Buffer.from(x.restartNonce,'base64url').toString('base64url')!==x.restartNonce||!presence||x.sequence!==presence.seq||x.packageSha256!==presence.package_sha||
       [x.targetId,x.generation,x.attempt,x.outcome].some(v=>v!==undefined))return false;
   }else if(mode==='finish'){
    if(x.action!=='finish'||!HASH.test(x.restartNonce??'')||!UUID.test(x.targetId??'')||!UUID.test(x.generation??'')||
       !UUID.test(baselineBoot??'')||x.startId===baselineBoot||x.targetId!==target||x.attempt!==attempt||!seq(attempt)||
       !seq(requestedSeq)||!['SUCCEEDED','ROLLED_BACK'].includes(x.outcome)||
       (x.outcome==='SUCCEEDED'?x.sequence!==requestedSeq:x.sequence>=requestedSeq))return false;
   }else return false;
   const sig=Buffer.from(x.proof,'base64url');
   return sig.length===64&&sig.toString('base64url')===x.proof&&
     verify('sha256',processProofBytes(d,mode,x),{key,dsaEncoding:'ieee-p1363'},sig);
  };
 }catch{return null;}
}
