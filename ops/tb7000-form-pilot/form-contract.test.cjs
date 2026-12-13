const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const { spawnSync }=require('node:child_process');
const {buildTb7000ResumeSnapshot:buildSnapshot}=require('../../lib/cost-structure/agent/tb7000-form-resume.ts');
const buildTb7000ResumeSnapshot=(capture,master,form,baseline)=>buildSnapshot(capture,master,form,baseline,['112-100-0009','112-100-0010']);

test('app form survives JSONB key ordering and is verified by the desktop checkpoint reader',()=>{
 const reader=process.env.SIG_TB_FORM_READER;
 assert.ok(reader,'Set SIG_TB_FORM_READER to the local desktop candidate reader.');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sig-tb-form-contract-'));
 const id='aaabbbbb-1234-1234-1234-123456789abc', source='b'.repeat(64);
 const scope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10};
 const master={scope,revision:17,natures:[],mappings:[],coaDirectory:[],adjustments:[{
  adjustmentId:28,impactKind:'NATURE',costGroupId:5,natureId:9,groupCode:'HPP',natureCode:'H09',
  coaId:null,amount:'125.20',reason:'Penyesuaian uji — tidak resmi',reference:'SIM-TEST',targetActive:true,natureCalculationType:'SUM'
 }]};
 const payload=buildTb7000ResumeSnapshot({jobId:id,scope,sourceSha256:source,capturedAt:1000},master,{
  submittedAt:1200,giRule:'NO_GI_CORRECTION',giReference:'Tanpa koreksi GI',
  dmo:['112-100-0009','112-100-0010'].map(material=>({material,reference:'Contoh harga uji',priceIdrPerTon:'12,4321',sourceSha256:source,sourceJobId:id}))
 });
 function jsonbOrder(input){
  if(Array.isArray(input))return input.map(jsonbOrder);
  if(!input||typeof input!=='object')return input;
  return Object.fromEntries(Object.keys(input).sort((a,b)=>a.length-b.length||a.localeCompare(b)).map(k=>[k,jsonbOrder(input[k])]));
 }
 const first=path.join(dir,'form.json'), second=path.join(dir,'capture.json');
 try{
  fs.writeFileSync(first,JSON.stringify(jsonbOrder(payload)));
  fs.writeFileSync(second,JSON.stringify({status:'SAP_CAPTURE_VERIFIED',...scope,startedEpoch:1,reports:{KOB1_COAL_GI:{sha256:source}}}));
  const run=spawnSync('python',[reader,first,second,id],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const final=JSON.parse(run.stdout);
  assert.equal(final.jobId,id);
  assert.equal(final.prices[0].price,'12.4321');
  assert.equal(final.adjustments[0].amount,'125.20');
  const crossed=spawnSync('python',[reader,first,second,'bbbbbbbb-1234-1234-1234-123456789abc'],{encoding:'utf8'});
  assert.notEqual(crossed.status,0);
 }finally{ fs.rmSync(dir,{recursive:true,force:true}); }
});
