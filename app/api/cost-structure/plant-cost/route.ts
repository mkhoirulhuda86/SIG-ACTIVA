import { NextRequest, NextResponse } from 'next/server';
import { requireCostStructureRead, isCostStructureAuthorized } from '@/lib/cost-structure/auth';
import { periodValid, readFilters } from '@/lib/cost-structure/plant-cost/report';
import { readPlantReport, readOriginalGhopo } from '@/lib/cost-structure/plant-cost/storage';
import { previewGhopoFile, originalGhopoResponse } from '@/lib/cost-structure/plant-cost/original';
import { demoPeriods, plantDemoReport, isPlantDemo } from '@/lib/cost-structure/plant-cost/demo';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'cache-control':'private, no-store'};
const json = (data:object,status=200) => NextResponse.json(data,{status,headers});

export async function GET(request: NextRequest) {
  const auth = await requireCostStructureRead(request);
  if ('error' in auth) return auth.error;
  const params = request.nextUrl.searchParams;
  try {
    if (params.get('catalog') === '1') {
      if (isPlantDemo()) return json({periods:[...demoPeriods].sort().reverse()});
      const records = await prisma.costPlantClosing.findMany({select:{period:true},orderBy:{period:'desc'}});
      return json({periods:records.map(x=>x.period)});
    }
    if (params.get('format') === 'ghopo') {
      const period=params.get('period')??'';
      if (!periodValid(period)) return json({error:'Pilih satu bulan untuk mengunduh file GHOPO asli.'},400);
      if (!isPlantDemo() && !isCostStructureAuthorized(auth.user.role,'REVIEW')) return json({error:'Akses file sumber GHOPO dibatasi untuk supervisor Accounting dan admin.'},403);
      const file = isPlantDemo() ? await previewGhopoFile(period) : await readOriginalGhopo(period);
      if (!file) return json({error:'File asli hasil otomasi belum tersimpan untuk bulan ini. Dashboard tidak membuat file pengganti.'},404);
      return originalGhopoResponse(file);
    }
    if (params.has('format')) return json({error:'Unduhan yang tersedia hanya file asli GHOPO.'},400);
    let filters;
    try {filters=readFilters(params);}
    catch(e){return json({error:(e as Error).message},400);}
    return json(isPlantDemo()?plantDemoReport(filters):await readPlantReport(filters));
  } catch(e) {
    console.error('plant-cost:read',e instanceof Error?e.name:'Unknown error');
    return json({error:'Data Biaya per Plant belum bisa dimuat. Coba lagi atau hubungi admin SIG Activa.'},503);
  }
}