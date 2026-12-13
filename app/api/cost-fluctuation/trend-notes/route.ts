import type { NextRequest } from 'next/server';
import { requireCostStructureRead } from '@/lib/cost-structure/auth';
import { prisma } from '@/lib/prisma';
import { lineageKey } from '@/lib/cost-fluctuation/commentary/context';
import { trendHoverNotes } from '@/lib/cost-fluctuation/commentary/trend-suggestion';
import { getMateriality } from '@/lib/cost-fluctuation/materiality/service';
import { resolveWorkspaceBasis } from '@/lib/cost-fluctuation/ui/workspace';

const headers={'Cache-Control':'private, no-store'};
export async function GET(request:NextRequest) {
  const auth=await requireCostStructureRead(request);
  if('error' in auth)return auth.error;
  const params=request.nextUrl.searchParams;
  const raw=params.get('periodId')??'', key=params.get('key')??'', basis=params.get('basis'), company=params.get('company');
  if(!/^\d{1,10}$/.test(raw)||Number(raw)<1||Number(raw)>2147483647||! /^[a-f0-9]{64}$/.test(key)
    ||(company!=='2000'&&company!=='7000')||basis!==resolveWorkspaceBasis(company,basis))return Response.json({error:'Konteks tren tidak valid.'},{status:400,headers});
  const periodId=Number(raw);
  try {
    const context=await prisma.costPeriod.findFirst({where:{id:periodId,status:'FINALIZED',company:{companyCode:company}},select:{id:true}});
    if(!context)return Response.json({error:'Periode tren tidak tersedia.'},{status:404,headers});
    const analysis=await getMateriality(periodId,'MOM');
    if(analysis.kind!=='OK'||analysis.status!=='AVAILABLE'||!analysis.hierarchy[0]
      ||key!==lineageKey('MOM',analysis.current.periods,analysis.comparison.periods))
      return Response.json({error:'Versi TB berubah atau pembanding belum tersedia.'},{status:409,headers});
    if(basis==='DERIV'&&[analysis.current.periods,analysis.comparison.periods].some(month=>!month.some(line=>line.basisCode==='DERIV')))
      return Response.json({error:'Pembanding Derivatif belum tersedia.'},{status:409,headers});
    const saved=await prisma.costCommentary.findMany({where:{periodId,comparisonType:'MOM',analysisLevel:'NATURE',analysisLineageKey:key},select:{analysisKey:true,reason:true}});
    return Response.json({notes:trendHoverNotes(analysis.hierarchy[0],basis,new Map(saved.map(item=>[item.analysisKey,item.reason])))},{headers});
  } catch {
    return Response.json({error:'Penjelasan tren belum bisa dimuat.'},{status:503,headers});
  }
}
