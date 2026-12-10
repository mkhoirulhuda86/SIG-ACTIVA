import { NextRequest, NextResponse } from 'next/server';
import { requireCostStructureReview } from '@/lib/cost-structure/auth';
import { periodValid } from '@/lib/cost-structure/plant-cost/report';
import { ghopoFilename, ghopoHash, maxGhopoBytes } from '@/lib/cost-structure/plant-cost/original';
import { parseClosing } from '@/lib/cost-structure/plant-cost/workbook';
import { isPlantDemo } from '@/lib/cost-structure/plant-cost/demo';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
const maxBytes = maxGhopoBytes;
const json = (data: object, status = 200) => NextResponse.json(data,{status,headers:{'cache-control':'private, no-store'}});

export async function POST(request: NextRequest) {
  const auth = await requireCostStructureReview(request);
  if ('error' in auth) return auth.error;
  if (isPlantDemo()) return json({error:'Preview memakai data simulasi dan tidak menerima unggahan.'},403);
  // Refuse cross-site form posts even if a browser sends an existing session.
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      (request.headers.get('origin') && request.headers.get('origin') !== request.nextUrl.origin)) return json({error:'Sumber permintaan tidak sah.'},403);
  try {
    if (Number(request.headers.get('content-length')) > maxBytes + 20_000) return json({error:'Ukuran file maksimal 3,5 MB.'},413);
    const form = await request.formData();
    const period = form.get('period'), file = form.get('file'), hash = form.get('confirmHash');
    if (typeof period !== 'string' || !periodValid(period) || !(file instanceof File) || !/\.xlsx$/i.test(file.name) || file.size < 4 || file.size > maxBytes) {
      return json({error:'Pilih periode dan file Excel .xlsx dengan ukuran maksimal 3,5 MB.'},400);
    }
    const bytes = await file.arrayBuffer();
    const originalWorkbook = new Uint8Array(bytes);
    const digest = ghopoHash(originalWorkbook);
    const source = ghopoFilename(file.name);
    const existing = await prisma.costPlantClosing.findUnique({where:{period},select:{sha256:true}});
    if (existing && existing.sha256 !== digest) return json({error:'Periode sudah diterbitkan. Data lama tidak ditimpa.'},409);
    if (existing && await prisma.costPlantClosing.count({where:{period,originalWorkbook:{not:null}}})) return json({status:'existing',period});
    let result: Awaited<ReturnType<typeof parseClosing>>;
    try { result = await parseClosing(bytes, period, true); }
    catch (e) { return json({error:(e as Error).message},422); }
    if (hash == null) return json({status:'preview',hash:digest,period,source,sheet:result.sheet,
      totalCents:result.totalCents, plantCount:result.plantCount, accountCount:result.accountCount, blankCells:result.blankCells});
    if (hash !== digest || form.get('final') !== 'yes') return json({error:'File berubah atau closing belum dikonfirmasi.'},409);
    if (existing) {
      const linked=await prisma.costPlantClosing.updateMany({
        where:{period,sha256:digest,originalWorkbook:null},
        data:{originalWorkbook},
      });
      return json({status:linked.count?'linked':'existing',period});
    }
    await prisma.costPlantClosing.create({data:{period,source,sheet:result.sheet,sha256:digest,publishedBy:auth.user.uid,originalWorkbook,
      lines:{createMany:{data:result.rows.map(({cents,costType,group,...row}) => ({...row,costType,costGroup:group,amountIdr:(cents / 100).toFixed(2)}))}},
    }});
    return json({status:'published',period},201);
  } catch (e) {
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'P2002') return json({error:'Periode baru saja diterbitkan. Data lama tidak ditimpa.'},409);
    console.error('plant-cost:publish',e instanceof Error ? e.name : 'Unknown error');
    return json({error:'Tidak bisa memproses data closing. Coba lagi atau hubungi admin.'},503);
  }
}