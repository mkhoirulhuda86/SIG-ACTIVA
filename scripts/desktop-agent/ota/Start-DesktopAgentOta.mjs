// Shared per-user entry point. The install action provides an independently verified local profile.
import {spawn} from 'node:child_process';
import {lstat,readFile,realpath,open,rename,unlink} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createPublicKey} from 'node:crypto';
import {openDesktopAgentOtaJournal} from './desktop-agent-ota-journal.mjs';
import {createDesktopAgentOtaTransport,nativeHttpsRequest} from './desktop-agent-ota-transport.mjs';
import {createDesktopAgentOtaSupervisor} from './desktop-agent-ota-supervisor.mjs';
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
 if(!plain(c)||!['staging','production'].includes(channel)||c.Origin!==c.PinnedOrigin||
  !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(c.Origin??'')||!id(c.DeviceId)||!(/^[a-f0-9]{32}$/.test(c.InstallId??''))||
  typeof c.SignerKeyId!=='string'||!c.SignerKeyId.startsWith(channel==='production'?'ota-prod-':'ota-staging-'))fail('OTA_LOCAL_PROFILE');
 if(channel==='production'&&c.Origin!=='https://sigactiva.vercel.app')fail('OTA_LOCAL_ORIGIN');
 const state=await safePath(c.Root,true),spool=await safePath(join(c.Root,'inbox'),true),ps=await safePath(c.PowerShell,false);
 if(lower(dirname(spool))!==lower(state)||basename(ps).toLowerCase()!=='pwsh.exe')fail('OTA_LOCAL_PROFILE');
 const rsa=createPublicKey({key:{kty:'RSA',n:Buffer.from(c.PublisherModulus,'base64').toString('base64url'),e:Buffer.from(c.PublisherExponent,'base64').toString('base64url')},format:'jwk'});
 if((rsa.asymmetricKeyDetails?.modulusLength??0)<3072)fail('OTA_LOCAL_PIN');
 return {...c,p,state,spool,ps,channel,publisherPem:rsa.export({format:'pem',type:'spki'})};
}
function bridge(c,script){
 let active=null,dead=false,buffer=Buffer.alloc(0);const env={...process.env};
 delete env.VERCEL_OIDC_TOKEN;delete env.SIG_OTA_PREVIEW_OIDC;
 const proc=spawn(c.ps,['-NoLogo','-NoProfile','-NonInteractive','-File',script,'-LocalProfilePath',c.p],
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
async function ackStartup(c,observed){
 if(!id(observed?.startId)||observed.healthy!==true)fail('OTA_STARTUP_ACK');
 const path=join(c.state,'startup-ack.json'),tmp=join(c.state,'.startup-'+randomUUID()+'.tmp');
 try{
  const b=Buffer.from(JSON.stringify({installId:c.InstallId,startId:observed.startId,checkedAt:new Date().toISOString()}));
  await put(tmp,b,2048);await rename(tmp,path);
 }finally{try{await unlink(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
}
async function enrollPairedAgent(c,host,deviceToken,machineOidc){
 if(!id(c.SeedReleaseId))return true; // Initial controlled single-device bootstrap is unchanged.
 const active=await host.call('observe');
 if(!active?.healthy||!id(active.startId))return false;
 const publicKey=await host.call('enrollmentPublicKey');
 if(typeof publicKey!=='string'||!/^[a-zA-Z0-9_-]{50,205}$/.test(publicKey))return false;
 const fields={releaseId:c.SeedReleaseId,sequence:active.sequence,packageSha256:active.packageSha256,startId:active.startId,publicKey};
 const request=async(action,values={})=>{
  const body=Buffer.from(JSON.stringify({protocol:1,action,...fields,...values}));
  const headers={Authorization:'Bearer '+deviceToken,Accept:'application/json','Content-Type':'application/json','Content-Length':String(body.length),'Accept-Encoding':'identity'};
  if(c.channel==='staging'&&machineOidc)headers['x-vercel-trusted-oidc-idp-token']=machineOidc;
  const data=await nativeHttpsRequest({endpoint:c.Origin+'/api/desktop-agent/ota/enroll',method:'POST',headers,body,timeoutMs:15000,maxBytes:4096,exactBytes:null,contentType:'application/json'});
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
 };
 try{
  const fresh=await request('challenge');
  if(fresh?.status==='ALREADY_ENROLLED')return true;
  if(typeof fresh?.nonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(fresh.nonce))return false;
  const proof=await host.call('signEnrollment',{...fields,nonce:fresh.nonce});
  if(typeof proof!=='string'||!/^[A-Za-z0-9_-]{86}$/.test(proof))return false;
  const receipt=await request('confirm',{nonce:fresh.nonce,proof});
  return receipt?.status==='ENROLLED'||receipt?.status==='ALREADY_ENROLLED';
 }catch{return false;}
}
const pause=(ms)=>new Promise(r=>setTimeout(r,ms));
async function main(){
 if(process.platform!=='win32'||process.argv.length!==4||process.argv[2]!=='--profile')fail('OTA_WINDOWS_PROFILE_REQUIRED');
 const c=await config(process.argv[3]),script=await safePath(join(here,'Start-DesktopAgentOtaHost.ps1'),false);
 const journal=await openDesktopAgentOtaJournal(c.state), host=bridge(c,script);
 try{
 const deviceToken=await host.call('readDeviceToken');
 const machineOidc=c.channel==='staging'?await host.call('readPreviewOidc'):undefined;
 let accepted=false;
 const transport=createDesktopAgentOtaTransport({origin:c.Origin,pinnedOrigin:c.PinnedOrigin,channel:c.channel,deviceToken,machineOidc,keyId:c.SignerKeyId,
   publicKeyPem:c.publisherPem,signBaseline:wire=>host.call('signBaseline',wire),onBaselineAccepted:async observed=>{if(!accepted){await ackStartup(c,observed);accepted=true;}}});
 const local={
  observe:()=>host.call('observe'),
  acquireIdle:async()=>await host.call('reserve')===true?{release:()=>host.call('release')}:null,
  stage:async({release,zip})=>{
   const spoolId=randomUUID().replaceAll('-',''),path=join(c.spool,spoolId);
   const {manifest,signature,...meta}=release;
   await put(path+'.zip',zip,8*1024*1024);
   await put(path+'.manifest.json',manifest,128*1024);
   await put(path+'.manifest.sig',signature,1024);
   return host.call('stage',{spoolId,release:meta});
  },
  activateVerified:args=>host.call('activate',{before:args.before,prepared:args.prepared,restartNonce:args.restartNonce}),
  recover:args=>host.call('recover',args),
 };
 const supervisor=createDesktopAgentOtaSupervisor({transport,local,journal});
 let enrolled=!id(c.SeedReleaseId);
 while(host.alive()){
  if(await host.call('pausedOrStopped')===true)return;
  if(!enrolled){enrolled=await enrollPairedAgent(c,host,deviceToken,machineOidc);if(!enrolled){await pause(60000);continue;}}
  await supervisor.cycle();await pause(12000);
 }
 fail('OTA_HOST_UNAVAILABLE');
 }finally{host.close();}
}
main().catch(()=>{process.stderr.write('SIG Activa OTA: supervisor berhenti tanpa hasil terverifikasi.\n');process.exitCode=1;});
