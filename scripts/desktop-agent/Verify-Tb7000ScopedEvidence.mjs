/** Offline replay verifier for typed 7000 jobs. Never runs SAP or publishes. */
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {digestForm} from './Verify-Tb7000FormEvidence.mjs';

const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fileName=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,123}$/;
const roleKey=/^[A-Z][A-Z0-9_]{0,59}$/;
const material=/^\d{10}$/;
const isObject=v=>v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>isObject(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const canonical=v=>Array.isArray(v)?v.map(canonical):isObject(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const normalized=x=>typeof x==='string'?x.replaceAll('-',''):'';
const validScope=s=>exact(s,['companyCode','fiscalYear','fiscalPeriod'])&&s.companyCode==='7000'&&
  Number.isInteger(s.fiscalYear)&&s.fiscalYear>=2000&&s.fiscalYear<=2100&&Number.isInteger(s.fiscalPeriod)&&s.fiscalPeriod>=1&&s.fiscalPeriod<=12;
const requireValue=(v,error)=>{if(!v)throw Error(error);};
const samePath=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const iso=d=>d.toISOString().slice(0,10);
const reference=v=>typeof v==='string'&&v.length>=5&&v.length<=160&&!/^[=+@-]|[\u0000-\u001f\u007f]/.test(v.trim());
export function fiscalWindow(scope){
  requireValue(validScope(scope),'Invalid exact fiscal scope.');
  return {
    postingFrom:iso(new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod-1,1))),
    postingTo:iso(new Date(Date.UTC(scope.fiscalYear,scope.fiscalPeriod,0))),
  };
}
async function directory(path){
  const meta=await lstat(path);
  requireValue(meta.isDirectory()&&!meta.isSymbolicLink()&&samePath(await realpath(path),path),'Untrusted native job directory.');
}
async function file(path,parent,max,after=0){
  path=resolve(path);
  const meta=await lstat(path);
  requireValue(meta.isFile()&&!meta.isSymbolicLink()&&samePath(dirname(path),parent)&&samePath(await realpath(path),path)&&
    meta.size>0&&meta.size<=max&&meta.mtimeMs>=after&&meta.mtimeMs<=Date.now()+5000,'Untrusted or stale native file.');
  return {path,mtime:meta.mtimeMs};
}
async function json(path,parent,max,after=0){
  const item=await file(path,parent,max,after);
  return {...item,data:JSON.parse((await readFile(item.path,'utf8')).replace(/^\uFEFF/,''))};
}
async function sha(path){
  const h=createHash('sha256');for await(const block of createReadStream(path))h.update(block);return h.digest('hex');
}
async function profileFromLocal(path,expected){
  path=resolve(path);
  requireValue(hex.test(expected??''),'No approved native profile hash.');
  const f=await json(path,dirname(path),65536);
  requireValue(await sha(f.path)===expected,'Native profile hash changed.');
  const p=f.data;
  requireValue(exact(p,['protocol','materials','reports','noGi'])&&p.protocol===1&&exact(p.materials,['low','medium'])&&
    Object.values(p.materials).every(v=>material.test(v))&&p.materials.low!==p.materials.medium&&isObject(p.reports)&&
    Object.keys(p.reports).length===14&&Object.hasOwn(p.reports,'KOB1_COAL_GI')&&Object.hasOwn(p.reports,'M1_TB'),
    'Unexpected native profile structure.');
  for(const [key,r] of Object.entries(p.reports)){
    requireValue(roleKey.test(key)&&exact(r,['module','transaction','selector','companyCode','usesPostingWindow','itemSelection','allowsNoData'])&&
      roleKey.test(r.module)&&roleKey.test(r.transaction)&&typeof r.selector==='string'&&r.selector.length>0&&r.selector.length<=128&&r.selector.trim()===r.selector&&['7000','2000'].includes(r.companyCode)&&
      typeof r.usesPostingWindow==='boolean'&&typeof r.allowsNoData==='boolean'&&(r.itemSelection===null||r.itemSelection==='ALL_ITEMS'),
      'Invalid approved report profile.');
  }
  requireValue(p.reports.KOB1_COAL_GI.usesPostingWindow&&p.reports.KOB1_COAL_GI.companyCode==='7000'&&
    !p.reports.KOB1_COAL_GI.allowsNoData&&p.reports.M1_TB.companyCode==='7000'&&!p.reports.M1_TB.allowsNoData,
    'The native scope does not support the coal or trial balance control.');
  requireValue(p.noGi===null||(exact(p.noGi,['collectorSha256','plant'])&&hex.test(p.noGi.collectorSha256)&&/^\d{4}$/.test(p.noGi.plant)),
    'Invalid independent no-GI collector profile.');
  return p;
}
const proofFields=['protocol','jobId','scope','sourceSha256','collectorSha256','kob1Sha256','m1Sha256','mb51Sha256',
  'material','plant','postingFrom','postingTo','movementSelection','selectionVerified','exportComplete','kob1DetailRows',
  'm1NonzeroRows','m1ExplicitRows','mb51NativeRows','rows'];
function sortedProof(p){return {...p,rows:[...p.rows].sort((a,b)=>a.rowSha256.localeCompare(b.rowSha256))};}
async function verifiedOmission({form,independent,observation,p,scope,jobId,native,cap,after}){
  const window=fiscalWindow(scope);
  const source=cap.reports.KOB1_COAL_GI.sha256,m1=cap.reports.M1_TB.sha256;
  const sane=v=>exact(v,proofFields)&&v.protocol===1&&v.jobId===jobId&&equal(v.scope,scope)&&
    v.sourceSha256===source&&v.kob1Sha256===source&&v.m1Sha256===m1&&hex.test(v.mb51Sha256)&&
    p.noGi&&v.collectorSha256===p.noGi.collectorSha256&&normalized(v.material)===p.materials.medium&&v.plant===p.noGi.plant&&
    new Set([v.collectorSha256,source,m1,v.mb51Sha256]).size===4&&v.postingFrom===window.postingFrom&&v.postingTo===window.postingTo&&
    v.movementSelection==='ALL'&&v.selectionVerified===true&&v.exportComplete===true&&v.kob1DetailRows===0&&v.m1NonzeroRows===0&&
    Number.isSafeInteger(v.m1ExplicitRows)&&v.m1ExplicitRows>0&&v.m1ExplicitRows<=100000&&
    Number.isSafeInteger(v.mb51NativeRows)&&v.mb51NativeRows>0&&v.mb51NativeRows<=300&&Array.isArray(v.rows)&&v.rows.length===v.mb51NativeRows&&
    v.rows.every(row=>exact(row,['rowSha256','material','plant','postingDate','movementType'])&&hex.test(row.rowSha256)&&
      row.material===v.material&&row.plant===v.plant&&/^\d{4}-\d{2}-\d{2}$/.test(row.postingDate)&&
      row.postingDate>=window.postingFrom&&row.postingDate<=window.postingTo&&/^\d{3}$/.test(row.movementType)&&
      !['261','262'].includes(row.movementType))&&new Set(v.rows.map(r=>r.rowSha256)).size===v.rows.length;
  requireValue(sane(form)&&sane(independent)&&equal(sortedProof(form),sortedProof(independent))&&
    exact(observation,['protocol','jobId','scope','rawFile','rawSha256','proof'])&&observation.protocol===1&&observation.jobId===jobId&&
    equal(observation.scope,scope)&&fileName.test(observation.rawFile)&&observation.rawSha256===form.mb51Sha256&&
    !Object.values(cap.reports).some(r=>r.file.toLowerCase()===observation.rawFile.toLowerCase()),
    'Original MB51/KOB1/M1 proof cannot establish absence of production GI.');
  const raw=await file(join(native,observation.rawFile),native,25*1024*1024,after);
  requireValue(await sha(raw.path)===form.mb51Sha256,'Original MB51 export changed.');
  return p.materials.medium;
}

/** The worker must use its installed profile path/hash, never a server-supplied script or profile. */
export async function verifyScopedEvidence({root,jobId,requestedScope,profilePath,profileSha256,formPath,independentProofPath}){
  requireValue(uuid.test(jobId)&&validScope(requestedScope),'Invalid original job or scope.');
  root=resolve(root);
  requireValue(basename(root)===jobId,'Job directory is not the original job.');
  await directory(root);
  const native=join(root,'tb7000-native');await directory(native);
  const p=await profileFromLocal(profilePath,profileSha256);
  const request=await json(join(root,'request.json'),root,65536);
  requireValue(equal(request.data,requestedScope),'Saved original request has the wrong scope.');
  const capItem=await json(join(native,'verified-sap-capture.json'),native,65536),cap=capItem.data;
  const capScope={companyCode:cap.companyCode,fiscalYear:cap.fiscalYear,fiscalPeriod:cap.fiscalPeriod};
  requireValue(cap.status==='SAP_CAPTURE_VERIFIED'&&cap.protocol===1&&equal(capScope,requestedScope)&&
    /^[a-f0-9]{32}$/.test(cap.nonce??'')&&Number.isSafeInteger(cap.startedEpoch)&&cap.startedEpoch>0&&
    hex.test(cap.manifestSha256??'')&&cap.requestSha256===await sha(request.path)&&exact(cap.reports,Object.keys(p.reports))&&
    capItem.mtime>=cap.startedEpoch*1000,'Original native capture changed or is incomplete.');
  const cutoff=cap.startedEpoch*1000, modules=new Map(), used=new Set(), window=fiscalWindow(requestedScope);
  for(const [key,spec] of Object.entries(p.reports)){
    if(!modules.has(spec.module)){
      const meta=(await json(join(native,spec.module+'-module.json'),native,65536,cutoff)).data;
      requireValue(meta.nonce===cap.nonce&&isObject(meta.reports),'Original module receipt changed.');
      modules.set(spec.module,meta.reports);
    }
    const r=cap.reports[key];
    requireValue(isObject(r)&&equal(r,modules.get(spec.module)[key])&&r.transaction===spec.transaction&&r.selector===spec.selector&&
      r.observedCompanyCode===spec.companyCode&&r.observedFiscalYear===requestedScope.fiscalYear&&r.observedFiscalPeriod===requestedScope.fiscalPeriod&&
      Number.isSafeInteger(r.rowCount)&&r.rowCount>=0&&(r.rowCount>0?r.nativeNoData!==true:spec.allowsNoData&&r.nativeNoData===true)&&
      typeof r.resultEvidence==='string'&&r.resultEvidence.trim()&&fileName.test(r.file??'')&&!used.has(r.file.toLowerCase())&&
      hex.test(r.sha256??'')&&(!spec.usesPostingWindow||(r.observedPostingFrom===window.postingFrom&&r.observedPostingTo===window.postingTo))&&
      (spec.itemSelection===null||r.observedItemSelection===spec.itemSelection),'Native report receipt scope or identity differs.');
    used.add(r.file.toLowerCase());
    const artifact=await file(join(native,r.file),native,25*1024*1024,cutoff);
    requireValue(await sha(artifact.path)===r.sha256,'Original native report bytes changed.');
  }
  requireValue([...modules.values()].reduce((n,r)=>n+Object.keys(r).length,0)===Object.keys(p.reports).length,
    'Unexpected native module report.');
  const sourceSha256=cap.reports.KOB1_COAL_GI.sha256;
  const captureSha256=await sha(capItem.path);
  const common={protocol:1,jobId,scope:requestedScope,sourceSha256,captureSha256,profileSha256,window};
  if(!formPath){
    requireValue(!independentProofPath,'Unexpected form-only proof.');
    return common;
  }
  requireValue(samePath(resolve(formPath),join(root,'form-resume.json')),'Unexpected authenticated form location.');
  const formItem=await json(formPath,root,65536,cutoff), f=formItem.data;
  const keys=['protocol','jobId','scope','sourceSha256','masterRevision','submittedAt','prices','giCorrection',
    'adjustments','inputsSha256','baselineAdjustmentSha256'];
  if(Object.hasOwn(f,'dmoNoProductionGi'))keys.push('dmoNoProductionGi');
  requireValue(exact(f,keys)&&f.protocol===1&&f.jobId===jobId&&equal(f.scope,requestedScope)&&f.sourceSha256===sourceSha256&&
    Number.isSafeInteger(f.masterRevision)&&f.masterRevision>0&&Number.isSafeInteger(f.submittedAt)&&f.submittedAt>=cutoff&&
    hex.test(f.baselineAdjustmentSha256??'')&&hex.test(f.inputsSha256??'')&&digestForm(f)===f.inputsSha256&&
    Array.isArray(f.adjustments)&&exact(f.giCorrection,['rule','reference'])&&reference(f.giCorrection.reference)&&
    ['NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI'].includes(f.giCorrection.rule),'Authenticated form changed or is out of scope.');
  let omittedMaterial=null;
  if(Object.hasOwn(f,'dmoNoProductionGi')){
    requireValue(f.giCorrection.rule==='NO_GI_CORRECTION'&&independentProofPath&&
      samePath(resolve(independentProofPath),join(root,'dmo-no-production-gi-recomputed.json')),
      'A price omission needs an independent same-job recomputation and no GI netting.');
    const independently=(await json(independentProofPath,root,128*1024,Math.max(formItem.mtime,Date.now()-300000))).data;
    omittedMaterial=await verifiedOmission({form:f.dmoNoProductionGi,independent:independently.proof,
      observation:independently,p,scope:requestedScope,jobId,native,cap,after:cutoff});
  }else requireValue(!independentProofPath,'Independent omission evidence has no signed form binding.');
  const required=[p.materials.low,...(omittedMaterial?[]:[p.materials.medium])].sort();
  requireValue(Array.isArray(f.prices)&&equal(f.prices.map(v=>normalized(v?.material)).sort(),required)&&
    f.prices.every(v=>exact(v,['material','price','unit','reference'])&&v.unit==='IDR/TON'&&
      /^(?:0|[1-9]\d{0,9})\.\d{4}$/.test(v.price)&&Number(v.price)>0&&reference(v.reference)),
    'Both native material prices are required unless verified evidence authorizes one omission.');
  return {...common,inputsSha256:f.inputsSha256,omittedMaterial,
    ...(omittedMaterial?{dmoNoProductionGiVerifiedSha256:f.inputsSha256}:{})};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,jobId,year,month,profilePath,profileSha256,formPath,independentProofPath,...extra]=process.argv.slice(2);
  if(extra.length||!/^\d{4}$/.test(year??'')||!/^\d{1,2}$/.test(month??''))process.exit(2);
  verifyScopedEvidence({root,jobId,requestedScope:{companyCode:'7000',fiscalYear:Number(year),fiscalPeriod:Number(month)},
    profilePath,profileSha256,formPath,independentProofPath}).then(v=>console.log(JSON.stringify(v)),
      ()=>{console.error('TB7000_SCOPE_EVIDENCE_REJECTED');process.exitCode=1;});
}
