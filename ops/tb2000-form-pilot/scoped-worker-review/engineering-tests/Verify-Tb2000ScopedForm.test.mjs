import fs from 'node:fs';import os from 'node:os';import {fileURLToPath} from 'node:url';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash,randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
const base=process.argv[2]??fileURLToPath(new URL('../',import.meta.url)); const h=path.join(base,'Verify-Tb2000ScopedForm.mjs');
const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'tb-scoped-test-'));
const c=x=>Array.isArray(x)?x.map(c):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,c(x[k])])):x;
function trial(year,month,days){
 const id=randomUUID(),r=path.join(fixture,id); fs.mkdirSync(r);
 const scope={companyCode:'2000',fiscalYear:Number(year),fiscalPeriod:Number(month)};
 const names=['request.json','workbook.xlsx','tb2000-native/raw-tb-attempt/input/RAW_TB.xlsx',...['ADUM','PSR','DRV'].map(k=>'tb2000-native/'+k+'-'+year+month+'-native.tsv')];
 for(const rel of names){const f=path.join(r,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,rel==='request.json'?JSON.stringify(scope):'SYNTHETIC_NOT_SAP');}
 const run=(...args)=>spawnSync(process.execPath,[h,...args],{encoding:'utf8'});
 let result=run('capture',r,id,year,month);assert.equal(result.status,0,result.stderr);
 const {sourceSha256}=JSON.parse(result.stdout);const receipt=JSON.parse(fs.readFileSync(path.join(r,'tb2000-scoped-capture.json'),'utf8'));
 assert.equal(receipt.postingFrom,year+'-'+month+'-01');assert.equal(receipt.postingTo,year+'-'+month+'-'+days);
 assert.deepEqual(receipt.ytdHeaders,['FY '+year+' 1 - '+Number(month),'FY '+year+' 1 - '+(Number(month)-1)]);
 assert.deepEqual(Object.keys(receipt.artifacts),names);assert.equal(run('capture',r,id,year,month).status,1);
 const p=path.join(r,'form-resume-scoped.json');
 const b={protocol:1,jobId:id,scope,sourceSha256,masterRevision:12,submittedAt:456,baselineAdjustmentSha256:'a'.repeat(64),adjustments:[{adjustmentId:1}]};
 function save(o){const inputsSha256=createHash('sha256').update(JSON.stringify(c(o))).digest('hex');fs.writeFileSync(p,JSON.stringify({...o,inputsSha256}));return inputsSha256;}
 const sha=save(b);let check=run('resume',r,id,year,month,p);assert.equal(check.status,0,check.stderr);assert.equal(JSON.parse(check.stdout).inputsSha256,sha);
 assert.equal(run('resume',r,id,year,'01',p).status,1);
 assert.equal(run('resume',r,id,year,'13',p).status,1);
 const alt=month==='09'?'03':'09';assert.equal(run('resume',r,id,year,alt,p).status,1);
 save({...b,scope:{...scope,fiscalPeriod:Number(alt)}});assert.equal(run('resume',r,id,year,month,p).status,1);
 save(b);fs.appendFileSync(path.join(r,names[3]),'CHANGED');assert.equal(run('resume',r,id,year,month,p).status,1);
 console.log('CONTROL_'+year+'_'+month+'_OK');
}
try{for(const each of [['2026','03','31'],['2026','04','30'],['2026','06','30'],['2026','09','30'],['2028','02','29'],['2026','12','31']])trial(...each);}finally{fs.rmSync(fixture,{recursive:true,force:true});}
