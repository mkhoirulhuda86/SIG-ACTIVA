import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { ghopoHash, originalGhopoResponse, previewGhopoFile } from './original';
import { parseClosing } from './workbook';

test('downloads uploaded automation output byte-for-byte, retaining sheet names and formulas',async()=>{
 const wb=new ExcelJS.Workbook();
 const g=wb.addWorksheet('GHOPO');
 g.addRows([['RINCIAN HPP (Rp Juta) - 2026-11'],[],['ACCOUNT','KETERANGAN','Line Plant',null,'Total'],[null,null,'Tuban 2\n7303','Tuban 3\n7304'],['VAR'],['Bahan Bakar'],['62110005','Batu bara',5,0,5]]);
 g.getCell('C7').value={formula:'KOB1!A1',result:5};
 for(const name of ['COOIS','KOB1','KSB1','INPUT_CLOSING','STATUS_RUN']) wb.addWorksheet(name).getCell(name==='INPUT_CLOSING'?'A3':'A1').value=name==='INPUT_CLOSING'?'INPUT LENGKAP':5;
 const original=Uint8Array.from(new Uint8Array(await wb.xlsx.writeBuffer()));
 const hash=ghopoHash(original);
 assert.equal((await parseClosing(original.buffer,'2026-11',true)).totalCents,500000000);
 const response=originalGhopoResponse({name:'GHOPO 202611 Uji.xlsx',bytes:original,hash});
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.match(response.headers.get('content-disposition')??'',/filename\*=UTF-8''GHOPO%20202611%20Uji\.xlsx/);
 const copy=new Uint8Array(await response.arrayBuffer());
 assert.deepEqual(copy,original);
 const output=new ExcelJS.Workbook();
 await output.xlsx.load(copy.buffer);
 assert.equal(output.worksheets.length,6);
 assert.deepEqual(output.getWorksheet('GHOPO')?.getCell('C7').value,{formula:'KOB1!A1',result:5});
 assert.throws(()=>originalGhopoResponse({name:'bad.xlsx',bytes:original,hash:'incorrect'}),/Invalid original/);
});

test('simulation is explicitly labelled and cannot be mistaken for an uploaded automation workbook',async()=>{
 const sim=await previewGhopoFile('2026-11');
 assert.match(sim?.name??'',/SIMULASI/);
 assert.equal(previewGhopoFile('2026-12'),null);
 await assert.rejects(()=>parseClosing(Uint8Array.from(sim!.bytes).buffer,'2026-11',true),/workbook asli/);
});