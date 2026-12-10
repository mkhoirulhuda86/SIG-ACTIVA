import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { ghopoWorkbook, packSnapshot, unpackSnapshot } from './snapshot';
import { parseClosing } from './workbook';
import { demoSnapshots, plantDemoReport } from './demo';
import { readFilters, summarizeGroups } from './report';

test('one source sheet per selected month, excludes other sheets and formula links, retains cached amounts',async()=>{
 const raw=new ExcelJS.Workbook();
 const s=raw.addWorksheet('GHOPO');
 s.addRows([['RINCIAN HPP (Rp Juta) - 2026-11'],[],['ACCOUNT','KETERANGAN','Line Plant',null,'TOTAL'],[null,null,'Tuban 2\n7303','Tuban 3\n7304'],['VAR'],['Bahan bakar'],['62110005','Batu bara',null,0,5]]);
 s.getCell('C7').value={formula:"'Base'!A1",result:5};
 s.mergeCells('C3:D3');
 raw.addWorksheet('Base').getCell('A1').value=5;
 const {snapshot,rows}=await parseClosing(new Uint8Array(await raw.xlsx.writeBuffer()).buffer,'2026-11');
 const book=new ExcelJS.Workbook();
 const bytes=await ghopoWorkbook([{period:'2026-11',snapshot:unpackSnapshot(packSnapshot(snapshot))}]);
 await book.xlsx.load(bytes);
 assert.deepEqual(book.worksheets.map(ws=>ws.name),['GHOPO 11.26']);
 const actual=book.worksheets[0];
 assert.equal(actual.getCell('C7').value,5);
 assert.equal(actual.getCell('D7').value,0);
 assert.equal(actual.getCell('D3').master.address,'C3');
 assert.deepEqual((await parseClosing(new Uint8Array(bytes).buffer,'2026-11')).rows,rows);
});

test('preview uses the same GHOPO sheet and excludes unpublished December',async()=>{
 const filters=readFilters(new URLSearchParams('from=2026-10&to=2026-12&plant=7303&account=62110005'));
 const sources=demoSnapshots(filters.from,filters.to);
 assert.deepEqual(sources.map(s=>s.period),['2026-10','2026-11']);
 const book=new ExcelJS.Workbook();
 const bytes=await ghopoWorkbook(sources);
 await book.xlsx.load(bytes);
 assert.deepEqual(book.worksheets.map(ws=>ws.name),['GHOPO 10.26','GHOPO 11.26']);
 const parsed=await parseClosing(new Uint8Array(bytes).buffer,'2026-11');
 const selected=parsed.rows.find(line=>line.plant==='7303'&&line.account==='62110005');
 const report=plantDemoReport(filters);
 assert.equal(report.monthly['2026-11'],selected?.cents);
 assert.equal(report.monthly['2026-12'],undefined);
 assert.equal(summarizeGroups(report.rows)[0].name,'Bahan Bakar');
 assert.equal(parsed.plantCount,17);
});