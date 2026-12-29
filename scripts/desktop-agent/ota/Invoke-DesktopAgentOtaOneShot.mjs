// Detached, assignment-bound Windows updater. Only the local Desktop Agent launches this entry point.
import {spawn} from 'node:child_process';
import {lstat,readFile,realpath,open,rename,unlink} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createPublicKey,createHash} from 'node:crypto';
import {openDesktopAgentOtaJournal} from './desktop-agent-ota-journal.mjs';
import {createDesktopAgentOtaTransport} from './desktop-agent-ota-transport.mjs';
import {createDesktopAgentOtaSupervisor,otaDiagnosticCode} from './desktop-agent-ota-supervisor.mjs';
const digest=async path=>createHash('sha256').update(await readFile(path)).digest('hex');
const here=dirname(fileURLToPath(import.meta.url)),MAX=131072;
const fail=(code)=>{throw Error(code);};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const lower=x=>resolve(x).toLowerCase();
async function safePath(path,directory){
 if(typeof path!=='string'||!isAbsolute(path)||path.startsWith('\\\\'))fail('OTA_LOCAL_PATH');
 const st=await lstat(path),p=await realpath(path);
 if(st.isSymbolicLink()||lower(p)!==lower(path)||(directory?!st.isDirectory():!st.isFile()))fail('OTA_LOCAL_PATH');
 return p;
}
async function config(path){
 const p=await safePath(path,false),st=await lstat(p);if(st.size<1||st.size>MAX)fail('OTA_LOCAL_PROFILE');
 const c=JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
 const channel=c?.ExpectedChannel;
 if(!plain(c)||!['production','staging'].includes(channel)||c.Origin!==c.PinnedOrigin||
  !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(c.Origin??'')||!id(c.DeviceId)||!(/^[a-f0-9]{32}$/.test(c.InstallId??''))||
  typeof c.SignerKeyId!=='string'||!c.SignerKeyId.startsWith(channel==='production'?'ota-prod-':'ota-staging-'))fail('OTA_LOCAL_PROFILE');
 if(channel==='production'?c.Origin!=='https://sigactiva.vercel.app':!/^https:\/\/sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$/.test(c.Origin))fail('OTA_LOCAL_ORIGIN');
 const state=await safePath(c.Root,true),spool=await safePath(join(c.Root,'inbox'),true),ps=await safePath(c.PowerShell,false);
 const runtime=await safePath(c.RuntimeRoot,true);
 if(lower(dirname(spool))!==lower(state)||basename(ps).toLowerCase()!=='pwsh.exe'||
    lower(p)!==lower(join(state,'ota-profile.json'))||lower(here)!==lower(join(runtime,'ota'))||
    lower(state)!==lower(join(dirname(runtime),'DesktopAgentOta-'+channel+'-'+c.InstallId))||
    !/^[a-f0-9]{64}$/.test(c.PowerShellSha256??'')||!(/^[a-f0-9]{64}$/.test(c.OneShotProcessSha256??''))||
    await digest(ps)!==c.PowerShellSha256)fail('OTA_LOCAL_PROFILE');
 const rsa=createPublicKey({key:{kty:'RSA',n:Buffer.from(c.PublisherModulus,'base64').toString('base64url'),e:Buffer.from(c.PublisherExponent,'base64').toString('base64url')},format:'jwk'});
 if((rsa.asymmetricKeyDetails?.modulusLength??0)<3072)fail('OTA_LOCAL_PIN');
 return {...c,p,state,spool,ps,channel,publisherPem:rsa.export({format:'pem',type:'spki'})};
}
function bridge(c,script,args){
 let active=null,dead=false,buffer=Buffer.alloc(0);const env={...process.env};
 delete env.VERCEL_OIDC_TOKEN;delete env.SIG_OTA_PREVIEW_OIDC;delete env.NODE_OPTIONS;delete env.NODE_PATH;
 const proc=spawn(c.ps,['-NoLogo','-NoProfile','-NonInteractive','-File',script,'-LocalProfilePath',c.p,'-RpcMode','-TargetId',args.targetId,'-ReleaseId',args.releaseId,
  '-BaselineStartId',args.baselineStartId,'-OwnerPid',args.ownerPid,'-LocalNonce',args.localNonce],
  {env,cwd:here,windowsHide:true,stdio:['pipe','pipe','ignore']});
 const failActive=()=>{dead=true;const current=active;active=null;if(current){clearTimeout(current.timer);current.reject(Error('OTA_HOST_UNAVAILABLE'));}if(!proc.stdin.destroyed)proc.stdin.end();};
 proc.on('error',failActive);proc.on('exit',failActive);proc.stdin.on('error',failActive);
 proc.stdout.on('data',chunk=>{
  if(dead)return;
  if(buffer.length+chunk.length>MAX)return failActive();
  buffer=Buffer.concat([buffer,chunk]);const at=buffer.indexOf(10);
  if(at<0)return;
  if(!active||at!==buffer.length-1)return failActive();
  let x;try{x=JSON.parse(buffer.subarray(0,at).toString('utf8'));}catch{return failActive();}
  buffer=Buffer.alloc(0);
  if(!plain(x)||x.id!==active.id||typeof x.ok!=='boolean')return failActive();
  const {resolve,reject,timer}=active;active=null;clearTimeout(timer);
  if(x.ok)resolve(x.value);else reject(Error('OTA_HOST_REJECTED'));
 });
 const call=(action,args={})=>new Promise((resolve,reject)=>{
  if(dead||active){reject(Error('OTA_HOST_UNAVAILABLE'));return;}
  const id=randomUUID(),wire=JSON.stringify({id,action,args});
  if(Buffer.byteLength(wire)>MAX){reject(Error('OTA_HOST_LIMIT'));return;}
  const timer=setTimeout(failActive,action==='activate'||action==='recover'?120000:30000);
  active={id,timer,resolve,reject};proc.stdin.write(wire+'\n','utf8');
 });
 return {call,alive:()=>!dead,close:()=>{if(!proc.stdin.destroyed)proc.stdin.end();}};
}
async function put(file,bytes,cap){
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>cap)fail('OTA_SPOOL_LIMIT');
 const f=await open(file,'wx',0o600);
 try{await f.writeFile(bytes);await f.sync();}finally{await f.close();}
}
async function main(){
 if(process.platform!=='win32'||process.argv.length!==8)fail('OTA_WINDOWS_PROFILE_REQUIRED');
 const [profile,targetId,releaseId,baselineStartId,ownerPid,localNonce]=process.argv.slice(2);
 if(![targetId,releaseId,baselineStartId].every(x=>id(x)&&x!=='00000000-0000-0000-0000-000000000000')||
    !/^[1-9][0-9]{0,9}$/.test(ownerPid)||Number(ownerPid)>2147483647||!(/^[a-f0-9]{32}$/.test(localNonce)))fail('OTA_ASSIGNMENT');
 const c=await config(profile),script=await safePath(join(here,'Invoke-DesktopAgentOtaOneShotProcess.ps1'),false);
 if(await digest(script)!==c.OneShotProcessSha256)fail('OTA_SCRIPT_PIN');
 const exact=p=>p?.targetId===targetId&&p?.releaseId===releaseId;
 const backing=await openDesktopAgentOtaJournal(c.state);
 const journal={...backing,read:async()=>{
  const x=await backing.read();
  if(x!==null&&(!exact(x.prepared)||x.before?.startId!==baselineStartId))fail('OTA_OTHER_ATTEMPT');
  return x;
 }};
 const host=bridge(c,script,{targetId,releaseId,baselineStartId,ownerPid,localNonce});
 let handedOff=false;
 const spooled=[];
 let diagnosticWritten=false;
 let framingCode=null;
 // A single bounded, sanitized record in the already verified local state root.
 // Atomic replacement never follows a destination link; no credentials or IDs.
 const diagnostic=async ({phase,code})=>{
  const target=join(c.state,'ota-last-diagnostic.json'),temp=join(c.state,'.diagnostic-'+randomUUID()+'.tmp');
  try{
   const previous=await lstat(target).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
   if(previous&&(!previous.isFile()||previous.isSymbolicLink()))return;
   await put(temp,Buffer.from(JSON.stringify({at:new Date().toISOString(),phase,code})),1024);
   await rename(temp,target);diagnosticWritten=true;
  }catch{/* An unavailable diagnostic file must not change the result. */}
  finally{await unlink(temp).catch(()=>{});}
 };
 try{
  const deviceToken=await host.call('readDeviceToken');
  const machineOidc=c.channel==='staging'?await host.call('readPreviewOidc'):undefined;
  const transport=createDesktopAgentOtaTransport({origin:c.Origin,pinnedOrigin:c.PinnedOrigin,channel:c.channel,machineOidc,
   deviceToken,keyId:c.SignerKeyId,publicKeyPem:c.publisherPem,signBaseline:wire=>host.call('signBaseline',wire),onFraming:code=>{if(code==='OTA_HTTP_LENGTH_ABSENT')framingCode=code;}});
  const local={
   observe:async()=>{
    const observed=await host.call('observe');
    if(!handedOff&&observed?.startId!==baselineStartId)return null;
    return observed;
   },
   acquireIdle:async()=>await host.call('reserve')===true?{release:()=>host.call('release')}:null,
   stage:async({release,zip})=>{
    if(!exact(release))fail('OTA_ASSIGNMENT');
    const spoolId=randomUUID().replaceAll('-',''), path=join(c.spool,spoolId),{manifest,signature,...meta}=release;
    for(const [suffix,bytes,cap] of [['.zip',zip,8388608],['.manifest.json',manifest,65536],['.manifest.sig',signature,1024]]){
     await put(path+suffix,bytes,cap);spooled.push(path+suffix);
    }
    return host.call('stage',{spoolId,release:meta});
   },
   activateVerified:async({before,prepared,restartNonce})=>{
    const saved=await journal.read();
    if(handedOff||!exact(prepared)||saved?.phase!=='ARMED'||saved.restartNonce!==restartNonce||
       saved.prepared.generation!==prepared.generation||saved.prepared.attempt!==prepared.attempt||
       saved.prepared.manifestSha256!==prepared.manifestSha256)fail('OTA_ARM_NOT_DURABLE');
    await new Promise((ok,bad)=>process.stdout.write('ARMED:'+localNonce+'\n',err=>err?bad(err):ok()));
    handedOff=true;
    return host.call('activate',{before,prepared,restartNonce});
   },
   // An older attempt is never acknowledged again. Recovery must be independently
   // proven by the local host; absence of proof leaves the durable journal intact.
   recover:async args=>{const result=await host.call('recover',args);if(result?.observed?.healthy===true)handedOff=true;return result;},
  };
  const result=await createDesktopAgentOtaSupervisor({transport,local,journal,onDiagnostic:diagnostic}).cycle({targetId,releaseId});
  if(!['SUCCEEDED','ROLLED_BACK','NO_UPDATE','DEFERRED'].includes(result.status))fail('OTA_UNVERIFIED');
  if(!diagnosticWritten&&framingCode)await diagnostic({phase:'artifact',code:framingCode});
 }catch(error){
  if(!diagnosticWritten)await diagnostic({phase:'cycle',code:otaDiagnosticCode(error)});
  throw error;
 }finally{
  host.close();
  // After an interrupted armed attempt, retain spool evidence for recovery.
  if(await journal.read()===null)for(const path of spooled)await unlink(path).catch(()=>{});
 }
}
main().catch(()=>{process.stderr.write('SIG Activa OTA: hasil tidak terverifikasi.\n');process.exitCode=1;});
