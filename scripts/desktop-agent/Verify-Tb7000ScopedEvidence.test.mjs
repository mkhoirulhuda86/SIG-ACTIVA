import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {digestForm} from './Verify-Tb7000FormEvidence.mjs';
import {fiscalWindow,verifyScopedEvidence} from './Verify-Tb7000ScopedEvidence.mjs';
const digest=x=>createHash('sha256').update(x).digest('hex');
const low='9990000001',medium='9990000002',device='12345678-1234-1234-1234-123456789abc';
const ids=['M1_TB','KOB1_COAL_GI',...Array.from({length:12},(_,i)=>'REPORT_'+i)];
const fixture=async(testContext,year,month,omit=false)=>{
 const box=await mkdtemp(join(tmpdir(),'tb-typed-native-'));
 testContext.after(async()=>{await rm(box,{recursive:true,force:true});});
 const root=join(box,device),native=join(root,'tb7000-native');await mkdir(native,{recursive:true});
 const scope={companyCode:'7000',fiscalYear:year,fiscalPeriod:month},window=fiscalWindow(scope);
 const startedEpoch=Math.floor(Date.now()/1000)-10;
 const reportKey=i=>({module:'MODULE_'+i,transaction:'TX'+i,selector:String(i),companyCode:'7000',usesPostingWindow:i>0,
  itemSelection:i>1?'ALL_ITEMS':null,allowsNoData:false});
 const privateProfile={protocol:1,materials:{low,medium},noGi:{collectorSha256:digest('fixture-collector'),plant:'9001'},
   reports:Object.fromEntries(ids.map((id,i)=>[id,reportKey(i)]))};
 const toJson=async(path,value)=>{const bytes=JSON.stringify(value);await writeFile(path,bytes);return digest(bytes);};
 const profilePath=join(box,'trusted.json'),profileSha256=await toJson(profilePath,privateProfile);
 const requestSha256=await toJson(join(root,'request.json'),scope);
 const cap={...scope,status:'SAP_CAPTURE_VERIFIED',protocol:1,nonce:'a'.repeat(32),startedEpoch,manifestSha256:digest('fixture'),requestSha256,reports:{}};
 for(const [i,k] of ids.entries()){
   const spec=privateProfile.reports[k],file='raw'+i+'.tsv',body='synthetic report bytes '+i;
   await writeFile(join(native,file),body);
   cap.reports[k]={transaction:spec.transaction,selector:spec.selector,observedCompanyCode:'7000',observedFiscalYear:year,
     observedFiscalPeriod:month,rowCount:2,resultEvidence:'native fixture',file,sha256:digest(body),
     ...(spec.usesPostingWindow?{observedPostingFrom:window.postingFrom,observedPostingTo:window.postingTo}:{}),
     ...(spec.itemSelection?{observedItemSelection:spec.itemSelection}:{})};
   await toJson(join(native,spec.module+'-module.json'),{nonce:cap.nonce,reports:{[k]:cap.reports[k]}});
 }
 await toJson(join(native,'verified-sap-capture.json'),cap);
 const sourceSha256=cap.reports.KOB1_COAL_GI.sha256, rawFile='native-movements.tsv', rawContent='synthetic native MB51 bytes';
 const proof={protocol:1,jobId:device,scope,sourceSha256,kob1Sha256:sourceSha256,m1Sha256:cap.reports.M1_TB.sha256,
   mb51Sha256:digest(rawContent),collectorSha256:privateProfile.noGi.collectorSha256,material:medium,plant:'9001',...window,
   movementSelection:'ALL',selectionVerified:true,exportComplete:true,kob1DetailRows:0,m1NonzeroRows:0,
   m1ExplicitRows:1,mb51NativeRows:1,rows:[{rowSha256:digest('synthetic row'),material:medium,plant:'9001',postingDate:window.postingTo,movementType:'101'}]};
 const form={protocol:1,jobId:device,scope,sourceSha256,masterRevision:5,submittedAt:Date.now(),
  prices:(omit?[low]:[low,medium]).map(material=>({material,price:'100.0000',unit:'IDR/TON',reference:'synthetic price'})),
  giCorrection:{rule:'NO_GI_CORRECTION',reference:'synthetic GI'},adjustments:[],baselineAdjustmentSha256:digest('fixture-baseline'),
  ...(omit?{dmoNoProductionGi:proof}:{})};
 const formPath=join(root,'form-resume.json');
 const saveForm=async()=>{ form.inputsSha256=digestForm(form);await toJson(formPath,form);};
 await saveForm();
 const proofPath=join(root,'dmo-no-production-gi-recomputed.json');
 const observation={protocol:1,jobId:device,scope,rawFile,rawSha256:proof.mb51Sha256,proof:structuredClone(proof)};
 if(omit){await writeFile(join(native,rawFile),rawContent);await toJson(proofPath,observation);}
 const args={root,requestedScope:scope,profilePath,profileSha256,jobId:device,formPath,...(omit?{independentProofPath:proofPath}:{})};
 return {args,form,proof,proofPath,observation,root,native,rawFile,cap,saveForm,toJson};
};
test('typed exact months (including February/leap and opening calendar only) and dual-active prices',async t=>{
 for(const [y,m,end] of [[2026,1,31],[2026,3,31],[2026,4,30],[2026,6,30],[2026,9,30],[2028,2,29],[2100,2,28]]){
   const f=await fixture(t,y,m);
   const r=await verifyScopedEvidence(f.args);
   assert.equal(r.omittedMaterial,null);assert.equal(r.window.postingTo,`${y}-${String(m).padStart(2,'0')}-${end}`);
   assert.equal(r.inputsSha256,f.form.inputsSha256);
 }
});
test('scope mismatch, raw bytes, profile pin and one price without proof fail closed',async t=>{
 const f=await fixture(t,2026,9);
 await assert.rejects(verifyScopedEvidence({...f.args,requestedScope:{...f.args.requestedScope,fiscalPeriod:4}}),/wrong scope/);
 await assert.rejects(verifyScopedEvidence({...f.args,profileSha256:'0'.repeat(64)}),/profile hash/);
 f.form.prices.pop();await f.saveForm();
 await assert.rejects(verifyScopedEvidence(f.args),/prices/);
 await writeFile(join(f.native,'raw0.tsv'),'different report');
 await assert.rejects(verifyScopedEvidence(f.args),/bytes changed/);
});
test('trusted independent typed no-Medium-GI can omit one price only when original native bytes and full proof match',async t=>{
 for(const [y,m] of [[2026,9],[2026,4],[2028,2]]){
   const f=await fixture(t,y,m,true);
   const v=await verifyScopedEvidence(f.args);
   assert.equal(v.omittedMaterial,medium);assert.equal(v.dmoNoProductionGiVerifiedSha256,f.form.inputsSha256);
   await assert.rejects(verifyScopedEvidence({...f.args,independentProofPath:undefined}),/independent/);
   await utimes(f.proofPath,new Date(2000),new Date(2000));
   await assert.rejects(verifyScopedEvidence(f.args),/stale/);
   f.observation.proof.rows[0].movementType='261';
   await f.toJson(f.proofPath,f.observation);
   await assert.rejects(verifyScopedEvidence(f.args),/absence/);
   f.observation.proof=structuredClone(f.proof);
   await f.toJson(f.proofPath,f.observation);
   await writeFile(join(f.native,f.rawFile),'changed native bytes');
   await assert.rejects(verifyScopedEvidence(f.args),/MB51 export changed/);
 }
});
