import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { buildReport, readFilters, periodRange, summarizeGroups } from './report';
import { readPlantGrid, parseClosing } from './workbook';
import { createPlantExport } from './export';

const grid = [
 ['RINCIAN HPP (Rp Juta)'],
 [],
 ['ACCOUNT','KETERANGAN','Line Plant',null,null,'Total'],
 [null,null,'Tuban 2\n7303','Tuban 3\n7304','Sub total',null],
 ['62110005','Batu bara Low Calory',8.01234567,-2.00123456,6.01111111,6.01111111],
 ['62110004','Batu bara Medium',0,null,0,0],
 ['TOTAL','',100,100,200,200],
];
const workbookBytes = async (file: ExcelJS.Workbook) => new Uint8Array(await file.xlsx.writeBuffer()).buffer;
const rowError = (replace: number|string|undefined) => grid.map((r,i)=>i===4 ? r.map((x,j)=>j===5?replace:x) : r);
test('period window is inclusive, crosses years, and caps at 12 months',()=>{
 assert.deepEqual(periodRange('2025-12','2026-02'),['2025-12','2026-01','2026-02']);
 assert.equal(periodRange('2026-02','2026-02').length,1);
 assert.throws(()=>periodRange('2025-01','2026-01'));
 assert.throws(()=>periodRange('2026-02','2026-01'));
 assert.throws(()=>periodRange('2026-13','2026-13'));
});
test('reads scalar G/L x plant with cent precision, not subtotals, keeps zero and blanks distinct',()=>{
 const parsed=readPlantGrid(grid);
 assert.equal(parsed.totalCents,601111111);
 assert.equal(parsed.rows.length,3);
 assert.equal(parsed.blankCells,1);
 assert.equal(parsed.rows.find(x=>x.plant==='7304')?.cents,-200123456);
 assert.equal(parsed.rows.find(x=>x.account==='62110004')?.cents,0);
});
test('fails closed for mismatched totals, duplicate account, invalid units and uncached data',()=>{
 assert.throws(()=>readPlantGrid(rowError(123)),/tidak sama/);
 assert.throws(()=>readPlantGrid([...grid,grid[4]]),/duplikat/);
 assert.throws(()=>readPlantGrid([['Rp Ribu'],...grid.slice(1)]),/Rp Juta/);
 assert.throws(()=>readPlantGrid(grid.map((r,i)=>i===4?r.map((x,j)=>j===2?'#REF!':x):r)),/tidak valid/);
});
test('filter, chart, and Excel use one dataset; exported cents and missing periods agree',async()=>{
 const monthly=readPlantGrid(grid);
 const filters = readFilters(new URLSearchParams('from=2026-01&to=2026-03&plant=7303&account=62110004'));
 const period='2026-02';
 const report=buildReport({
   periods:[{period,source:'Example.xlsx',sheet:'GHOPO 02.26',publishedAt:'2026-03-01'}],
   lines:monthly.rows.map(x=>({...x,period})),
 },filters);
 assert.equal(report.monthly[period],0);
 assert.equal(report.monthly['2026-01'],undefined);
 assert.equal(report.rows.length,1);
 const book=new ExcelJS.Workbook();
 await book.xlsx.load(await createPlantExport(report,filters));
 const ws=book.getWorksheet('Tren Akun dan Plant')!;
 assert.equal(ws.getCell('A2').value,'62110004');
 assert.equal(ws.getCell('E2').value,null);
 assert.equal(ws.getCell('F2').value,0);
 assert.equal(ws.getCell('H2').value,0);
});
test('historical sheet is selected exactly, standalone report must attest period and input readiness',async()=>{
 const book=new ExcelJS.Workbook();
 const sheet=book.addWorksheet('GHOPO 11.26');
 sheet.addRows(grid);
 assert.equal((await parseClosing(await workbookBytes(book),'2026-11')).rows.length,3);
 await assert.rejects(()=>workbookBytes(book).then(bytes=>parseClosing(bytes,'2026-10')),/tidak ditemukan/);
 sheet.name='GHOPO'; sheet.getCell('A1').value='RINCIAN HPP (Rp Juta) - 2026-11';
 const closing=book.addWorksheet('INPUT_CLOSING'); closing.getCell('A3').value='INPUT BELUM LENGKAP';
 await assert.rejects(()=>workbookBytes(book).then(bytes=>parseClosing(bytes,'2026-11')),/belum lengkap/);
 closing.getCell('A3').value='INPUT LENGKAP';
 assert.equal((await parseClosing(await workbookBytes(book),'2026-11')).totalCents,601111111);
});
test('GHOPO group totals use source sections and preserve gross activity when net is zero',()=>{
 const header=grid.slice(0,4);
 const sample=[...header,['VAR'],['Bahan Bakar',null,0,0],
 ['62110005','Batu bara',2,-2,0,0],['TOTAL',null,2,-2,0,0],['FIXED'],['Tenaga kerja'],
 ['63110001','Gaji',3,0,3,3],['TOTAL',null,3,0,3,3],['62110004','Belum ada jenis',1,0,1,1]];
 const period='2026-11';
 const parsed=readPlantGrid(sample);
 assert.equal(parsed.rows.find(x=>x.account==='63110001')?.costType,'FIXED');
 const full=buildReport({periods:[],lines:parsed.rows.map(x=>({...x,period}))},readFilters(new URLSearchParams('from=2026-10&to=2026-11')));
 const grouped=summarizeGroups(full.rows);
 const fuel=grouped.find(x=>x.name==='Bahan Bakar')!;
 assert.equal(fuel.total,0);
 assert.equal(fuel.monthly['2026-10'],undefined);
 assert.equal(fuel.accounts[0].hasActivity,true);
 assert.equal(fuel.accounts[0].plants.length,2);
 assert.equal(grouped.reduce((n,g)=>n+g.total,0),full.total);
 assert(grouped.some(x=>x.name==='Belum dikelompokkan'&&x.total===100000000));
});
