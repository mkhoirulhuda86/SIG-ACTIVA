import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { readVerifiedDmoSources, sameDmoMaterial, type DmoDraftInput, type DmoScope, type DmoSource } from './draft';
import { replayApprovedGiCorrection } from './gi-correction';

const d=(n:number|string)=>new Prisma.Decimal(n);
const normalized=(n:unknown)=>String(n??'').replace(/[^a-z0-9]/gi,'').toLowerCase();
export const GI_REASON_PREFIX='Koreksi GI dan harga DMO Low Calory | ';
export function novemberGiScope(s:DmoScope){return s.companyCode==='7000'&&s.fiscalYear===2026&&s.fiscalPeriod===11;}
export function giInputs(workbook:XLSX.WorkBook,scope:DmoScope,sources:DmoSource[]){
 if(!novemberGiScope(scope))throw new Error('Koreksi GI R1 belum diotorisasi untuk periode ini.');
 const low=sources.find(x=>sameDmoMaterial(x.material)==='1121000009');
 const medium=sources.find(x=>sameDmoMaterial(x.material)==='1121000010');
 if(!low||!medium)throw new Error('Bukti KOB1 Low Calory dan Medium harus lengkap.');
 const ws=workbook.Sheets['Batu bara'], gh=workbook.Sheets.GHoPO;
 if(!ws||!gh||normalized(ws.A4?.v)!=='1121000009'||normalized(ws.A17?.v)!=='1121000010'||
   normalized(ws.B14?.v)!=='nov'||ws.C14?.f||ws.D14?.f||ws.G14?.f!=='E14*F14'||
   gh.B6?.f!=="('Batu bara'!H14+'Batu bara'!H22)/1000"||gh.B7?.f!=="('Batu bara'!I14+'Batu bara'!I22)/1000")
  throw new Error('Template asli R1 belum dapat dipastikan atau koreksi sudah masuk.');
 const value=(key:string)=>{
  const v=ws[key]?.v;
  if(typeof v!=='number'||!Number.isFinite(v))throw new Error('Nilai Excel sumber tidak lengkap.');
  return d(v);
 };
 for(const [row,s] of [[14,low],[22,medium]] as const){
  if(!value('C'+row).toDecimalPlaces(6).equals(s.quantityTon)||
    !value('D'+row).toDecimalPlaces(2).equals(s.sapAmount))
     throw new Error('Tonase dan nominal Excel tidak cocok dengan bukti KOB1.');
 }
 return {low:{...low,scope},medium:{...medium,scope},
   previousSplit:{dmoAmount:value('H14').toFixed(2),landedAmount:value('I14').toFixed(2)}};
}
export function planGiFromArchive(data:Buffer,scope:DmoScope,price:DmoDraftInput,approvalReference:string){
 const sources=readVerifiedDmoSources(data,scope);
 const book=XLSX.read(data,{type:'buffer',cellFormula:true});
 return replayApprovedGiCorrection({...giInputs(book,scope,sources),price,approvalReference});
}
