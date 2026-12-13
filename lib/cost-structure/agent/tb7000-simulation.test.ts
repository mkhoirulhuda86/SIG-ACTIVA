import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {canReportTb7000Simulation,isTb7000SimulationScope,permitsTb7000Simulation,TB7000_SIMULATED_DMO} from './tb7000-simulation';
import {TB_STAGING_ORIGIN,TB_STAGING_PROJECT} from './tb-staging-database';
import {buildTb7000ResumeSnapshot} from './tb7000-form-resume';
import {parseWorkbook} from '../parsers/workbook';
const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:10};
const tb2000={...scope,companyCode:'2000' as const};
const other={...scope,fiscalPeriod:11};
const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',COST_TB_FORM_PILOT_ENABLED:'true',
 COST_TB7000_SIMULATED_DMO_PREVIEW_ENABLED:'true',SUPABASE_URL:TB_STAGING_ORIGIN,
 DATABASE_URL:`postgresql://sigactiva_tb_preview:synthetic@db.${TB_STAGING_PROJECT}.supabase.co/postgres`};

test('DMO simulation is explicit and limited to the exact staged 7000 period and database',()=>{
 assert.equal(isTb7000SimulationScope(scope),true);
 assert.equal(permitsTb7000Simulation(scope,env),true);
 assert.equal(permitsTb7000Simulation(tb2000,env),false);
 assert.equal(permitsTb7000Simulation(other,env),false);
 assert.equal(permitsTb7000Simulation(scope,{...env,VERCEL_ENV:'production'}),false);
 assert.equal(permitsTb7000Simulation(scope,{...env,COST_TB7000_SIMULATED_DMO_PREVIEW_ENABLED:undefined}),false);
 assert.equal(permitsTb7000Simulation(scope,{...env,DATABASE_URL:'postgresql://postgres:synthetic@different.invalid/postgres'}),false);
 assert.equal(canReportTb7000Simulation({tb7000SimulatedDmoCapable:true},scope),false);
 assert.equal(canReportTb7000Simulation({tb7000SimulatedDmoCapable:true,tbFormResumeSupportedPeriods:[tb2000,other]},scope),false);
 assert.equal(canReportTb7000Simulation({tb7000SimulatedDmoCapable:true,tbFormResumeSupportedPeriods:[scope]},scope),true);
});

test('simulation needs both explicitly assumed prices and protects provenance in the same job hash',()=>{
 const jobId='12345678-1234-1234-1234-123456789abc', sourceSha256='b'.repeat(64);
 const capture={scope,jobId,sourceSha256,capturedAt:1};
 const master={scope,revision:1,natures:[],mappings:[],coaDirectory:[],adjustments:[]};
 const materials=['999-000-0001','999-000-0002'];
 const dmo=materials.map(material=>({material,priceIdrPerTon:'5.00',reference:'SIMULASI: harga asumsi',sourceJobId:jobId,sourceSha256}));
 const form={dmo,giReference:'Tanpa koreksi GI',giRule:'NO_GI_CORRECTION',submittedAt:2};
 const simulated=buildTb7000ResumeSnapshot(capture,master,form,undefined,materials,undefined,true);
 assert.equal(simulated.provenance,TB7000_SIMULATED_DMO);
 assert.notEqual(simulated.inputsSha256,buildTb7000ResumeSnapshot(capture,master,form,undefined,materials).inputsSha256);
 assert.throws(()=>buildTb7000ResumeSnapshot(capture,master,{...form,dmo:dmo.slice(0,1)},undefined,materials,undefined,true));
 assert.throws(()=>buildTb7000ResumeSnapshot(capture,master,{...form,dmo:dmo.map(d=>({...d,reference:'Harga biasa'}))},undefined,materials,undefined,true));
});

test('explicit workbook marker is not importable as an official TB',async()=>{
 const workbook=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['BUKAN TB RESMI']]),'SIMULASI DMO');
 const bytes=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
 await assert.rejects(()=>parseWorkbook(bytes,'7000'),/bukan sumber TB resmi/i);
});

import {completeStoredUpload,UploadCompletionStageError} from '../completion-service';

test('Unggah TB Final accepts the official fixture but refuses the identical marked simulation before storing or activating',async()=>{
 const book=XLSX.utils.book_new();
 const add=(name:string,rows:unknown[][])=>XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
 add('TB',[['Account','Description','Amount'],['50000001','Synthetic',10]]);
 for(const name of ['CC_PROD','CC_ADM','CC PASAR','WHRPG'])
   add(name,[['Cost Elements','Act. Costs'],['60000001 Synthetic',10],['* Debit',10]]);
 for(const name of ['Batu bara','beli','solar PP order','statistical pasar'])add(name,[['source placeholder']]);
 const official=XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Uint8Array;
 add('SIMULASI DMO',[['BUKAN TB RESMI']]);
 const simulated=XLSX.write(book,{type:'buffer',bookType:'xlsx'}) as Uint8Array;
 const attempt=(bytes:Uint8Array)=>{
   const result={persisted:0,removed:[] as string[]};
   const upload=completeStoredUpload({periodId:1,objectKey:'synthetic-upload',companyCode:'7000',expectedSize:bytes.byteLength},{
     download:async()=>bytes,
     remove:async key=>{result.removed.push(key);},
     findDuplicate:async()=>null,
     parse:parseWorkbook,
     persistAtomically:async({parsed})=>{
       assert.equal(parsed.issues.filter(i=>i.severity==='ERROR').length,0);
       assert.ok(parsed.rows.some(row=>row.logicalSourceCode==='TB'));
       result.persisted++;return {id:1};
     },
   });
   return {upload,result};
 };
 const allowed=attempt(official);
 await allowed.upload;
 assert.deepEqual(allowed.result,{persisted:1,removed:[]});
 const denied=attempt(simulated);
 await assert.rejects(denied.upload,e=>e instanceof UploadCompletionStageError&&e.stage==='PARSE'&&
   e.causeError instanceof Error&&/bukan sumber TB resmi/i.test(e.causeError.message));
 assert.deepEqual(denied.result,{persisted:0,removed:['synthetic-upload']});
});
