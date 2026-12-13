import type { NextRequest } from 'next/server';
import { requireCostStructurePrepare } from '@/lib/cost-structure/auth';
import {tbEnabled,validTbId} from '@/lib/cost-structure/agent/tb-queue';
import {fail,reply} from '@/lib/hpp/agent-server';
import {archiveTbEnabled,signTbWorkbookDownload,tbArchivePath} from '@/lib/cost-structure/agent/tb-archive';
import {TB7000_SIMULATED_DMO} from '@/lib/cost-structure/agent/tb7000-simulation';
import {usesTbStagingDatabase} from '@/lib/cost-structure/agent/tb-staging-database';
import {parseTbJobScope} from '@/lib/cost-structure/agent/tb-protocol';
import {prisma} from '@/lib/prisma';

export async function GET(request:NextRequest,context:{params:Promise<{id:string}>}){
  if(!tbEnabled())return reply({error:'Sinkronisasi TB belum aktif'},404);
  const auth=await requireCostStructurePrepare(request); if('error' in auth)return auth.error;
  const {id}=await context.params;if(!validTbId(id))return reply({error:'Permintaan tidak ditemukan'},404);
  try {
    const row=await prisma.costTbAgentJob.findUnique({where:{id},select:{companyCode:true,fiscalYear:true,fiscalPeriod:true,status:true,summary:true,requestedById:true}});
    if(!archiveTbEnabled()||row?.status!=='REVIEW'||row.requestedById!==auth.user.uid)return reply({error:'Workbook belum siap diperiksa'},404);
    const summary=row.summary as {kind?:string;sourceMode?:string;simulationMode?:string;workbook?:{sha256:string;size:number;sourceWithSeparateAdjustments:boolean;revised?:boolean}}|null;
    const scope=parseTbJobScope({companyCode:row.companyCode,fiscalYear:row.fiscalYear,fiscalPeriod:row.fiscalPeriod});
    if(!scope||summary?.kind!=='compact'||!summary.workbook)return reply({error:'Workbook belum siap diperiksa'},404);
    const simulated=summary.simulationMode===TB7000_SIMULATED_DMO||summary.sourceMode===TB7000_SIMULATED_DMO;
    if(simulated&&!usesTbStagingDatabase(process.env))return reply({error:'Workbook simulasi tidak tersedia di Production.'},404);
    const filename=`${simulated?'SIMULASI-BUKAN-TB-RESMI-':''}TB-${row.companyCode}-${row.fiscalYear}-${String(row.fiscalPeriod).padStart(2,'0')}${summary.workbook.sourceWithSeparateAdjustments?'-sebelum-penyesuaian':summary.workbook.revised?'-revisi-'+id.slice(0,8):''}.xlsx`;
    const signed=await signTbWorkbookDownload(tbArchivePath(scope,id,summary.workbook.sha256),filename);
    return new Response(null,{status:303,headers:{Location:signed,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  }catch(e){return fail(e);}
}
