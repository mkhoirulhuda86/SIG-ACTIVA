import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import * as XLSX from 'xlsx';
import {Prisma} from '@prisma/client';
import type {DesktopMaster} from './desktop-workbook';
import {patchNativeSheet} from './native-7000-revision';
import {planNative2000Revision} from './native-2000-revision';
import {buildRevisedWorkbook,REVISION_SHEET} from './revised-workbook';
import type {computeDesktopCostPackage} from './compact-engine';

const scope={companyCode:'2000' as const,fiscalYear:2026,fiscalPeriod:11};
const nature=(natureId:number,groupCode:'ADUM'|'PASAR')=>({natureId,costGroupId:natureId,groupCode,natureCode:'N04',
 natureLabel:'Tenaga Kerja',groupLabel:groupCode,active:true,calculationType:'MAPPED'} as DesktopMaster['natures'][number]);
const master:DesktopMaster={scope,revision:1,natures:[nature(1,'ADUM'),nature(2,'PASAR')],mappings:[],coaDirectory:[],adjustments:[]};
const change={group:'PASAR',code:'N04',amount:new Prisma.Decimal('1234.50'),row:10};

function synthetic(){
 const wb=XLSX.utils.book_new();
 for(const name of ['CS SIG','Rincian Biaya','TB','cc_adm','cc_psr','cc_drv','Control']){
   const cells=name==='CS SIG'?{
    B38:{t:'s',v:'Tenaga Kerja'},A44:{t:'s',v:'Total Pemasaran'},
    C38:{t:'n',v:10,f:"SUMIF('Rincian Biaya'!$E$4:$E$383,'CS SIG'!B38,'Rincian Biaya'!$J$4:$J$383)/1000-cc_drv!C8"},
    C44:{t:'n',v:20,f:'SUM(C35:C43)'},C47:{t:'n',v:50,f:'C32+C44+C20'},
    C49:{t:'n',v:2,f:'C48-C47'},C51:{t:'n',v:0,f:'C49-C50'},
   }:name==='Control'?{B12:{t:'n',v:0,f:"'CS SIG'!C51*1000"}}:{A1:{t:'n',v:1}};
   XLSX.utils.book_append_sheet(wb,{'!ref':'A1:C51',...cells},name);
 }
 return wb;
}

test('native 2000 cascades signed adjustment while retaining PASAR derivatif and reconciliation formulas',()=>{
 const wb=synthetic(),out=planNative2000Revision(wb,master,[change]);
 assert.deepEqual(out.map(x=>[x.sheet,x.cell,x.value]),[
  ['CS SIG','C38','11.2345'],['CS SIG','C44','21.2345'],['CS SIG','C47','51.2345'],
  ['CS SIG','C49','0.7655'],['CS SIG','C51','-1.2345'],['Control','B12','-1234.5']]);
 assert.match(out[0].formula,/-cc_drv!C8\)\+\('TB Revisi SIG Activa'!D10\/1000\)$/);
 assert.equal(out[1].formula,'SUM(C35:C43)');
 assert.equal(out[5].formula,"'CS SIG'!C51*1000");
 assert.equal(wb.Sheets['CS SIG'].C38.v,10);
 wb.Sheets['CS SIG'].C38.f='A1';
 assert.throws(()=>planNative2000Revision(wb,master,[change]),/Rumus atau nilai dasar/);
 assert.throws(()=>planNative2000Revision(wb,master,[{...change,code:'N10'}]),/belum punya tautan/);
});

test('private Adib November reference preserves native/source sheet values and formula cascade (synthetic adjustment)',
 {skip:!process.env.TEST_ADIB_TB2000_WORKBOOK},()=>{
 const raw=readFileSync(process.env.TEST_ADIB_TB2000_WORKBOOK!);
 const actual=XLSX.read(raw,{type:'buffer',cellFormula:true});
 const packet=(delta:number)=>{
  const passthrough=Number(actual.Sheets['CS SIG'].C44.v)*1000;
  const item=Number(actual.Sheets['CS SIG'].C38.v)*1000;
  const adm=Number(actual.Sheets['CS SIG'].C32.v)*1000;
  return {scope,sourceSha256:'a'.repeat(64),mappingSha256:'b'.repeat(64),adjustmentSha256:(delta?'d':'c').repeat(64),
   engine:'private template check',groupTotals:[{group:'ADUM',amount:adm.toFixed(2)},{group:'PASAR',amount:(passthrough+delta).toFixed(2)}],
   companyTotal:(adm+passthrough+delta).toFixed(2),natureTotals:[
    {costGroupId:1,natureId:1,groupCode:'ADUM',natureCode:'N04',amount:adm.toFixed(2)},
    {costGroupId:2,natureId:2,groupCode:'PASAR',natureCode:'N04',amount:(item+delta).toFixed(2)},
    {costGroupId:2,natureId:3,groupCode:'PASAR',natureCode:'N05',amount:(passthrough-item).toFixed(2)},
   ]} as ReturnType<typeof computeDesktopCostPackage>['body'];
 };
 const delta=1234.5;
 const withAdjustment:DesktopMaster={...master,adjustments:[{adjustmentId:1,impactKind:'NATURE',costGroupId:2,natureId:2,
  groupCode:'PASAR',natureCode:'N04',coaId:null,amount:delta.toFixed(2),reason:'Pengujian lokal',
  reference:'SIMULASI',targetActive:true,natureCalculationType:'MAPPED'}]};
 const revised=XLSX.read(buildRevisedWorkbook(raw,withAdjustment,packet(0),packet(delta)),{type:'buffer',cellFormula:true});
 assert.deepEqual(revised.SheetNames,[...actual.SheetNames,REVISION_SHEET]);
 for(const sheet of ['Rincian Biaya','TB','cc_adm','cc_psr','cc_drv']){
  if(JSON.stringify(revised.Sheets[sheet])!==JSON.stringify(actual.Sheets[sheet]))assert.fail('Source sheet changed: '+sheet);
 }
 assert.match(revised.Sheets['CS SIG'].C38.f,/-cc_drv!C8\)\+\('TB Revisi SIG Activa'!D\d+\/1000\)$/);
 assert.equal(revised.Sheets['CS SIG'].C44.f,actual.Sheets['CS SIG'].C44.f);
 assert.ok(Math.abs(Number(revised.Sheets['CS SIG'].C44.v)-Number(actual.Sheets['CS SIG'].C44.v)-delta/1000)<0.00001);
 assert.ok(Math.abs(Number(revised.Sheets.Control.B12.v)-Number(actual.Sheets.Control.B12.v)+delta)<0.01);
});

test('x-prefixed OOXML rewrites existing formula cells without cache and preserves styles / raw worksheets',()=>{
 type Zip={FullPaths:string[];FileIndex:Array<{content:Uint8Array}>};
 const zipApi=(XLSX as unknown as {CFB:{read(x:Buffer,o:object):Zip;write(z:Zip,o:object):Buffer;utils:{cfb_add(z:Zip,p:string,data:Buffer):void;cfb_del(z:Zip,p:string):boolean}}}).CFB;
 const original=XLSX.write(synthetic(),{type:'buffer',bookType:'xlsx'}) as Buffer;
 const zip=zipApi.read(original,{type:'buffer'});
 for(const [slot,rawCell] of [[1,'X99'],[7,'B12']] as const){
  const path='xl/worksheets/sheet'+slot+'.xml', full=zip.FullPaths.find((p:string)=>p.endsWith('/'+path));
  assert.ok(full); const i=zip.FullPaths.indexOf(full);
  let xml=Buffer.from(zip.FileIndex[i].content).toString('utf8');
  xml=xml.replace(new RegExp('(<c r="'+rawCell+'"[^>]*>[\\s\\S]*?<\\/f>)<v>[^<]*<\\/v>'),'$1')
    .replace(/xmlns="/,'xmlns:x="')
    .replace(/<(\/?)([A-Za-z][\w-]*)(?=[\s/>])/g,'<$1x:$2');
  assert.match(xml,/<x:worksheet/);
  if(slot===7){
   const styled=xml.replace(/(<x:c r="B12")([^>]*>)/,'$1 s="113"$2');
   const patched=patchNativeSheet(styled,[{sheet:'Control',cell:'B12',formula:"'CS SIG'!C51*1000",value:'-1234.50'}],x=>x);
   assert.match(patched,/<x:c r="B12" s="113"[^>]*><x:f>'CS SIG'!C51\*1000<\/x:f><x:v>-1234\.50<\/x:v><\/x:c>/);
  }
  if(slot===7)assert.match(xml,/<x:c r="B12"[^>]*><x:f>[^<]+<\/x:f><\/x:c>/);
  zipApi.utils.cfb_del(zip,full);
  zipApi.utils.cfb_add(zip,path,Buffer.from(xml));
 }
 const buffer=zipApi.write(zip,{type:'buffer',fileType:'zip'});
 const read=XLSX.read(buffer,{type:'buffer',cellFormula:true,sheetStubs:true});
 assert.equal(read.Sheets.Control.B12.f,"'CS SIG'!C51*1000");
 const actual=planNative2000Revision(read,master,[change]);
 assert.equal(actual.find(x=>x.cell==='B12')?.value,'-1234.5');
 read.Sheets.Control.B12.f='1';
 assert.throws(()=>planNative2000Revision(read,master,[change]),/Control!B12/);
});
