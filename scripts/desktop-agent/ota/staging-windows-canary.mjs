// Test-only Windows process adapter. There is no Production/real SAP worker mode.
import {spawn} from 'node:child_process';
import {createHash,createPublicKey,randomUUID,randomBytes} from 'node:crypto';
import {lstat,mkdir,open,readFile,realpath,rename,unlink} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {createStagingSupervisor} from './staging-supervisor.mjs';
import {createStagingOtaTransport,requirePreviewMachineAuth} from './staging-transport.mjs';
const hash=/^[a-f0-9]{64}$/,slot=/^[a-f0-9]{32}$/,version=/^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(?:-[A-Za-z0-9.-]{1,24})?$/;
const origin=/^https:\/\/sig-?activa-[a-z0-9-]+\.vercel\.app$/,keyName=/^[A-Za-z0-9_-]{1,64}$/;
const id=()=>randomUUID().replaceAll('-',''),sha=b=>createHash('sha256').update(b).digest('hex');
const req=v=>{if(!v)throw Error('CANARY_LOCAL_REJECTED');};
const is=(v,r)=>typeof v==='string'&&r.test(v),nat=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const meta=m=>!!m&&is(m.slot,slot)&&nat(m.sequence)&&is(m.version,version)&&[m.manifestSha256,m.packageSha256,m.runnerSha256].every(v=>is(v,hash));
const same=(a,b)=>a&&b&&a.sequence===b.sequence&&a.version===b.version&&a.packageSha256===b.packageSha256;
async function safe(p,type){
 const i=await lstat(p);req(!i.isSymbolicLink()&&(type==='dir'?i.isDirectory():i.isFile())&&resolve(p).toLowerCase()===resolve(await realpath(p)).toLowerCase());return i;
}
async function bytes(p,max=65536){const i=await safe(p,'file');req(i.size>0&&i.size<=max);const v=await readFile(p);req(v.length<=max);return v;}
async function json(p,optional=false){try{return JSON.parse(await bytes(p));}catch(e){if(optional&&e.code==='ENOENT')return null;throw e;}}
async function dir(p){await mkdir(p,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});await safe(p,'dir');return p;}
async function save(p,value){
 const tmp=p+'.tmp-'+id(),f=await open(tmp,'wx',0o600);
 try{await f.writeFile(JSON.stringify(value),'utf8');await f.sync();}finally{await f.close();}
 try{await rename(tmp,p);}finally{await unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}
function helper(pwsh,path,action,input,cap=16384){
 return new Promise((ok,no)=>{
  const p=spawn(pwsh,['-NoLogo','-NoProfile','-NonInteractive','-File',path,'-Action',action],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  let data=[],size=0,done=false;
  const fail=()=>{if(!done){done=true;clearTimeout(timer);p.kill();no(Error('CANARY_HELPER_FAILED'));}};
  const timer=setTimeout(fail,35000);
  p.once('error',fail);p.stdin.on('error',fail);
  p.stdout.on('data',v=>{size+=v.length;if(size>cap)fail();else data.push(v);});
  p.once('close',code=>{if(done)return;if(code!==0){fail();return;}done=true;clearTimeout(timer);ok(Buffer.concat(data,size).toString('utf8').trim());data=[];});
  p.stdin.end(input===undefined?undefined:JSON.stringify(input));
 });
}
async function run(pwsh){
 req(process.platform==='win32'&&isAbsolute(pwsh)&&basename(pwsh).toLowerCase()==='pwsh.exe');
 const root=join(process.env.LOCALAPPDATA??'','SIGActiva','DesktopAgentOtaStaging');
 req(isAbsolute(root));await safe(root,'dir');
 const cfg=await json(join(root,'staging-config.json'));
 req(cfg&&Object.keys(cfg).sort().join(',')==='keyId,origin'&&is(cfg.origin,origin)&&is(cfg.keyId,keyName));
 const pinnedOrigin=process.env.SIG_OTA_PINNED_PREVIEW_ORIGIN,machineOidc=process.env.SIG_OTA_VERCEL_OIDC_TOKEN;
 delete process.env.SIG_OTA_VERCEL_OIDC_TOKEN;
 requirePreviewMachineAuth(cfg.origin,pinnedOrigin,machineOidc,Date.now(),120);
 const pem=(await bytes(join(root,'publisher.pem'),8192)).toString('utf8'),key=createPublicKey(pem);
 req(key.asymmetricKeyType==='rsa'&&key.asymmetricKeyDetails.modulusLength>=2048);
 const jwk=key.export({format:'jwk'}),modulus=Buffer.from(jwk.n,'base64url').toString('base64'),exponent=Buffer.from(jwk.e,'base64url').toString('base64');
 const bridge=join(dirname(fileURLToPath(import.meta.url)),'Invoke-StagingOtaCanaryHelper.ps1');
 const token=await helper(pwsh,bridge,'Pair',undefined,128);
 const transport=createStagingOtaTransport({origin:cfg.origin,pinnedOrigin,machineOidc,keyId:cfg.keyId,publicKeyPem:pem,deviceToken:token});
 const slots=await dir(join(root,'slots')),instances=await dir(join(root,'instances')),inbox=await dir(join(root,'inbox'));
 const pointer=join(root,'current.json'),previous=join(root,'previous.json'),floor=join(root,'floor.json'),journalFile=join(root,'attempt.json');
 const journal={read:()=>json(journalFile,true),write:v=>save(journalFile,v),clear:()=>unlink(journalFile).catch(e=>{if(e.code!=='ENOENT')throw e;})};
 let child=null,held=false,closing=false,generation=0;
 async function signedRunner(m){
  req(meta(m));const d=join(slots,m.slot);await safe(d,'dir');
  const runner=join(d,'Run-DesktopAgent.ps1');req(sha(await bytes(runner,2*1024*1024))===m.runnerSha256);return runner;
 }
 async function signedPanel(m){
  if(m.sequence!==2)return null;
  req(is(m.panelSha256,hash));
  const panel=join(slots,m.slot,'AgentControlPanel.ps1');
  req(sha(await bytes(panel,2*1024*1024))===m.panelSha256);
  return panel;
 }
 async function readSlot(file){const m=await json(file);await signedRunner(m);await signedPanel(m);return m;}
 async function verify(release,zip,highWater){
  req(zip.length<=8*1024*1024&&sha(zip)===release.packageSha256);
  const inboxId=id(),p=join(inbox,inboxId+'.zip');
  const f=await open(p,'wx',0o600);try{await f.writeFile(zip);await f.sync();}finally{await f.close();}
  let r;try{r=JSON.parse(await helper(pwsh,bridge,'Verify',{inboxId,highWater,modulus,exponent,releaseId:release.releaseId,sequence:release.sequence,
    version:release.version,manifestSha256:release.manifestSha256,manifest:release.manifest.toString('base64'),signature:release.signature.toString('base64')}));}
  finally{await unlink(p);}
  req(r.status==='STAGED'&&r.releaseId===release.releaseId&&r.sequence===release.sequence&&r.version===release.version&&r.manifestSha256===release.manifestSha256);
  const m={slot:r.slot,sequence:r.sequence,version:r.version,manifestSha256:r.manifestSha256,runnerSha256:r.runnerSha256,packageSha256:release.packageSha256};
  if(m.sequence===2){
   const manifest=JSON.parse(release.manifest);
   const panels=manifest.files.filter(x=>x.path==='AgentControlPanel.ps1');
   req(panels.length===1&&is(panels[0].sha256,hash));
   m.panelSha256=panels[0].sha256;
  }
  await signedRunner(m);await signedPanel(m);return {...r,meta:m,generation:++generation};
 }
 async function seed(){
  const d=join(root,'seed');await safe(d,'dir');
  const manifest=await bytes(join(d,'manifest.json')),signature=await bytes(join(d,'manifest.sig'),1024),zip=await bytes(join(d,'release.zip'),8*1024*1024);
  const m=JSON.parse(manifest);req(nat(m.sequence)&&is(m.version,version)&&is(m.packageSha256,hash));
  const stage=await verify({...m,manifest,signature,manifestSha256:sha(manifest)},zip,0);
  await save(pointer,stage.meta);
 }
 async function observe(){
  const c=child;if(!c||c.failed||c.p.exitCode!==null||c.p.signalCode!==null)return null;
  let proof;try{proof=await json(join(c.dir,'health.json'),true);}catch{return null;}
  const age=Date.now()-Date.parse(proof?.checkedUtc);
  if(!proof||proof.challenge!==c.challenge||proof.startId!==c.startId||proof.pid!==c.p.pid||!(age>=0&&age<25000))return null;
  return {startId:c.startId,sequence:c.meta.sequence,version:c.meta.version,packageSha256:c.meta.packageSha256,healthy:true};
 }
 async function launch(m){
  req(!child);const runner=await signedRunner(m),panel=await signedPanel(m);
  const startId=randomUUID(),instance=startId.replaceAll('-',''),d=await dir(join(instances,instance)),challenge=randomBytes(32).toString('hex');
  const p=spawn(pwsh,['-NoLogo','-NoProfile','-NonInteractive','-File',runner,'-Origin',cfg.origin,'-Instance',instance,'-Challenge',challenge,
   '-PackageSha256',m.packageSha256,'-Version',m.version,'-Sequence',String(m.sequence),'-OwnerPid',String(process.pid)],{windowsHide:true,stdio:'ignore',env:{...process.env,SIG_OTA_VERCEL_OIDC_TOKEN:machineOidc}});
  const c=child={p,dir:d,meta:m,startId,challenge,failed:false};p.once('error',()=>{c.failed=true;});
  const deadline=Date.now()+32000;
  while(!c.failed&&p.exitCode===null&&p.signalCode===null&&Date.now()<deadline){const r=await observe();if(r){
   if(panel){
    const env={...process.env};
    delete env.SIG_OTA_VERCEL_OIDC_TOKEN;
    const visual=c.visual=spawn(pwsh,['-NoLogo','-NoProfile','-STA','-File',panel,'-OtaVisualOnly'],{windowsHide:true,stdio:'ignore',env});
    let failed=false;visual.once('error',()=>{failed=true;});
    await sleep(1200);if(failed||visual.exitCode!==null||visual.signalCode!==null)return null;
   }
   return r;
  }await sleep(200);}
  return null;
 }
 async function stop(){
  const c=child;if(!c)return true;
  if(c.visual&&c.visual.exitCode===null&&c.visual.signalCode===null)c.visual.kill();
  if(!c.failed&&c.p.exitCode===null&&c.p.signalCode===null){
   const f=await open(join(c.dir,'stop'),'a',0o600);await f.close();
   const deadline=Date.now()+19000;
   while(!c.failed&&c.p.exitCode===null&&c.p.signalCode===null&&Date.now()<deadline)await sleep(150);
   if(!c.failed&&c.p.exitCode===null&&c.p.signalCode===null)return false;
  }
  child=null;return true;
 }
 async function restore(before,from){
  req(same(before,from));if(!await stop())return null;
  await save(pointer,from);
  const fresh=await launch(from);return fresh?{status:'ROLLED_BACK',observed:fresh}:null;
 }
 const local={
  observe,async acquireIdle(){
   // This inert adapter never opens SAP or dispatches a job; one named
   // Windows mutex also spans the wrapper's whole lifetime.
   if(held||closing)return null;
   held=true;return {release:async()=>{held=false;}};
  },
  async stage({release,zip}){
   const current=await readSlot(pointer),high=(await json(floor,true))?.sequence??0;
   req(high===0||nat(high));return verify(release,zip,Math.max(current.sequence,high));
  },
  async activateVerified({before,prepared,verifiedStage}){
   const current=await observe(),old=await readSlot(pointer),next=verifiedStage?.meta;
   if(!held||verifiedStage?.generation!==generation||!same(current,before)||current.startId!==before.startId||!same(old,before)||!same(next,prepared))return null;
   await signedRunner(next);
   await save(previous,old);await save(floor,{sequence:next.sequence});
   if(!await stop())return null;
   await save(pointer,next);
   const result=await launch(next);
   return result?{status:'HEALTHY',observed:result}:restore(before,old);
  },
  async recover({before,prepared}){
   if(!held)return null;
   const current=await readSlot(pointer);
   if(same(current,before))return restore(before,current);
   if(!same(current,prepared))return null;
   return restore(before,await readSlot(previous));
  },
 };
 const controller=createStagingSupervisor({transport,local,journal});
 if(await json(pointer,true)===null)await seed();
 const boot=await journal.read();
 // Never start an unproven slot after a crash between arm and durable result.
 if(boot?.phase!=='ARMED'&&!await launch(await readSlot(pointer))){await stop();throw Error('CANARY_FIRST_HEALTH_CHECK_FAILED');}
 process.on('SIGINT',()=>{closing=true;});process.on('SIGTERM',()=>{closing=true;});
 try{while(!closing){await controller.cycle();if(!closing)await sleep(10000);}}
 finally{if(!await stop())process.exitCode=1;}
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
 run(process.argv[2]).catch(()=>{process.stderr.write('Staging OTA canary stopped without a confirmed result.\n');process.exitCode=1;});
