/**
 * Transport/activation coordinator for the locally pinned environment. Trusted local bootstrap
 * owns the named supervisor mutex, journal and worker reservation. No network
 * input supplies executable paths, process commands or callback definitions.
 */
import {randomBytes} from 'node:crypto';
const TOKEN=/^[a-f0-9]{64}$/;
const ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const VERSION=/^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-[A-Za-z0-9.-]{1,50})?$/;
const nat=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const is=(re,s)=>typeof s==='string'&&re.test(s);
const obs=o=>!!o&&is(ID,o.startId)&&nat(o.sequence)&&is(VERSION,o.version)&&is(TOKEN,o.packageSha256)&&o.healthy===true;
const same=(a,b)=>a.sequence===b.sequence&&a.version===b.version&&a.packageSha256===b.packageSha256;
const payload=p=>!!p&&p.status==='STAGED'&&is(ID,p.targetId)&&is(ID,p.releaseId)&&is(ID,p.generation)&&nat(p.attempt)&&nat(p.sequence)&&is(VERSION,p.version)&&is(TOKEN,p.manifestSha256)&&is(TOKEN,p.packageSha256);
const unknown=()=>({status:'UNVERIFIED'});
const evidence=(r,o)=>!!o&&is(/^[A-Za-z0-9_-]{86}$/,o.proof)&&obs(o.observed)&&o.observed.startId!==r.before.startId&&
 ((o.status==='HEALTHY'&&same(o.observed,r.prepared))||(o.status==='ROLLED_BACK'&&same(o.observed,r.before)));
const record=r=>!!r&&['ARM_REQUESTED','ARMED','RESULT'].includes(r.phase)&&obs(r.before)&&payload(r.prepared)&&
 r.prepared.sequence>r.before.sequence&&is(TOKEN,r.restartNonce)&&(r.phase!=='RESULT'||evidence(r,r.result));
const terminal=o=>o.status==='SUCCEEDED'||o.status==='ROLLED_BACK';

export function createDesktopAgentOtaSupervisor({transport,local,journal,nonce=()=>randomBytes(32).toString('hex')}){
 let running=false;
 return Object.freeze({
  async cycle(expectedAssignment=null){
   if(expectedAssignment!==null&&(!is(ID,expectedAssignment.targetId)||!is(ID,expectedAssignment.releaseId)))return unknown();
   const matches=x=>expectedAssignment===null||(x.targetId===expectedAssignment.targetId&&x.releaseId===expectedAssignment.releaseId);
   if(running)return {status:'DEFERRED'};
   running=true;
   try{
    const saved=await journal.read();
    // Ambiguous arm acknowledgment may have locked the server. Never repeat
    // or clear it automatically. No local activation has run at this point.
    if(saved!==null&&(!record(saved)||saved.phase==='ARM_REQUESTED'))return unknown();
    if(saved){
     if(!matches(saved.prepared))return unknown();
     const reservation=await local.acquireIdle();
     if(!reservation)return {status:'DEFERRED'};
     try{
      let latest=await journal.read();
      if(latest===null)return {status:'DEFERRED'};
      if(!record(latest)||latest.phase==='ARM_REQUESTED'||
        latest.prepared.targetId!==saved.prepared.targetId||latest.restartNonce!==saved.restartNonce)return unknown();
      if(latest.phase==='ARMED'){
       const result=await local.recover({before:latest.before,prepared:latest.prepared,restartNonce:latest.restartNonce});
       if(!evidence(latest,result))return unknown();
       latest={...latest,phase:'RESULT',result};await journal.write(latest);
      }
      const now=await local.observe();
      if(!obs(now)||!same(now,latest.result.observed))return unknown();
      const result=await transport.resumeFinish({before:latest.before,prepared:latest.prepared,restartNonce:latest.restartNonce,result:latest.result});
      if(terminal(result))await journal.clear();
      return result;
     }finally{await reservation.release();}
    }
    const before=await local.observe();
    if(!obs(before))return {status:'DEFERRED'};
    const claimToken=nonce(),restartNonce=nonce();
    if(!is(TOKEN,claimToken)||!is(TOKEN,restartNonce)||restartNonce===claimToken)return unknown();
    const prepared=await transport.prepare(before,claimToken,bundle=>matches(bundle.release)?local.stage(bundle):null,expectedAssignment);
    if(prepared?.status==='NO_UPDATE')return prepared;
    if(!payload(prepared)||!matches(prepared)||prepared.sequence<=before.sequence)return unknown();
    const reservation=await local.acquireIdle();
    if(!reservation)return {status:'DEFERRED'};
    try{
     if(await journal.read()!==null)return unknown();
     const current=await local.observe();
     if(!obs(current)||!same(current,before)||current.startId!==before.startId)return {status:'DEFERRED'};
     // Never persist credentials, claim secret, payload bytes or supplied paths.
     const {targetId,releaseId,sequence,version,manifestSha256,packageSha256,generation,attempt: attemptNumber}=prepared;
     let attempt={phase:'ARM_REQUESTED',before,restartNonce,prepared:{status:'STAGED',targetId,releaseId,sequence,version,manifestSha256,packageSha256,generation,attempt:attemptNumber}};
     const result=await transport.activate({before,prepared,claimToken,restartNonce,supervise:async({arm})=>{
      await journal.write(attempt);
      if(!await arm()){await journal.clear();return null;}
      attempt={...attempt,phase:'ARMED'};await journal.write(attempt);
      const localResult=await local.activateVerified({before,prepared,verifiedStage:prepared.staged,restartNonce});
      if(!evidence(attempt,localResult))return null;
      attempt={...attempt,phase:'RESULT',result:localResult};await journal.write(attempt);
      return localResult;
     }});
     if(terminal(result))await journal.clear();
     return result;
    }finally{await reservation.release();}
   }catch{return unknown();}
   finally{running=false;}
  },
 });
}

