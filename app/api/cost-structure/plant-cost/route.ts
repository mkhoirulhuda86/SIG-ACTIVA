import { NextRequest, NextResponse } from 'next/server';
import { requireCostStructureRead } from '@/lib/cost-structure/auth';
import { readFilters } from '@/lib/cost-structure/plant-cost/report';
import { readPlantReport, readGhopoSnapshots } from '@/lib/cost-structure/plant-cost/storage';
import { createPlantExport } from '@/lib/cost-structure/plant-cost/export';
import { ghopoWorkbook } from '@/lib/cost-structure/plant-cost/snapshot';
import { demoPeriods, demoSnapshots, plantDemoReport, isPlantDemo } from '@/lib/cost-structure/plant-cost/demo';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = {'cache-control':'private, no-store'};

export async function GET(request: NextRequest) {
  const auth = await requireCostStructureRead(request);
  if ('error' in auth) return auth.error;
  const params = request.nextUrl.searchParams;
  try {
    if (params.get('catalog') === '1') {
      if (isPlantDemo()) return NextResponse.json({periods: [...demoPeriods].reverse()}, {headers});
      const records = await prisma.costPlantClosing.findMany({ select: { period:true }, orderBy: { period:'desc' } });
      return NextResponse.json({periods:records.map(x => x.period)}, {headers});
    }
    let filters;
    try { filters = readFilters(params); }
    catch (e) { return NextResponse.json({error:(e as Error).message}, {status:400,headers}); }
    if (params.get('format') === 'ghopo') {
      const sources = isPlantDemo() ? demoSnapshots(filters.from,filters.to) : await readGhopoSnapshots(filters);
      const available = sources.flatMap(({period,snapshot})=>snapshot ? [{period,snapshot}] : []);
      if (!available.length || available.length !== sources.length) return NextResponse.json(
        {error:'Sheet GHOPO asli belum tersedia untuk seluruh closing dalam rentang ini.'},{status:404,headers});
      const bytes = await ghopoWorkbook(available);
      if (bytes.byteLength > 4_000_000) return NextResponse.json({error:'File GHOPO terlalu besar. Pilih rentang bulan yang lebih pendek.'},{status:413,headers});
      return new NextResponse(new Uint8Array(bytes), {headers:{
        ...headers,
        'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition':'attachment; filename="GHOPO_'+filters.from+'_'+filters.to+'.xlsx"',
      }});
    }
    const report = isPlantDemo() ? plantDemoReport(filters) : await readPlantReport(filters);
    if (params.get('format') !== 'xlsx') return NextResponse.json(report, {headers});
    const bytes = await createPlantExport(report, filters);
    return new NextResponse(new Uint8Array(bytes), {headers:{
      ...headers,
      'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition':`attachment; filename="Biaya_Per_Plant_7000_${filters.from}_${filters.to}.xlsx"`,
    }});
  } catch (e) {
    console.error('plant-cost:read', e instanceof Error ? e.name : 'Unknown error');
    return NextResponse.json({error:'Data Biaya per Plant belum bisa dimuat. Coba lagi atau hubungi admin SIG Activa.'},{status:503,headers});
  }
}