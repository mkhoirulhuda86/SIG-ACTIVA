import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import {compactTbEnabled,tbEnabled,validTbId} from '@/lib/cost-structure/agent/tb-queue';
import {costStructureStorage} from '@/lib/cost-structure/storage/supabase-storage';
import {fail,reply} from '@/lib/hpp/agent-server';
import {archiveTbEnabled,signTbWorkbookDownload,tbArchivePath} from '@/lib/cost-structure/agent/tb-archive';
import {parseTbJobScope} from '@/lib/cost-structure/agent/tb-preview';
import {prisma} from '@/lib/prisma';

export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}){
  if(!tbEnabled())return reply({error:'TB Sync belum aktif di staging'},404);
  const auth=await requireCostStructurePrepare(request); if('error' in auth)return auth.error;
  const {id}=await context.params;if(!validTbId(id))return reply({error:'Permintaan tidak ditemukan'},404);
  try {
    const row=await prisma.costTbAgentJob.findUnique({where:{id},select:{objectKey:true,companyCode:true,fiscalYear:true,fiscalPeriod:true,status:true,summary:true,requestedById:true}});
    if(compactTbEnabled()){
      if(!archiveTbEnabled()||row?.status!=='REVIEW'||row.requestedById!==auth.user.uid)return reply({error:'Workbook belum siap diperiksa'},404);
      const summary=row.summary as {kind?:string;workbook?:{sha256:string;size:number;sourceWithSeparateAdjustments:boolean;revised?:boolean}}|null;
      const scope=parseTbJobScope({companyCode:row.companyCode,fiscalYear:row.fiscalYear,fiscalPeriod:row.fiscalPeriod});
      if(!scope||summary?.kind!=='compact'||!summary.workbook)return reply({error:'Workbook belum siap diperiksa'},404);
      const filename=`TB-${row.companyCode}-${row.fiscalYear}-${String(row.fiscalPeriod).padStart(2,'0')}${summary.workbook.sourceWithSeparateAdjustments?'-sebelum-penyesuaian':summary.workbook.revised?'-revisi-'+id.slice(0,8):''}.xlsx`;
      const signed=await signTbWorkbookDownload(tbArchivePath(scope,id,summary.workbook.sha256),filename);
      return new Response(null,{status:303,headers:{Location:signed,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
    }
    if(row?.status!=='REVIEW' ||!row.objectKey?.startsWith(`tb-agent-candidates/${row.companyCode}/${row.fiscalYear}/${row.fiscalPeriod}/${id}-`))
      return reply({error:'Workbook belum siap diperiksa'},404);
    const bytes=await costStructureStorage.download(row.objectKey);
    return new Response(Buffer.from(bytes),{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition':`attachment; filename="TB-${row.companyCode}-${row.fiscalYear}-${String(row.fiscalPeriod).padStart(2,'0')}.xlsx"`,
      'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }catch(e){return fail(e);}
}
