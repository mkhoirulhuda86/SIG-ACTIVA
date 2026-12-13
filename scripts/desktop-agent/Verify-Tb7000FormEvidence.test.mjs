import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { digestForm, verifyForm } from './Verify-Tb7000FormEvidence.mjs';
const ids={
 M1_TB:['M1','S_PL0_86000028','7000'],
 M2_PROD:['M2','S_ALR_87013611','SGK_CCR123'], M2_ADUM:['M2','S_ALR_87013611','SGK_ADM'],
 M2_PASAR:['M2','S_ALR_87013611','SGK_PASAR'], M2_DRV:['M2','S_ALR_87013611','7203810000'],
 M2_DRV2000:['M2','S_ALR_87013611','SI2000_DRV'], M2_WHRPG:['M2','S_ALR_87013611','WHRPG'],
 M4_STAT_GHOPO:['M4_STAT','S_ALR_87013611','SGK_PASAR:Statistical'], M4_STAT_DRV:['M4_STAT','S_ALR_87013611','7203810000:Statistical'],
 M4_FBL3N_68140005:['M4_FBL3N','FBL3N','68140005'], M4_FBL3N_68140006:['M4_FBL3N','FBL3N','68140006'],
 M4_FBL3N_68140007:['M4_FBL3N','FBL3N','68140007'], KOB1_COAL_GI:['KOB1','KOB1','COAL_GI'],
 CLINKER_RECEIPTS:['CLINKER','CKM3N','CLINKER_RECEIPTS'],
};
const sha=x=>createHash('sha256').update(x).digest('hex');
const j=(p,o)=>writeFile(p,JSON.stringify(o));
async function fixture(t){
 const sandbox=await mkdtemp(join(tmpdir(),'tb7000-verify-'));
 t.after(()=>rm(sandbox,{recursive:true,force:true}));
 const jobId='30303030-1234-1234-1234-123456789abc', nonce='a'.repeat(32);
 const root=join(sandbox,jobId), native=join(root,'tb7000-native');
 await mkdir(native,{recursive:true});
 const requestPath=join(root,'request.json'), formPath=join(root,'form-resume.json');
 const period={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10};
 await j(requestPath,period);
 const cap={protocol:1,status:'SAP_CAPTURE_VERIFIED',...period,nonce,startedEpoch:Math.floor(Date.now()/1000)-2,
     requestSha256:sha(await readFile(requestPath)),manifestSha256:'b'.repeat(64),reports:{}};
 const parts={};
 for(const [name,[module,transaction,selector]] of Object.entries(ids)){
   const file=name+'.txt', payload='synthetic fixture '+name;
   await writeFile(join(native,file),payload);
   const r={transaction,selector,file,observedCompanyCode:name==='M2_DRV2000'?'2000':'7000',
      observedFiscalYear:2026,observedFiscalPeriod:10,rowCount:1,resultEvidence:'synthetic fixture',sha256:sha(payload),
      observedPostingFrom:'2026-10-01',observedPostingTo:'2026-10-31',observedItemSelection:'ALL_ITEMS'};
   cap.reports[name]=r;
   (parts[module]??={nonce,reports:{}}).reports[name]=r;
 }
 for(const [name,body] of Object.entries(parts))await j(join(native,name+'-module.json'),body);
 await j(join(native,'verified-sap-capture.json'),cap);
 const form={protocol:1,scope:period,jobId,sourceSha256:cap.reports.KOB1_COAL_GI.sha256,masterRevision:1,
   submittedAt:Date.now(),adjustments:[],giCorrection:{rule:'NO_GI_CORRECTION',reference:'uji referensi'},
   prices:['1121000009','1121000010'].map(material=>({material,price:'5000.0000',unit:'IDR/TON',reference:'uji referensi'}))};
 form.inputsSha256=digestForm(form);await j(formPath,form);
 return {root,jobId,requestPath,formPath,form,native,cap,sandbox};
}
test('verified two-price form retains original isolated scope',async t=>{
 const x=await fixture(t); assert.deepEqual(await verifyForm(x),{sourceSha256:x.form.sourceSha256,inputsSha256:x.form.inputsSha256});
});
test('signed content is independent of property order, not amount order/value',async t=>{
 const x=await fixture(t);await j(x.formPath,Object.fromEntries(Object.entries(x.form).reverse()));
 await verifyForm(x);
 x.form.prices[0].price='5001.0000';await j(x.formPath,x.form);
 await assert.rejects(verifyForm(x),/Form input digest/);
});
test('physical M1 replacement is blocked',async t=>{
 const x=await fixture(t);await writeFile(join(x.native,'M1_TB.txt'),'changed');
 await assert.rejects(verifyForm(x),/report digest changed: M1_TB/);
});
test('staged receipt replacement is blocked even before source verification',async t=>{
 const x=await fixture(t);x.cap.reports.M1_TB.observedFiscalPeriod=9;
 await j(join(x.native,'verified-sap-capture.json'),x.cap);
 await assert.rejects(verifyForm(x),/differs from its original module/);
});
test('inactivity snapshot validates integrity then stops without quantities',async t=>{
 const x=await fixture(t);x.form.dmoInactivity={materials:[{material:'112-100-0010'}]};
 x.form.prices.pop();x.form.inputsSha256=digestForm(x.form);await j(x.formPath,x.form);
 await assert.rejects(verifyForm(x),/M1 TB alone cannot attest/);
});
test('one price without attestation fails even with recomputed digest',async t=>{
 const x=await fixture(t);x.form.prices.pop();x.form.inputsSha256=digestForm(x.form);await j(x.formPath,x.form);
 await assert.rejects(verifyForm(x),/both coal prices/);
});
test('capture returns only verified native source digest without any form supplied',async t=>{
 const f=await fixture(t);
 const resume=await verifyForm(f);
 await rm(f.formPath);
 const {formPath,...capture}=f;
 assert.deepEqual(await verifyForm(capture),{sourceSha256:resume.sourceSha256});
 await assert.rejects(verifyForm(f));
});

async function onePrice(t){
 const x=await fixture(t);
 const draft={protocol:1,jobId:x.jobId,scope:x.form.scope,sourceSha256:x.form.sourceSha256,
  collectorSha256:'d'.repeat(64),kob1Sha256:x.form.sourceSha256,m1Sha256:x.cap.reports.M1_TB.sha256,
  mb51Sha256:'f'.repeat(64),material:'112-100-0010',plant:'7702',postingFrom:'2026-10-01',postingTo:'2026-10-31',
  movementSelection:'ALL',selectionVerified:true,exportComplete:true,kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:1,
  mb51NativeRows:2,rows:['101','311'].map((movementType,i)=>({rowSha256:String(i).repeat(64),
   material:'112-100-0010',plant:'7702',postingDate:'2026-10-15',movementType}))};
 x.form.prices.pop();
 x.form.dmoNoProductionGi=draft;
 const save=async()=>{x.form.inputsSha256=digestForm(x.form);await j(x.formPath,x.form);};
 await save();
 return {...x,draft,save};
}

test('one verified price requires distinct proof recomputation from the original capture',async t=>{
 const x=await onePrice(t);
 await assert.rejects(verifyForm(x),/fresh independent native proof/);
 const result=await verifyForm({...x,recomputeNoProductionGi:async context=>{
   assert.deepEqual(context,{root:x.root,jobId:x.jobId});
   return {...x.draft,rows:[...x.draft.rows].reverse()};
 }});
 assert.deepEqual(result,{sourceSha256:x.form.sourceSha256,inputsSha256:x.form.inputsSha256,
   dmoNoProductionGiVerifiedSha256:x.form.inputsSha256});
 const altered={...x.draft,mb51Sha256:'c'.repeat(64)};
 await assert.rejects(verifyForm({...x,recomputeNoProductionGi:async()=>altered}),/proof differs/);
 x.form.dmoNoProductionGi=altered;await j(x.formPath,x.form);
 await assert.rejects(verifyForm({...x,recomputeNoProductionGi:async()=>altered}),/Form input digest/);
});

test('full proof must still classify all movements and match original company/material/job',async t=>{
 const x=await onePrice(t);
 for(const alteration of [
  {jobId:'foreign'}, {m1Sha256:'a'.repeat(64)},{material:'112-100-0009'}, {mb51NativeRows:1},
  {rows:[{...x.draft.rows[0],movementType:'262'},x.draft.rows[1]]},
 ]){
  x.form.dmoNoProductionGi={...x.draft,...alteration};
  await x.save();
  await assert.rejects(verifyForm({...x,recomputeNoProductionGi:async()=>x.form.dmoNoProductionGi}),/proof differs/);
 }
});

test('no second omitted price, wrong retained material, GI correction, or generic inactivity',async t=>{
 const x=await onePrice(t);
 const original=[...x.form.prices];
 const run=()=>verifyForm({...x,recomputeNoProductionGi:async()=>x.draft});
 x.form.prices=[];await x.save();
 await assert.rejects(run(),/both coal prices/);
 x.form.prices=[{...original[0],material:'1121000010'}];await x.save();
 await assert.rejects(run(),/both coal prices/);
 x.form.prices=original;x.form.giCorrection.rule='LOW_NET_OF_MEDIUM_GI';await x.save();
 await assert.rejects(run(),/GI correction is not allowed/);
 x.form.giCorrection.rule='NO_GI_CORRECTION';x.form.dmoInactivity={};await x.save();
 await assert.rejects(run(),/M1 TB alone cannot attest/);
});

test('Windows receipt requires fresh bytes in the original job and must not predate the signed form',async t=>{
 const x=await onePrice(t);
 const proofPath=join(x.root,'dmo-no-production-gi-recomputed.json');
 await j(proofPath,x.draft);
 const earlier=new Date(Date.now()-10000);
 await utimes(proofPath,earlier,earlier);
 await assert.rejects(verifyForm({...x,recomputedProofPath:proofPath}),/stale/);
 await j(proofPath,x.draft);
 assert.equal((await verifyForm({...x,recomputedProofPath:proofPath})).dmoNoProductionGiVerifiedSha256,x.form.inputsSha256);
 const outside=join(x.sandbox,'dmo-no-production-gi-recomputed.json');
 await j(outside,x.draft);
 await assert.rejects(verifyForm({...x,recomputedProofPath:outside}),/original job directory/);
});

test('legacy callers cannot attach unrelated native proof to two-price flow',async t=>{
 const x=await fixture(t);
 await assert.rejects(verifyForm({...x,recomputeNoProductionGi:async()=>({})}),/not part of an original signed form/);
});
