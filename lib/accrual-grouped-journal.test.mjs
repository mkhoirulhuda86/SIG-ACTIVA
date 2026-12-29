import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import ExcelJS from 'exceljs';
import * as allocation from './accrual-cost-center-allocation.ts';
import * as journal from './accrual-journal-text.ts';

// Exercise the actual three download handlers with the production workbook library.
// Only the download boundary and clock are replaced; no browser, network, DB or SAP.
const page = readFileSync(new URL('../app/monitoring-accrual/page.tsx', import.meta.url), 'utf8');
function sourceOf(name) {
  const start = page.indexOf('  const ' + name + ' =');
  assert.notEqual(start, -1, name);
  const end = page.indexOf('\n  };', start);
  assert.notEqual(end, -1, name);
  return page.slice(start,end + 5);
}
const handlerNames=['handleDownloadJurnalSAPPerKodeAkun','handleDownloadJurnalSAPPerPeriode','handleDownloadJurnalSAPPerPeriodeTxt'];
const code=stripTypeScriptTypes(handlerNames.map(sourceOf).join('\n') + '\n({' + handlerNames.join(',') + '})');
const date=new Date(2026,11,22,12);
class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [date.getTime()])); } }
const period=(bulan,amountAccrual,tahun=2026)=>({bulan,amountAccrual,tahun,periodeKe:1,costcenters:[]});
const allocations=[{costCenter:'2003000100',basisPoints:6000},{costCenter:'2003000200',basisPoints:4000}];
const base={id:1,companyCode:'2000',kdAkr:'21600020',kdAkunBiaya:'61110002',costCenter:'2001000100',costCenterAllocations:allocations,headerText:'TEST',noPo:'123',deskripsi:'synthetic',saldoAwal:0,totalAmount:0};
function setup() {
  const downloads=[], messages=[];
  let blob;
  const ctx={
    ...allocation,...journal,Date:FixedDate,Blob,
    loadExcelLibraries:async()=>({ExcelJS}),
    checkHandakDetails:(item,rows,expected)=>!journal.handakDetailError(item,rows,expected),
    URL:{createObjectURL:b=>{blob=b;return 'blob:test';},revokeObjectURL:()=>{}},
    document:{createElement:()=>({click(){downloads.push({blob,filename:this.download});}}),body:{appendChild(){},removeChild(){}}},
    toast:{info:m=>messages.push(m),error:m=>{throw new Error(m);}},
    console,
  };
  const handlers=vm.runInNewContext(code,ctx);
  return {downloads,messages,handlers};
}
async function rowsFrom(download) {
  if (download.filename.endsWith('.txt')) return (await download.blob.text()).split('\n').map(l=>l.split('\t'));
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await download.blob.arrayBuffer());
  const sheet=workbook.worksheets[0], rows=[];
  for(let i=3;i<=sheet.rowCount;i++) rows.push(Array.from({length:19},(_,j)=>String(sheet.getRow(i).getCell(j+1).value??'')));
  return rows;
}
async function grouped(item,format) {
  const {handlers,downloads,messages}=setup();
  await handlers.handleDownloadJurnalSAPPerKodeAkun(item.kdAkr,[item],format,item.companyCode,'accrual');
  return {messages,rows:downloads.length ? await rowsFrom(downloads[0]) : []};
}
async function perPeriod(item,active,format) {
  const {handlers,downloads}=setup();
  await (format==='excel' ? handlers.handleDownloadJurnalSAPPerPeriode(item,active) : handlers.handleDownloadJurnalSAPPerPeriodeTxt(item,active));
  return downloads.length ? await rowsFrom(downloads[0]) : [];
}
const compare = rows => rows.map(r=>[r[9],Number(r[10]),r[13],r[4]]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
for(const companyCode of ['2000','7000']) {
  for(const format of ['excel','txt']) {
    test(companyCode+' '+format+': zero, missing month, opening balance never produce a journal',async()=>{
      const active=period('Des 2026',0), prior=period('Nov 2026',10000000), future=period('Jan 2027',5000000,2027);
      for(const item of [
        {...base,companyCode,periodes:[prior,active,future]},
        {...base,companyCode,periodes:[prior,future]},
        {...base,companyCode,saldoAwal:20000000,totalAmount:20000000,periodes:[active]},
        {...base,companyCode,saldoAwal:20000000,periodes:[]},
        {...base,companyCode,periodes:[prior,{...active,costcenters:[{amount:99,costCenter:'STALE'}]}]},
      ]) {
        const result=await grouped(item,format);
        assert.deepEqual(result.rows,[]);
        assert.equal(result.messages.length,1);
      }
      assert.deepEqual(await perPeriod({...base,companyCode},active,format),[]);
    });
    test(companyCode+' '+format+': only December amount; master split matches per-period output',async()=>{
      const active=period('Des 2026',1000000);
      const item={...base,companyCode,periodes:[period('Nov 2026',10000000),active]};
      const {rows}=await grouped(item,format);
      assert.equal(rows.length,3);
      assert.ok(rows.every(r=>r.length===19&&r[1]===companyCode&&r[4]==='20261222'));
      assert.deepEqual(compare(rows),compare(await perPeriod(item,active,format)));
      assert.deepEqual(compare(rows),compare([['','','','','20261222','','','','','21600020','-1000000','','','','','','','',''],['','','','','20261222','','','','','61110002','600000','','','2003000100','','','','',''],['','','','','20261222','','','','','61110002','400000','','','2003000200','','','','','']]));
      assert.equal(rows.reduce((s,r)=>s+Number(r[10]),0),0);
    });
    test(companyCode+' '+format+': existing explicit period details override percentage and preserve GL',async()=>{
      const active={...period('Des 2026',1000000),costcenters:[{amount:1000000,costCenter:'0001234567',kdAkunBiaya:'61110003'}]};
      const item={...base,companyCode,periodes:[active]};
      const {rows}=await grouped(item,format);
      assert.equal(rows.length,2);
      assert.deepEqual(compare(rows),compare(await perPeriod(item,active,format)));
      assert.ok(rows.some(r=>r[9]==='61110003'&&r[10]==='1000000'&&r[13]==='0001234567'));
    });
  }
}
test('single cost center without master split retains normal two-row journal',async()=>{
  const active=period('Des 2026',1000000);
  const item={...base,costCenterAllocations:[],periodes:[active]};
  for(const format of ['excel','txt']){
    const {rows}=await grouped(item,format);
    assert.equal(rows.length,2);
    assert.deepEqual(compare(rows),compare(await perPeriod(item,active,format)));
    assert.ok(rows.some(r=>r[9]===item.kdAkunBiaya&&r[13]===item.costCenter&&Number(r[10])===1000000));
  }
});
test('HANDAK retains exact period GL allocation with balanced journal',async()=>{
  const active={...period('Des 2026',1000000),costcenters:[{amount:600000,costCenter:'7003000100',kdAkunBiaya:'61310003'},{amount:400000,costCenter:'7003000200',kdAkunBiaya:'61310001'}]};
  const item={...base,companyCode:'7000',noPo:'HANDAK',kdAkr:'21600024',periodes:[active]};
  for(const format of ['excel','txt']){
    const {rows}=await grouped(item,format);
    assert.equal(rows.length,3);
    assert.deepEqual(compare(rows),compare(await perPeriod(item,active,format)));
    assert.equal(rows.reduce((s,r)=>s+Number(r[10]),0),0);
  }
});
