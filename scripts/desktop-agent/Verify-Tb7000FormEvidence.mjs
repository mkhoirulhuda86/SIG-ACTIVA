/** Local replay guard for the isolated form worker. No network or SAP UI. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const pin = /^[a-f0-9]{64}$/;
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ascii = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,123}$/;
const exact = (x, fields) => x && typeof x === 'object' && !Array.isArray(x)
  && Object.keys(x).length === fields.length && fields.every(k => Object.hasOwn(x,k));
const reports = new Map([
  ['M1_TB','S_PL0_86000028|7000'],
  ['M2_PROD','S_ALR_87013611|SGK_CCR123'], ['M2_ADUM','S_ALR_87013611|SGK_ADM'],
  ['M2_PASAR','S_ALR_87013611|SGK_PASAR'], ['M2_DRV','S_ALR_87013611|7203810000'],
  ['M2_DRV2000','S_ALR_87013611|SI2000_DRV'], ['M2_WHRPG','S_ALR_87013611|WHRPG'],
  ['M4_STAT_GHOPO','S_ALR_87013611|SGK_PASAR:Statistical'], ['M4_STAT_DRV','S_ALR_87013611|7203810000:Statistical'],
  ['M4_FBL3N_68140005','FBL3N|68140005'], ['M4_FBL3N_68140006','FBL3N|68140006'], ['M4_FBL3N_68140007','FBL3N|68140007'],
  ['KOB1_COAL_GI','KOB1|COAL_GI'], ['CLINKER_RECEIPTS','CKM3N|CLINKER_RECEIPTS'],
]);
function fail(message){throw new Error(message);}
function obj(x){return x && typeof x==='object' && !Array.isArray(x);}
function canonical(x) {
  if(Array.isArray(x)) return x.map(canonical);
  if(obj(x)) return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
  return x;
}
export function digestForm(snapshot) {
  if(!obj(snapshot))fail('Invalid form snapshot.');
  const {inputsSha256,...payload}=snapshot;
  return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');
}
const scope = x => exact(x,['companyCode','fiscalYear','fiscalPeriod'])
  && x.companyCode==='7000' && x.fiscalYear===2026 && x.fiscalPeriod===10;
function samePath(a,b){
  return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
}
async function local(path,parent,max,started=0){
  path=resolve(path);
  const meta=await lstat(path);
  if(!meta.isFile()||meta.isSymbolicLink()||!samePath(dirname(path),parent)||
    !samePath(await realpath(path),path)||meta.size<1||meta.size>max||meta.mtimeMs/1000<started)
    fail('Unsafe, stale, or invalid native artifact.');
  return path;
}
async function json(path,parent,max,started=0){
  return JSON.parse((await readFile(await local(path,parent,max,started),'utf8')).replace(/^\uFEFF/,''));
}
async function sha(path){
  const v=createHash('sha256');
  for await(const buf of createReadStream(path))v.update(buf);
  return v.digest('hex');
}

const proofFields=['protocol','jobId','scope','sourceSha256','collectorSha256','kob1Sha256','m1Sha256','mb51Sha256',
 'material','plant','postingFrom','postingTo','movementSelection','selectionVerified','exportComplete','kob1DetailRows',
 'm1NonzeroRows','m1ExplicitRows','mb51NativeRows','rows'];
const normalMaterial=x=>typeof x==='string'?x.replace(/-/g,''):'';
const maxProofAgeMs=5*60_000;
function verifyNoProductionGi(formProof, recomputed, cap, jobId){
 const kob=cap.reports.KOB1_COAL_GI.sha256, m1=cap.reports.M1_TB.sha256;
 const shape=p=>exact(p,proofFields)&&p.protocol===1&&p.jobId===jobId&&scope(p.scope)&&
   p.sourceSha256===kob&&p.kob1Sha256===kob&&p.m1Sha256===m1&&
   typeof p.collectorSha256==='string'&&pin.test(p.collectorSha256)&&typeof p.mb51Sha256==='string'&&pin.test(p.mb51Sha256)&&
   new Set([p.collectorSha256,p.mb51Sha256,kob,m1]).size===4&&p.material==='112-100-0010'&&p.plant==='7702'&&
   p.postingFrom==='2026-10-01'&&p.postingTo==='2026-10-31'&&p.movementSelection==='ALL'&&
   p.selectionVerified===true&&p.exportComplete===true&&p.kob1DetailRows===0&&p.m1NonzeroRows===0&&
   Number.isSafeInteger(p.m1ExplicitRows)&&p.m1ExplicitRows>0&&p.m1ExplicitRows<=100000&&
   Number.isSafeInteger(p.mb51NativeRows)&&p.mb51NativeRows>0&&p.mb51NativeRows<=300&&
   Array.isArray(p.rows)&&p.rows.length===p.mb51NativeRows&&new Set(p.rows.map(row=>row?.rowSha256)).size===p.rows.length&&
   p.rows.every(row=>exact(row,['rowSha256','material','plant','postingDate','movementType'])&&typeof row.rowSha256==='string'&&pin.test(row.rowSha256)&&
     row.material===p.material&&row.plant===p.plant&&typeof row.postingDate==='string'&&
     /^2026-10-(?:0[1-9]|[12][0-9]|3[01])$/.test(row.postingDate)&&typeof row.movementType==='string'&&
     /^\d{3}$/.test(row.movementType)&&row.movementType!=='261'&&row.movementType!=='262');
 const orderBySha=(a,b)=>a.rowSha256<b.rowSha256?-1:a.rowSha256>b.rowSha256?1:0;
 if(!shape(formProof)||!shape(recomputed)||
    JSON.stringify(canonical(formProof))!==JSON.stringify(canonical({...recomputed,rows:[...recomputed.rows].sort(orderBySha)})))
   fail('Independently recomputed MB51/KOB1 proof differs from the original signed form.');
 return normalMaterial(formProof.material);
}
/** Re-verify the original active-lease capture; do not trust values in the form. */
export async function verifyForm({root,requestPath,jobId,formPath,recomputeNoProductionGi,recomputedProofPath}) {
  if(!id.test(jobId))fail('Invalid original job ID.');
  root=resolve(root);
  const box=await lstat(root);
  if(basename(root)!==jobId||!box.isDirectory()||box.isSymbolicLink()||!samePath(await realpath(root),root))
    fail('Unsafe original job directory.');
  const native=join(root,'tb7000-native');
  if(!samePath(await realpath(native),native)||(await lstat(native)).isSymbolicLink())
    fail('Unsafe native evidence directory.');
  const request=await json(requestPath,root,64*1024);
  if(!scope(request))fail('Wrong October source request.');
  const capPath=join(native,'verified-sap-capture.json');
  const cap=await json(capPath,native,65536);
  if(cap.status!=='SAP_CAPTURE_VERIFIED'||cap.protocol!==1||cap.companyCode!=='7000'||
      cap.fiscalYear!==2026||cap.fiscalPeriod!==10||!/[a-f0-9]{32}/.test(cap.nonce??'')||
      typeof cap.nonce!=='string'||cap.nonce.length!==32||
      !Number.isSafeInteger(cap.startedEpoch)||cap.startedEpoch<=0||
      !pin.test(cap.manifestSha256??'')||!pin.test(cap.requestSha256??'')||
      cap.requestSha256!==await sha(requestPath)||!exact(cap.reports,[...reports.keys()]))
    fail('Original native capture checkpoint changed or mismatched.');
  await local(capPath,native,65536,cap.startedEpoch);
  const moduleReceipts=new Map();
  for(const [key,identity] of reports){
    const module=key.startsWith('M4_STAT_')?'M4_STAT':key.startsWith('M4_FBL3N_')?'M4_FBL3N':key.split('_')[0];
    if(!moduleReceipts.has(module)){
      const receipt=await json(join(native,module+'-module.json'),native,65536,cap.startedEpoch);
      if(receipt.nonce!==cap.nonce||!obj(receipt.reports))
        fail('Native report receipt was not captured in this job: '+module);
      moduleReceipts.set(module,receipt.reports);
    }
    const original=moduleReceipts.get(module)[key];
    if(!original||JSON.stringify(canonical(original))!==JSON.stringify(canonical(cap.reports[key])))
      fail('Native report receipt differs from its original module: '+key);
  }
  if([...moduleReceipts.values()].reduce((n,r)=>n+Object.keys(r).length,0)!==reports.size)
    fail('Original module receipts have extra report details.');
  const used=new Set();
  for(const [key,identity] of reports){
    const r=cap.reports[key];
    if(!obj(r)||identity!==r.transaction+'|'+r.selector||
       r.observedCompanyCode!==(key==='M2_DRV2000'?'2000':'7000')||
       r.observedFiscalYear!==2026||r.observedFiscalPeriod!==10||
       !Number.isSafeInteger(r.rowCount)||r.rowCount<0||
       (r.rowCount===0&&(key!=='M4_FBL3N_68140007'||r.nativeNoData!==true))||
       typeof r.resultEvidence!=='string'||!r.resultEvidence.trim()||
       typeof r.file!=='string'||!ascii.test(r.file)||used.has(r.file.toLowerCase())||
       !pin.test(r.sha256??''))fail('Original report receipt is invalid: '+key);
    if(key.startsWith('M4_FBL3N_')||key==='KOB1_COAL_GI'){
      if(r.observedPostingFrom!=='2026-10-01'||r.observedPostingTo!=='2026-10-31'||
        (key.startsWith('M4_FBL3N_')&&r.observedItemSelection!=='ALL_ITEMS'))
        fail('Original detailed report has a different posting scope: '+key);
    }
    used.add(r.file.toLowerCase());
    const file=await local(join(native,r.file),native,25*1024*1024,cap.startedEpoch);
    if(await sha(file)!==r.sha256)fail('Original native report digest changed: '+key);
  }
  if(formPath===undefined&&(recomputeNoProductionGi!==undefined||recomputedProofPath!==undefined))
    fail('Native proof cannot be used without an original form snapshot.');
  if(formPath===undefined)return {sourceSha256:cap.reports.KOB1_COAL_GI.sha256};
  const snapshot=await json(formPath,root,512*1024,cap.startedEpoch);
  const required=['protocol','jobId','scope','sourceSha256','masterRevision','submittedAt',
    'prices','giCorrection','adjustments','inputsSha256'];
  if(!obj(snapshot))fail('Invalid form snapshot.');
  if(Object.hasOwn(snapshot,'baselineAdjustmentSha256'))required.push('baselineAdjustmentSha256');
  if(Object.hasOwn(snapshot,'dmoInactivity'))required.push('dmoInactivity');
  if(Object.hasOwn(snapshot,'dmoNoProductionGi'))required.push('dmoNoProductionGi');
  if(!exact(snapshot,required)||snapshot.protocol!==1||snapshot.jobId!==jobId||!scope(snapshot.scope)||
    snapshot.sourceSha256!==cap.reports.KOB1_COAL_GI.sha256||
    !Number.isSafeInteger(snapshot.masterRevision)||snapshot.masterRevision<1||
    !Number.isSafeInteger(snapshot.submittedAt)||snapshot.submittedAt<cap.startedEpoch*1000||
    (Object.hasOwn(snapshot,'baselineAdjustmentSha256')&&!pin.test(snapshot.baselineAdjustmentSha256??''))||
    !pin.test(snapshot.inputsSha256??'')||digestForm(snapshot)!==snapshot.inputsSha256)
    fail('Form input digest does not match the original job and native capture.');
  if(Object.hasOwn(snapshot,'dmoInactivity'))
    fail('Inactive DMO requires a verified native plant/material quantity-and-value collector. M1 TB alone cannot attest it.');
  const withProof=Object.hasOwn(snapshot,'dmoNoProductionGi');
  let omitted;
  if(withProof){
    if(snapshot.giCorrection?.rule!=='NO_GI_CORRECTION')fail('A missing-material GI correction is not allowed.');
    if((typeof recomputeNoProductionGi!=='function')===(typeof recomputedProofPath!=='string'))
      fail('Require exactly one fresh independent native proof source.');
    // The supplied callback is owned by the pinned local worker, not the form.
    let independent;
    if(typeof recomputeNoProductionGi==='function'){
      independent=await recomputeNoProductionGi({root,jobId});
    }else{
      // A trusted Windows wrapper must create this exclusive receipt by
      // running the pinned native reparse AFTER writing form-resume.json.
      if(!samePath(resolve(recomputedProofPath),join(root,'dmo-no-production-gi-recomputed.json')))
        fail('The recomputed proof must be in the original job directory.');
      const formTime=(await lstat(formPath)).mtimeMs;
      const proofFile=await local(recomputedProofPath,root,128*1024,Math.max(formTime,Date.now()-maxProofAgeMs)/1000);
      if((await lstat(proofFile)).mtimeMs>Date.now()+5000)fail('Future native proof receipt refused.');
      independent=await json(proofFile,root,128*1024,formTime/1000);
    }
    omitted=verifyNoProductionGi(snapshot.dmoNoProductionGi,independent,cap,jobId);
  }else if(recomputeNoProductionGi!==undefined||recomputedProofPath!==undefined){
    fail('Supplied native proof is not part of an original signed form.');
  }
  const expected=withProof?1:2;
  if(!Array.isArray(snapshot.prices)||snapshot.prices.length!==expected||
    new Set(snapshot.prices.map(x=>normalMaterial(x?.material))).size!==expected||
    !snapshot.prices.every(x=>exact(x,['material','price','unit','reference'])&&
      ['1121000009','1121000010'].includes(normalMaterial(x.material))&&normalMaterial(x.material)!==omitted&&x.unit==='IDR/TON'&&
      typeof x.price==='string'&&/^[1-9]\d{0,9}\.\d{4}$/.test(x.price)&&
      typeof x.reference==='string'&&x.reference.length>=5&&x.reference.length<=160)||
    !exact(snapshot.giCorrection,['rule','reference'])||
    !['NO_GI_CORRECTION','LOW_NET_OF_MEDIUM_GI'].includes(snapshot.giCorrection.rule)||
    typeof snapshot.giCorrection.reference!=='string'||snapshot.giCorrection.reference.length<5||
    snapshot.giCorrection.reference.length>160||!Array.isArray(snapshot.adjustments))
    fail('Without independently verified inactivity both coal prices are required.');
  return {sourceSha256:snapshot.sourceSha256,inputsSha256:snapshot.inputsSha256,
    ...(withProof?{dmoNoProductionGiVerifiedSha256:snapshot.inputsSha256}:{})};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,requestPath,jobId,formPath,recomputedProofPath,...extra]=process.argv.slice(2);
  if(!root||!requestPath||!jobId||extra.length)fail('Expected job folder, request, job ID and form snapshot.');
  verifyForm({root,requestPath,jobId,formPath,recomputedProofPath}).then(v=>console.log(JSON.stringify(v))).catch(e=>{
    console.error(e.message);process.exitCode=1;
  });
}
