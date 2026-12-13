import type { NextRequest } from 'next/server';
import { requireCostStructureRead } from '@/lib/cost-structure/auth';
import { archiveTbEnabled, signTbWorkbookDownload, tbArchivePath } from '@/lib/cost-structure/agent/tb-archive';
import { matchesProductionTbScope } from '@/lib/cost-structure/agent/tb-production-release';
import { signUploadedTbWorkbook } from '@/lib/cost-structure/storage/supabase-storage';
import { prisma } from '@/lib/prisma';

export async function GET(request: NextRequest, {params}: {params: Promise<{id:string}>}) {
  const auth=await requireCostStructureRead(request);
  if('error' in auth)return auth.error;
  const raw=(await params).id;
  if(!/^\d{1,9}$/.test(raw)||Number(raw)<1)return Response.json({error:'Arsip tidak ditemukan.'},{status:404});
  const item=await prisma.costUpload.findUnique({where:{id:Number(raw)},select:{
    storageKey:true,storageProvider:true,fileHashSha256:true,version:true,period:{select:{fiscalYear:true,fiscalPeriod:true,company:{select:{companyCode:true}}}},
  }});
  if(!item||!['SUPABASE_STORAGE','TB_SAP_ARCHIVE'].includes(item.storageProvider))return Response.json({error:'Arsip tidak ditemukan.'},{status:404});
  const {fiscalYear,fiscalPeriod,company:{companyCode}}=item.period;
  const scope=`${companyCode}/${fiscalYear}/${String(fiscalPeriod).padStart(2,'0')}`;
  try {
    let url:string;
    if(item.storageProvider==='TB_SAP_ARCHIVE'){
      const jobId=item.storageKey.split('/')[3];
      if(!archiveTbEnabled()||(companyCode!=='7000'&&companyCode!=='2000')||!matchesProductionTbScope({companyCode,fiscalYear,fiscalPeriod})||!jobId||item.storageKey!==tbArchivePath({companyCode,fiscalYear,fiscalPeriod},jobId,item.fileHashSha256))
        return Response.json({error:'Arsip SAP tidak tersedia.'},{status:404});
      url=await signTbWorkbookDownload(item.storageKey,`TB-${companyCode}-${fiscalYear}-${String(fiscalPeriod).padStart(2,'0')}-v${item.version}.xlsx`);
    }else url=await signUploadedTbWorkbook(item.storageKey,scope,item.version);
    return new Response(null,{status:303,headers:{Location:url,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  } catch {
    return Response.json({error:'Arsip tidak dapat diunduh saat ini.'},{status:502,headers:{'Cache-Control':'no-store'}});
  }
}
