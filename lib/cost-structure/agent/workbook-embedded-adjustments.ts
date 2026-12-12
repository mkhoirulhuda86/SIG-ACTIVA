import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import type { DesktopMaster } from './desktop-workbook';

const d=(v:number|string)=>new Prisma.Decimal(v);
const money=(v:Prisma.Decimal)=>v.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
const clean=(v:string|undefined)=>(v??'').replace(/[$\s]/g,'').toUpperCase();

/** Only recognize the two independently identifiable adjustments in the
 * native GHoPO layout. A matching total alone is not sufficient evidence. */
export function partitionEmbedded7000Adjustments(
 workbook:XLSX.WorkBook,master:DesktopMaster,enginePreAdjustmentHpp:string|undefined,
){
 const unadjusted={embedded:[] as DesktopMaster['adjustments'],pending:master.adjustments};
 const gh=workbook.Sheets.GHoPO,tb=workbook.Sheets.tb;
 if(master.scope.companyCode!=='7000'||!gh||!tb||enginePreAdjustmentHpp===undefined||
    typeof gh.B19?.v!=='number')return unadjusted;
 const native=money(d(gh.B19.v).mul(1000));
 const discrepancy=native.sub(enginePreAdjustmentHpp);
 if(discrepancy.isZero())return unadjusted;
 const refs=/^SUMIF\(TB!L\d+:L\d+,5,TB!J\d+:J\d+\)\/1000-\(SUM\(TB!J(\d+):J(\d+)\)\/1000\)$/.exec(clean(gh.D18?.f));
 if(!refs||clean(gh.D19?.f)!=='L3'||!/^\s*0(?:\.0+)?$/.test(String(gh.L6?.v??0))||
    !clean(gh.B3?.f).endsWith('+L3')||clean(gh.B19?.f)!=='SUM(B3:B18)'||typeof gh.L3?.v!=='number')
   return unadjusted;
 const start=Number(refs[1]),end=Number(refs[2]);
 if(!Number.isSafeInteger(start)||end!==start+1||start<1||end>10000)return unadjusted;
 const amounts=new Map<string,Prisma.Decimal>();
 for(const row of [start,end]){
   const gl=String(tb['H'+row]?.v??''), v=tb['J'+row]?.v;
   if(!['51300003','51300004'].includes(gl)||typeof v!=='number'||!Number.isFinite(v)||amounts.has(gl))return unadjusted;
   amounts.set(gl,d(v));
 }
 const building=money(amounts.get('51300004')!.neg()),raw=money(d(gh.L3.v).mul(1000));
 if(!building.add(raw).eq(discrepancy))return unadjusted;
 const expected=new Map([['H17_BUILDING',building],['H01',raw]]);
 const candidates=master.adjustments.filter(a=>a.groupCode==='HPP'&&a.impactKind==='HPP_BASIS_AND_NATURE'&&
   expected.get(a.natureCode)?.eq(a.amount));
 if(candidates.length!==2||new Set(candidates.map(a=>a.natureCode)).size!==2)
   throw new Error('Excel sumber sudah memuat penyesuaian HPP; data penyesuaian aktif tidak cocok. Revisi ditahan agar tidak dihitung ganda.');
 const ids=new Set(candidates.map(a=>a.adjustmentId));
 return {embedded:candidates,pending:master.adjustments.filter(a=>!ids.has(a.adjustmentId))};
}
