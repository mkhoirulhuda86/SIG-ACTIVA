import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readReportJson,readSupplement,ReportReadError,acceptsSheetRows} from './report-read.ts';
const signal=new AbortController().signal;
const json=(data,status=200)=>Response.json(data,{status});

test('required source distinguishes empty, HTTP error, and a malformed success body',async()=>{
 const path='/api/fluktuasi/akun-periodes';
 const empty=await readReportJson(path,signal,Array.isArray,async (url,init)=>{
  assert.equal(url,path);assert.equal(init.method,undefined);assert.equal(init.signal,signal);
  return json({success:true,data:[]});
 });
 assert.deepEqual(empty,{success:true,data:[]});
 for(const payload of [json({success:true,data:[]},503),json({success:true,data:{}}),json({success:false,data:[]}),new Response('<h1>error</h1>')]){
  await assert.rejects(readReportJson(path,signal,Array.isArray,async()=>payload),ReportReadError);
 }
});

test('only the documented 404 means valid optional snapshot absence',async()=>{
 const body={success:false,message:'Tidak ada data fluktuasi tersimpan'};
 assert.deepEqual(await readReportJson('/api/fluktuasi',signal,Array.isArray,async()=>json(body,404)),{success:true,data:null});
 await assert.rejects(readReportJson('/api/fluktuasi/sheet-rows?accountCodes=fixture',signal,Array.isArray,async()=>json(body,404)),ReportReadError);
 await assert.rejects(readReportJson('/api/fluktuasi',signal,Array.isArray,async()=>json({success:false,message:'Other'},404)),ReportReadError);
});

test('optional outage is marked; a denied optional source never degrades to fallback',async()=>{
 const issues=new Set();
 const res=await readSupplement(()=>readReportJson('/api/fluktuasi/keywords',signal,Array.isArray,
  async()=>json({},503)),'Aturan klasifikasi',issues,[]);
 assert.deepEqual(res,{success:false,data:[]});
 assert.deepEqual([...issues],['Aturan klasifikasi']);
 const empty=await readSupplement(()=>readReportJson('/api/fluktuasi/sheet-rows',signal,acceptsSheetRows,
  async()=>json({success:true,data:[]})),'Rincian transaksi',issues,[]);
 assert.deepEqual(empty,{success:true,data:[]});
 for(const status of [401,403]){
  await assert.rejects(readSupplement(()=>readReportJson('/api/fluktuasi/sheet-rows',signal,acceptsSheetRows,
   async()=>json({},status)),'Rincian transaksi',issues,[]),e=>e instanceof ReportReadError&&e.accessDenied);
 }
 assert.equal(issues.size,1);
 assert.equal(acceptsSheetRows([{accountCode:'sample',rows:[null]}]),false);
});
