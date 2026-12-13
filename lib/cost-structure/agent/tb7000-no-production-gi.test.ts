import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTb7000ResumeSnapshot} from './tb7000-form-resume';
import {supportsNoProductionGi,validateNoProductionGi} from './tb7000-no-production-gi';
const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:10};
const jobId='12345678-1234-1234-1234-123456789abc';
const sourceSha256='a'.repeat(64);
const capture={jobId,scope,sourceSha256,capturedAt:1};
const trust={collectorSha256:'d'.repeat(64),material:'999-000-0002'};
const proof={protocol:1,jobId,scope,sourceSha256,collectorSha256:trust.collectorSha256,kob1Sha256:sourceSha256,
 m1Sha256:'b'.repeat(64),mb51Sha256:'c'.repeat(64),material:trust.material,plant:'7702',
 postingFrom:'2026-10-01',postingTo:'2026-10-31',movementSelection:'ALL',selectionVerified:true,exportComplete:true,
 kob1DetailRows:0,m1NonzeroRows:0,m1ExplicitRows:1,mb51NativeRows:3,
 rows:['101','102','311'].map((movementType,i)=>({rowSha256:String(i).repeat(64),material:trust.material,
   plant:'7702',postingDate:'2026-10-15',movementType}))};
const validate=(p:unknown)=>validateNoProductionGi(p,capture,trust);

test('exact qualified worker and same-job all-movement proof classify real movements without production GI',()=>{
 const request={tb7000NoProductionGiCapable:true,dmoCollectorSha256:trust.collectorSha256,tbFormResumeSupportedPeriods:[scope]};
 assert.equal(supportsNoProductionGi(request,scope,trust),true);
 assert.equal(supportsNoProductionGi(request,scope,undefined),false);
 assert.equal(supportsNoProductionGi({...request,tbFormResumeSupportedPeriods:[]},scope,trust),false);
 assert.equal(supportsNoProductionGi({...request,dmoCollectorSha256:'f'.repeat(64)},scope,trust),false);
 assert.equal(supportsNoProductionGi(request,{...scope,fiscalPeriod:11},trust),false);
 const original=validate(proof);
 assert.deepEqual(original.rows.map(r=>r.movementType),['101','102','311']);
 assert.deepEqual(validate({...proof,rows:[...proof.rows].reverse()}),original);
});

test('rejects GI or reversal without netting, incomplete/unverified/foreign/duplicate rows and wrong source scope',()=>{
 const row=proof.rows[0];
 for(const change of [
   {movementSelection:'261,262'}, {selectionVerified:false},{exportComplete:false},
   {mb51NativeRows:0,rows:[]},{mb51NativeRows:2},{rows:[row,row,row]},
   {postingFrom:'2026-10-02'},{postingTo:'2026-10-30'},{plant:'7701'},
   {scope:{...scope,fiscalPeriod:11}},{jobId:'foreign'},{kob1DetailRows:1},{m1NonzeroRows:1},
   {kob1Sha256:'e'.repeat(64)},{mb51Sha256:proof.m1Sha256},{collectorSha256:'f'.repeat(64)},
   ...[{movementType:'261'},{movementType:'262'},{material:'999-000-0001'},{plant:'7701'},{postingDate:'2026-10-32'},{documentNumber:'fake'}]
     .map(change=>({rows:[{...row,...change},...proof.rows.slice(1)]})),
 ])assert.throws(()=>validate({...proof,...change}));
 assert.throws(()=>validateNoProductionGi(proof,capture,undefined));
});

test('only the verified material can omit price, and full proof changes the original form digest',()=>{
 const materials=['999-000-0001',trust.material];
 const master={scope,revision:1,natures:[],mappings:[],coaDirectory:[],adjustments:[]};
 const dmo=materials.map(material=>({material,sourceJobId:jobId,sourceSha256,priceIdrPerTon:'100',reference:'Dokumen harga uji'}));
 const form={dmo:[dmo[0]],submittedAt:2,giRule:'NO_GI_CORRECTION',giReference:'Bukti bulan ini'};
 const build=(body:typeof form,proof=validateNoProductionGi(proofTemplate(),capture,trust))=>
   buildTb7000ResumeSnapshot(capture,master,body,undefined,materials,undefined,false,proof);
 function proofTemplate(){return proof;}
 assert.deepEqual(build(form).prices.map(x=>x.material),[materials[0].replaceAll('-','')]);
 assert.notEqual(build(form).inputsSha256,build(form,validate({...proof,mb51Sha256:'f'.repeat(64)})).inputsSha256);
 assert.throws(()=>build({...form,dmo:[dmo[1]]}));
 assert.throws(()=>build({...form,giRule:'LOW_NET_OF_MEDIUM_GI'}));
 assert.throws(()=>buildTb7000ResumeSnapshot(capture,master,form,undefined,materials,undefined,true,validate(proof)));
 assert.throws(()=>buildTb7000ResumeSnapshot(capture,master,form,undefined,materials));
});
