import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import type { FormulaDependency } from '../calculations/types';
import type { TbJobScope } from './tb-protocol';

const norm=(s:unknown)=>typeof s==='string'?s.replace(/[$\s]/g,'').toUpperCase():'';
const d=(x:number|string)=>new Prisma.Decimal(x);
const money=(x:Prisma.Decimal)=>x.toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
const near=(a:Prisma.Decimal,b:Prisma.Decimal,e='0.005')=>a.sub(b).abs().lt(e);

/** The exact November native builder already nets Low Cal by the proven second GI.
 * Carry that reduction as source lineage in Engine 1; never adjust SAP's raw TB. */
export function readNative7000CoalBasis(
  book:XLSX.WorkBook,scope:TbJobScope,coal:FormulaDependency[],
):FormulaDependency|undefined {
  const gh=book.Sheets.GHoPO, material=book.Sheets['Batu bara'];
  if(scope.companyCode!=='7000'||scope.fiscalYear!==2026||scope.fiscalPeriod!==11||
    norm(gh?.L6?.f)!=="-'BATUBARA'!D30/1000")return;
  const approved=book.Sheets['DMO Approved Inputs'], evidence=book.Sheets.DMO_SAP_SOURCE;
  const f=(s:XLSX.WorkSheet|undefined,k:string)=>norm(s?.[k]?.f);
  const value=(s:XLSX.WorkSheet|undefined,k:string)=>{
    const v=s?.[k]?.v;
    if((typeof v!=='number'&&typeof v!=='string')||!/^\d{1,16}(?:\.\d{1,12})?$/.test(String(v)))
      throw new Error('Missing numeric native coal evidence: '+k);
    return d(v);
  };
  if(!approved||!evidence||!material||coal.length!==2||
    f(material,'D29')!=="'DMOAPPROVEDINPUTS'!C2/'DMOAPPROVEDINPUTS'!B2"||
    f(material,'D30')!=='ROUND(D29*C22,2)'||f(material,'C22')!=="'DMOAPPROVEDINPUTS'!B3"||
    f(material,'C14')!=="'DMOAPPROVEDINPUTS'!B2-C22"||
    f(material,'D14')!=="'DMOAPPROVEDINPUTS'!C2-D30"||f(gh,'D19')!=='L3+L6')
    throw new Error('Native coal basis lacks the verified source formulas.');
  for(const [row,mat] of [[2,'112-100-0009'],[3,'112-100-0010']] as const){
    const a=(k:string)=>String(approved[k+row]?.v??'');
    const e=(k:string)=>String(evidence[k+row]?.v??'');
    if(a('A')!==mat||e('D')!==mat||e('A')!=='7000'||e('B')!=='2026'||e('C')!=='11'||
      e('F')!=='TON'||e('H')!=='IDR'||!e('I').startsWith('KOB1 ')||
      !value(approved,'B'+row).eq(value(evidence,'E'+row))||
      !value(approved,'C'+row).eq(value(evidence,'G'+row))||a('F')!==e('I'))
      throw new Error('Native coal basis does not reconcile to the same-job KOB1 evidence.');
  }
  const q0=value(approved,'B2'),q1=value(approved,'B3'),amt=value(approved,'C2');
  if(q0.lte(q1)||q1.lte(0))throw new Error('Invalid GI quantity for native coal basis.');
  const removed=money(amt.mul(q1).div(q0));
  const offset=gh?.L6?.v;
  if(!removed.eq(value(material,'D30'))||!near(value(material,'C14'),q0.sub(q1),'0.000001')||
    !near(value(material,'D14'),amt.sub(removed))||typeof offset!=='number'||
    !money(d(offset).mul(1000)).eq(removed.neg()))
    throw new Error('Native coal deduction does not match quantity, nominal or HPP basis.');
  return {amount:removed.neg(),logicalSourceCode:'COAL',sourceRowIds:[...new Set(coal.flatMap(x=>x.sourceRowIds))],
    sourceReference:{basisCell:'GHoPO!L6',proofCell:'Batu bara!D30',inputSource:'DMO_SAP_SOURCE',
      reason:'KOB1 low-cal GI reclassification already reflected in HPP workbook'}};
}
