import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTb7000ResumeSnapshot} from './tb7000-form-resume';
import type {DesktopMaster} from './desktop-workbook';

const jobId='12345678-1234-1234-1234-123456789abc';
const sha='a'.repeat(64);
const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:10};
const capture={jobId,scope,sourceSha256:sha,capturedAt:1000};
const master:DesktopMaster={scope,revision:1,adjustments:[],natures:[],coaDirectory:[],mappings:[]};
const makePrice=(material:string)=>({material,priceIdrPerTon:'100.1245',reference:'Dokumen harga uji',sourceJobId:jobId,sourceSha256:sha});
const testMaterials=['990-000-0001','990-000-0002'];
const build=(capture:Parameters<typeof buildTb7000ResumeSnapshot>[0],master:DesktopMaster,form:Parameters<typeof buildTb7000ResumeSnapshot>[2])=>buildTb7000ResumeSnapshot(capture,master,form,undefined,testMaterials);
const form={dmo:testMaterials.map(makePrice),giRule:'NO_GI_CORRECTION',giReference:'Tanpa koreksi GI',submittedAt:1001};
test('snapshot binds fiscal scope, exact SAP source and material price per tonne',()=>{
  const r=build(capture,master,form);
  assert.deepEqual(r.scope,scope);
  assert.equal(r.prices[1].price,'100.1245');
  assert.equal(r.inputsSha256,build(capture,master,{...form,dmo:[...form.dmo].reverse()}).inputsSha256);
  assert.notEqual(r.inputsSha256,build(capture,master,{...form,dmo:[{...form.dmo[0],priceIdrPerTon:'99'},form.dmo[1]]}).inputsSha256);
});
test('old period master and form before SAP extraction fail',()=>{
  assert.throws(()=>build(capture,{...master,scope:{...scope,fiscalPeriod:11}},form),/job SAP/);
  assert.throws(()=>build(capture,master,{...form,submittedAt:999}),/job SAP/);
});
test('cannot reuse another SAP capture or supply an implicit zero price',()=>{
  assert.throws(()=>build(capture,master,{...form,dmo:[{...form.dmo[0],sourceSha256:'b'.repeat(64)},form.dmo[1]]}),/bukti harga/i);
  assert.throws(()=>build(capture,master,{...form,dmo:[{...form.dmo[0],priceIdrPerTon:'0'},form.dmo[1]]}),/bukti harga/i);
});
test('duplicate material and implicit GI rule are rejected',()=>{
  assert.throws(()=>build(capture,master,{...form,dmo:[form.dmo[0],form.dmo[0]]}),/material/i);
  assert.throws(()=>build(capture,master,{...form,giRule:undefined}),/koreksi GI/);
});

import {validateTb7000DmoInactivity} from './tb7000-dmo-inactivity';
const collector='c'.repeat(64);
const proof={protocol:1,jobId,scope,sourceSha256:sha,collectorSha256:collector,kob1Sha256:sha,m1Sha256:'b'.repeat(64),
  materials:[{material:testMaterials[1],kob1DetailRows:0,m1ExplicitRows:2,m1NonzeroRows:0}]};
const validate=(candidate:unknown)=>validateTb7000DmoInactivity(candidate,capture,testMaterials,collector);

test('only authenticated persisted evidence permits sole active material price and is hashed',()=>{
  const inactivity=validate(proof);
  const snapshot=(dmo:unknown,evidence=inactivity)=>buildTb7000ResumeSnapshot(capture,master,{...form,dmo},undefined,testMaterials,evidence);
  const result=snapshot([form.dmo[0]]);
  assert.equal(result.prices.length,1);
  assert.deepEqual(result.dmoInactivity,inactivity);
  assert.notEqual(result.inputsSha256,snapshot([form.dmo[0]],validate({...proof,m1Sha256:'d'.repeat(64)})).inputsSha256);
  assert.throws(()=>snapshot([]),/semua material aktif/);
  assert.throws(()=>snapshot([form.dmo[1]]),/material DMO/i);
  assert.throws(()=>build(capture,master,{...form,dmo:[form.dmo[0]]}),/kedua/);
});

test('native acknowledgement fails for different job, source, material, collector or hypothetical zeros',()=>{
  for(const change of [
    {jobId:'bbbbbbbb-1234-1234-1234-123456789abc'}, {scope:{...scope,fiscalPeriod:11}},
    {sourceSha256:'e'.repeat(64)}, {collectorSha256:'e'.repeat(64)}, {m1Sha256:sha},{kob1Sha256:'f'.repeat(64)},
    {materials:[]}, {materials:[{...proof.materials[0],m1ExplicitRows:0}]},
    {materials:[{...proof.materials[0],m1NonzeroRows:1}]},{materials:[{...proof.materials[0],kob1DetailRows:1}]},
    {materials:[{...proof.materials[0],material:'999-000-0001'}]},{materials:[proof.materials[0],proof.materials[0]]},
    {materials:[{...proof.materials[0],jobId}]},
  ]) assert.throws(()=>validate({...proof,...change}));
  assert.throws(()=>validateTb7000DmoInactivity(proof,capture,testMaterials,undefined));
});
