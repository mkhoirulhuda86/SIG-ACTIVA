import { NextRequest, NextResponse } from 'next/server';
import { requireCostStructureRead } from '@/lib/cost-structure/auth';
import { prisma } from '@/lib/prisma';
import { resolveComparisonMonths } from '@/lib/cost-fluctuation/analysis/periods';
import { comparisonType, positiveSafeInteger } from '@/lib/cost-fluctuation/validation';
import { parseAccountEvidenceKey } from '@/lib/cost-fluctuation/ui/workspace';

const limit=100;
export async function GET(request:NextRequest) {
  const auth=await requireCostStructureRead(request);
  if('error' in auth) return auth.error;
  const params=request.nextUrl.searchParams;
  const key=parseAccountEvidenceKey(params.get('key'));
  if(!key) return NextResponse.json({error:'Rincian sumber hanya tersedia untuk akun GL SAP yang didukung.'},{status:400});
  let periodId:number, comparison:ReturnType<typeof comparisonType>;
  try {
    periodId=positiveSafeInteger(params.get('periodId'),'periode');
    if(periodId>2147483647) throw new Error();
    comparison=comparisonType(params.get('comparison'));
  } catch { return NextResponse.json({error:'Periode atau pembanding tidak valid.'},{status:400}); }
  const current=await prisma.costPeriod.findFirst({
    where:{id:periodId,status:'FINALIZED',company:{companyCode:key.companyCode},activeCalculationRun:{status:'SUCCESS',isActive:true,upload:{isActiveVersion:true}}},
    select:{companyId:true,fiscalYear:true,fiscalPeriod:true},
  });
  if(!current)return NextResponse.json({error:'Versi final periode tidak ditemukan.'},{status:404});
  const range=resolveComparisonMonths({fiscalYear:current.fiscalYear,fiscalPeriod:current.fiscalPeriod},comparison);
  const periods=await prisma.costPeriod.findMany({
    where:{companyId:current.companyId,OR:[...range.current,...range.comparison],status:'FINALIZED',activeCalculationRun:{status:'SUCCESS',isActive:true,upload:{isActiveVersion:true}}},
    select:{id:true,fiscalYear:true,fiscalPeriod:true,activeCalculationRun:{select:{id:true,upload:{select:{id:true,version:true}}}}},
    orderBy:[{fiscalYear:'desc'},{fiscalPeriod:'desc'}],
  });
  if(periods.length!==range.current.length+range.comparison.length)return NextResponse.json({error:'TB final untuk perbandingan tidak lengkap.'},{status:409});
  const runs=periods.flatMap(p=>p.activeCalculationRun?[{periodId:p.id,calculationRunId:p.activeCalculationRun.id}]:[]);
  if(!runs.length) return NextResponse.json({rows:[],truncated:false});
  const rows=await prisma.costActualLine.findMany({
    where:{costGroupId:key.costGroupId,natureId:key.natureId,coaId:key.coaId,OR:runs,calculationRun:{isActive:true,status:'SUCCESS',upload:{isActiveVersion:true}},period:{status:'FINALIZED'}},
    take:limit+1,
    orderBy:[{period:{fiscalYear:'desc'}},{period:{fiscalPeriod:'desc'}},{id:'asc'}],
    select:{id:true,periodId:true,lineType:true,sourceAmount:true,adjustmentAmount:true,finalAmount:true,sourceRow:{select:{logicalSourceCode:true,originalSheetName:true,sourceRowNumber:true}}},
  });
  const info=new Map(periods.map(p=>[p.id,p]));
  return NextResponse.json({rows:rows.slice(0,limit).map(row=>{
    const p=info.get(row.periodId)!;
    return {id:row.id,fiscalYear:p.fiscalYear,fiscalPeriod:p.fiscalPeriod,version:p.activeCalculationRun!.upload.version,
      periodId:p.id,side:range.current.some(m=>m.fiscalYear===p.fiscalYear&&m.fiscalPeriod===p.fiscalPeriod)?'current':'comparison',
      source:row.sourceRow,lineType:row.lineType,sourceAmount:row.sourceAmount?.toFixed(2)??null,adjustment:row.adjustmentAmount.toFixed(2),final:row.finalAmount.toFixed(2)};
  }),truncated:rows.length>limit},{headers:{'Cache-Control':'private, no-store'}});
}
