import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import type { DesktopMaster } from './desktop-workbook';
import { HPP_BUILDING_LEGACY_NATURE_7000 } from '../calculations/company-7000-desktop';

const d=(v:number|string)=>new Prisma.Decimal(v);
const money=(v:Prisma.Decimal)=>v.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
const clean=(v:string|undefined)=>(v??'').replace(/[$\s]/g,'').toUpperCase();

const scopeIsNovember=(m:DesktopMaster)=>m.scope.fiscalYear===2026&&m.scope.fiscalPeriod===11;

// The caller calculates the full packet first, so Engine 1 has already checked
// any legacy Building adjustment against the TB. It is never applied to a workbook again.
export function partitionEmbedded7000Adjustments(
 workbook:XLSX.WorkBook,master:DesktopMaster,enginePreAdjustmentHpp:string|undefined,
){
 const pending=master.scope.companyCode==='7000'?
   master.adjustments.filter(a=>a.natureCode!==HPP_BUILDING_LEGACY_NATURE_7000):master.adjustments;
 const unadjusted={embedded:[] as DesktopMaster['adjustments'],pending};
 const gh=workbook.Sheets.GHoPO,tb=workbook.Sheets.tb;
 if(master.scope.companyCode!=='7000'||!gh||!tb||enginePreAdjustmentHpp===undefined||
    typeof gh.B19?.v!=='number')return unadjusted;
 const native=money(d(gh.B19.v).mul(1000));
 const discrepancy=native.sub(enginePreAdjustmentHpp);
 if(discrepancy.isZero())return unadjusted;
 const refs=/^SUMIF\(TB!L\d+:L\d+,5,TB!J\d+:J\d+\)\/1000-\(SUM\(TB!J(\d+):J(\d+)\)\/1000\)$/.exec(clean(gh.D18?.f));
 const legacy=clean(gh.D19?.f)==='L3'&&/^\s*0(?:\.0+)?$/.test(String(gh.L6?.v??0));
 const current=clean(gh.D19?.f)==='L3+L6'&&clean(gh.L6?.f)==="-'BATUBARA'!D30/1000"&&
   scopeIsNovember(master)&&typeof gh.L6?.v==='number'&&gh.L6.v<0;
 if(!refs||!(legacy||current)||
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
 const raw=money(d(gh.L3.v).mul(1000));
 // Building is already included in the unadjusted HPP basis on both sides.
 if(!raw.eq(discrepancy))return unadjusted;
 const candidates=pending.filter(a=>a.groupCode==='HPP'&&a.impactKind==='HPP_BASIS_AND_NATURE'&&
   a.natureCode==='H01'&&raw.eq(a.amount));
 if(candidates.length!==1)
   throw new Error('Excel sumber sudah memuat penyesuaian HPP; data penyesuaian aktif tidak cocok. Revisi ditahan agar tidak dihitung ganda.');
 const ids=new Set(candidates.map(a=>a.adjustmentId));
 return {embedded:candidates,pending:pending.filter(a=>!ids.has(a.adjustmentId))};
}
