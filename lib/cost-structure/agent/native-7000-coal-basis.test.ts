import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Prisma} from '@prisma/client';
import * as XLSX from 'xlsx';
import {readNative7000CoalBasis} from './native-7000-coal-basis';

const scope={companyCode:'7000' as const,fiscalYear:2026,fiscalPeriod:11};
function fixture(){
 const book=XLSX.utils.book_new();
 const n=(v:number,f?:string)=>({t:'n' as const,v,...(f?{f}:{})});
 const approved=XLSX.utils.aoa_to_sheet([[],['112-100-0009',100,1000,1,'approved','KOB1 trace'],['112-100-0010',20,400,1,'approved','KOB1 trace']]);
 const raw=XLSX.utils.aoa_to_sheet([[],['7000',2026,11,'112-100-0009','100.000','TON','1000.00','IDR','KOB1 trace'],
  ['7000',2026,11,'112-100-0010','20.000','TON','400.00','IDR','KOB1 trace']]);
 XLSX.utils.book_append_sheet(book,approved,'DMO Approved Inputs');
 XLSX.utils.book_append_sheet(book,raw,'DMO_SAP_SOURCE');
 XLSX.utils.book_append_sheet(book,{L6:n(-.2,"-'Batu bara'!D30/1000"),D19:n(-.2,'L3+L6'),'!ref':'D6:L19'},'GHoPO');
 XLSX.utils.book_append_sheet(book,{D29:n(10,"'DMO Approved Inputs'!C2/'DMO Approved Inputs'!B2"),
  D30:n(200,'ROUND(D29*C22,2)'),C14:n(80,"'DMO Approved Inputs'!B2-C22"),C22:n(20,"'DMO Approved Inputs'!B3"),
  D14:n(800,"'DMO Approved Inputs'!C2-D30"),'!ref':'C14:D30'},'Batu bara');
 return book;
}
const lineage=[14,22].map(sourceRowId=>({amount:new Prisma.Decimal(0),logicalSourceCode:'COAL',sourceRowIds:[sourceRowId],sourceReference:{}}));
test('reads a matching pre-netted native coal deduction with same-job quantity and nominal evidence',()=>{
 const b=fixture(),f=readNative7000CoalBasis(b,scope,lineage);
 assert.equal(f?.amount.toFixed(2),'-200.00');
 assert.deepEqual(f?.sourceRowIds,[14,22]);
 assert.equal(readNative7000CoalBasis(b,{...scope,fiscalPeriod:10},lineage),undefined);
});
test('rejects stale proof and a tampered source deduction',()=>{
 const a=fixture();a.Sheets.DMO_SAP_SOURCE.C3.v=10;
 assert.throws(()=>readNative7000CoalBasis(a,scope,lineage),/same-job/);
 const b=fixture();b.Sheets.GHoPO.L6.v=-.25;
 assert.throws(()=>readNative7000CoalBasis(b,scope,lineage),/does not match/);
});
