import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { normalizeLabel } from './source-registry';

const normalizeFormula = (v: string | undefined) => (v ?? '').replace(/\$/g,'').replace(/\s+/g,'').toUpperCase();

/** Interpret only the final script's two local cell references. Never execute
 * formulas, follow external links, or silently fall back when the final layout
 * supplies the formula but its shape isn't recognized. */
export function readFinal7000CoalReferences(summary: XLSX.WorkSheet) {
  const labels = XLSX.utils.sheet_to_json<unknown[]>(summary,{header:1,range:'A1:B100',defval:null,blankrows:true});
  const select = (label:string) => labels.flatMap((r,i)=>normalizeLabel(String(r[0]??''))===label?[i+1]:[]);
  const coal = select('BATU BARA');
  const inbound = select('BATU BARA INBOUND');
  if (!coal.length && !inbound.length) return null;
  if (coal.length!==1 || inbound.length!==1) throw new Error('Kategori batubara pada GHoPO tidak unik.');
  const formulaH = normalizeFormula(summary['B'+coal[0]]?.f);
  const formulaI = normalizeFormula(summary['B'+inbound[0]]?.f);
  if (!formulaH && !formulaI) return null; // Existing value-only legacy imports.
  const match = (v:string,c:'H'|'I') =>
    new RegExp("^\\('BATUBARA'!"+c+"([1-9]\\d{0,4})\\+'BATUBARA'!"+c+"([1-9]\\d{0,4})\\)/1000$").exec(v);
  const h = match(formulaH,'H');
  const i = match(formulaI,'I');
  if (!h || !i || h[1]===h[2] || [h[1],h[2]].sort().join(',') !== [i[1],i[2]].sort().join(',')) {
    throw new Error('Formula batubara dan inbound tidak menunjuk ke dua baris sumber yang sama.');
  }
  return [Number(h[1]),Number(h[2])];
}

/**
 * Recognize a balanced, full reversal of a negative Pemasaran balance into
 * HPP on the same GL. This is evidence for the active workbook only, not a
 * persistent mapping or a number to repeat next month. Do not evaluate or
 * accept arbitrary spreadsheet formulas.
 */
export function readFinal7000PasarReversals(sheet: XLSX.WorkSheet) {
 const out=new Map<number,{gl:string;pasarIncrease:string}>();
 const already=new Set<string>();
 const D=(v:number|string)=>new Prisma.Decimal(v);
 for(let row=4;row<=399;row++){
   const gl=String(sheet['B'+row]?.v??'');
   if(!/^\d{8}$/.test(gl))continue;
   const hpp=normalizeFormula(sheet['D'+row]?.f), pasar=normalizeFormula(sheet['F'+row]?.f);
   const h=new RegExp('^\\+?K'+row+'\\+L'+row+'-M'+row+'-Q'+row+'-R'+row+'-(\\d+(?:\\.\\d{1,2})?)$').exec(hpp);
   const p=new RegExp('^\\+?O'+row+'\\+R'+row+'\\+(\\d+(?:\\.\\d{1,2})?)$').exec(pasar);
   if(!h||!p)continue;
   const a=D(p[1]), raw=sheet['O'+row]?.v, stat=sheet['R'+row]?.v??0, final=sheet['F'+row]?.v;
   if(!a.isPositive()||!a.eq(h[1])||typeof raw!=='number'||!a.eq(D(raw).neg())||stat!==0||final!==0)
     throw new Error('Reklas Pemasaran ke HPP tidak seimbang atau tidak cocok dengan data sumber: GL '+gl+'.');
   if(already.has(gl))throw new Error('Reklas GL ganda pada rincian biaya: '+gl+'.');
   already.add(gl);out.set(row,{gl,pasarIncrease:a.toFixed(2)});
 }
 return out;
}

/** For the workbook's freight/warehouse GLs, preserve the complete DRV leg
 * including current-period FBL3N and cost-center offsets. An unbalanced or
 * incomplete detailed row cannot replace the legacy derivative component. */
export function readFinal7000DerivativeAllocations(sheet:XLSX.WorkSheet){
 const gls=new Set(['68140005','68140006','68170002']);
 const out=new Map<number,{gl:string;amount:string;tb:string}>();
 const seen=new Set<string>();
 for(let row=4;row<=396;row++){
   const gl=String(sheet['B'+row]?.v??'');
   if(!gls.has(gl))continue;
   const f=(cell:string)=>sheet[cell+row]?.v;
   const drv=f('G');
   if(typeof drv!=='number'||!Number.isFinite(drv))continue;
   const fields=['D','E','F','G','H','I'].map(x=>f(x));
   if(seen.has(gl)||fields.some(x=>typeof x!=='number'||!Number.isFinite(x)))
     throw new Error('Rincian Derivatif tidak lengkap atau ganda untuk GL '+gl+'.');
   const [hpp,adum,pasar,amount,total,tb]=fields.map(x=>new Prisma.Decimal(x));
   if(!hpp.add(adum).add(pasar).add(amount).toDecimalPlaces(2).eq(total.toDecimalPlaces(2))||
      !total.toDecimalPlaces(2).eq(tb.toDecimalPlaces(2)))
     throw new Error('Rincian Derivatif tidak seimbang dengan total akun GL '+gl+'.');
   seen.add(gl);out.set(row,{gl,amount:amount.toFixed(2),tb:tb.toFixed(2)});
 }
 return out;
}
