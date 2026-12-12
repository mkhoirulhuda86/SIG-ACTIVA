import Link from 'next/link';
import { cookies } from 'next/headers';
import { ArrowDownToLine, CloudDownload, FileUp } from 'lucide-react';
import CostModuleFrame from '@/app/components/CostModuleFrame';
import CostStructureDashboard from '../cost-structure-dashboard';
import { WorkspaceNavigation } from '@/components/cost-structure/workspace/navigation';
import { periodLabel, formatIdr } from '@/components/cost-fluctuation/analysis/formatting';
import { getActiveCostCompanies } from '@/lib/cost-structure/master-data';
import { matchesProductionTbScope, productionTbArchiveConfig } from '@/lib/cost-structure/agent/tb-production-release';
import { isCostStructureAuthorized, verifyCostStructureReadSession } from '@/lib/cost-structure/auth';
import { getSessionCookieName } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { readWorkspaceContext, workspaceHref, type WorkspaceQuery } from '@/lib/cost-fluctuation/ui/workspace';
import UploadWorkspace from './upload-workspace';
import TbSyncPanel from './tb-sync-panel';

const statuses: Record<string,string>={
  FINALIZED:'Final',COST_STRUCTURE_RECONCILED:'Sudah direkonsiliasi',CALCULATED:'Siap direkonsiliasi',
  REOPENED:'Dibuka kembali',NOT_STARTED:'Belum dimulai',UPLOADED:'Terunggah',VALIDATED:'Tervalidasi',
  SOURCE_RECONCILED:'Sumber sesuai',MAPPING_REQUIRED:'Menunggu pemetaan',MAPPING_COMPLETED:'Pemetaan selesai',
  ARCHIVED:'Diarsipkan',SUPERSEDED:'Digantikan',
};
const statusLabel=(status:string)=>statuses[status]??status.replaceAll('_',' ').toLowerCase();
const button='inline-flex min-h-10 items-center justify-center gap-2 rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent';

export default async function CostStructureUploadPage({ searchParams }: { searchParams:Promise<WorkspaceQuery> }) {
  const jar=await cookies(),user=await verifyCostStructureReadSession(jar.get(getSessionCookieName())?.value);
  const canPrepare=!!user&&isCostStructureAuthorized(user.role,'PREPARE');
  const canReview=!!user&&isCostStructureAuthorized(user.role,'REVIEW');
  const canAdmin=!!user&&isCostStructureAuthorized(user.role,'ADMIN');
  const archiveConfig=productionTbArchiveConfig(process.env);
  const agentEnabled=canPrepare&&!!archiveConfig;
  const agentDisabledReason=!canPrepare?'Akun ini tidak memiliki akses untuk meminta penarikan TB.':process.env.VERCEL_ENV==='preview'
    ?'Preview tidak mengirim job ke SAP Production. Penarikan nyata tersedia di menu Kelola TB pada Production.'
    :'Penarikan belum aktif di lingkungan ini.';
  const query=await searchParams;
  const periods=await prisma.costPeriod.findMany({
    select:{id:true,fiscalYear:true,fiscalPeriod:true,status:true,activeCalculationRunId:true,company:{select:{companyCode:true,companyName:true}},
      uploads:{where:{isActiveVersion:true},take:1,orderBy:{version:'desc'},select:{id:true,version:true,storageProvider:true}}},
    orderBy:[{fiscalYear:'desc'},{fiscalPeriod:'desc'},{companyId:'asc'}],
  });
  const options=periods.map(({id,fiscalYear,fiscalPeriod,company})=>({id,fiscalYear,fiscalPeriod,companyCode:company.companyCode}));
  const context=readWorkspaceContext(query,options);
  const chosen=periods.find(p=>p.id===context.periodId);
  const visiblePeriods=periods.filter(p=>!context.company||p.company.companyCode===context.company);
  const view=query.view==='period'&&chosen?'period':query.view==='upload'&&canPrepare?'upload':query.view==='archive'&&canAdmin?'archive':'list';
  const href=(extra?:Record<string,string>,id=context.periodId)=>workspaceHref('/cost-structure/upload',{...context,periodId:id},extra);
  const companies=view==='upload'||view==='archive'?await getActiveCostCompanies():[];
  const details=view==='period'&&chosen?await prisma.costPeriod.findUnique({
    where:{id:chosen.id},
    select:{uploads:{orderBy:{version:'desc'},select:{id:true,version:true,originalFileName:true,uploadedAt:true,isActiveVersion:true,status:true,storageProvider:true}},adjustments:{orderBy:{id:'desc'},select:{id:true,amount:true,status:true,reason:true,costGroup:{select:{name:true}},nature:{select:{name:true}}}}},
  }):null;
  const source=(value?:string)=>value==='TB_SAP_ARCHIVE'?'SAP · Desktop Agent':value==='SUPABASE_STORAGE'?'Unggah TB final':value?'Arsip lama':'Belum tersedia';
  const sapArchiveAvailable=!!(archiveConfig&&chosen&&matchesProductionTbScope({companyCode:chosen.company.companyCode,fiscalYear:chosen.fiscalYear,fiscalPeriod:chosen.fiscalPeriod}));

  return <CostModuleFrame title="Kelola TB" contentClassName="p-4 sm:p-6 lg:p-8">
    <div className="mx-auto max-w-7xl space-y-5">
      <WorkspaceNavigation view="data" context={context} periods={view==='list'?options:undefined} moduleTitle/>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-semibold">{view==='period'&&chosen?`TB ${chosen.company.companyCode} · ${periodLabel(chosen.fiscalYear,chosen.fiscalPeriod)}`:view==='upload'?'Unggah TB final':view==='archive'?'Pengelolaan arsip':'Daftar TB per periode'}</h2><p className="text-sm text-muted-foreground">Pantau kesiapan data dan akses versi yang digunakan untuk analisis.</p></div>
        <div className="flex flex-wrap gap-2">
          {view!=='list'&&<Link href={href()} prefetch={false} className={button}>Kembali ke daftar TB</Link>}
          {view==='list'&&(agentEnabled?<TbSyncPanel compact initialCompany={context.company}/>:<button type="button" disabled aria-describedby="tb-sap-disabled" className={`${button} cursor-not-allowed opacity-60`}><CloudDownload className="h-4 w-4" aria-hidden="true"/>Tarik dari SAP</button>)}
          {view==='list'&&canPrepare&&<Link href={href({view:'upload'})} prefetch={false} className={button}><FileUp className="h-4 w-4" aria-hidden="true"/>Unggah TB final</Link>}
          {view==='list'&&canAdmin&&<Link href={href({view:'archive'})} prefetch={false} className={button}>Kelola arsip</Link>}
        </div>
      </div>
      {view==='list'&&!agentEnabled&&<p id="tb-sap-disabled" className="text-sm text-muted-foreground">{agentDisabledReason}</p>}
      {view==='upload'||view==='archive'?<UploadWorkspace companies={companies.map(c=>({companyCode:c.companyCode,name:c.companyName}))} mode={view} initialCompany={context.company} initialPeriod={chosen}/>:view==='period'&&chosen?
        <>
          <div className="flex flex-wrap gap-3 rounded-xl border bg-card p-4 text-sm"><span className="font-semibold">{statusLabel(chosen.status)}</span><span className="text-muted-foreground">{source(chosen.uploads[0]?.storageProvider)}</span>{chosen.uploads[0]&&<span>Versi aktif v{chosen.uploads[0].version}</span>}</div>
          <section className="rounded-xl border bg-card p-4">
            <h3 className="font-semibold">Versi dan arsip TB</h3>
            {!details?.uploads.length?<p className="mt-3 text-sm text-muted-foreground">Belum ada versi TB.</p>:<ul className="mt-3 divide-y">{details.uploads.map(upload=><li className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm" key={upload.id}>
              <span className="min-w-0 break-words"><strong>v{upload.version}{upload.isActiveVersion?' · Aktif':''}</strong> · {upload.originalFileName}<span className="block text-xs text-muted-foreground">{source(upload.storageProvider)} · {statusLabel(upload.status)} · {new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeZone:'Asia/Jakarta'}).format(upload.uploadedAt)}</span></span>
              <span className="flex flex-wrap gap-2">
                {upload.storageProvider!=='TB_SAP_ARCHIVE'&&<Link href={`/cost-structure/upload/${upload.id}`} prefetch={false} className={button}>Rincian unggahan</Link>}
                {(upload.storageProvider==='SUPABASE_STORAGE'||(upload.storageProvider==='TB_SAP_ARCHIVE'&&sapArchiveAvailable))&&<a href={`/api/cost-structure/uploads/${upload.id}/workbook`} className={button}><ArrowDownToLine className="h-4 w-4" aria-hidden="true"/>Unduh TB utuh</a>}
                {upload.storageProvider==='TB_SAP_ARCHIVE'&&!sapArchiveAvailable&&<span className="self-center text-xs text-muted-foreground">Unduh arsip SAP tidak tersedia di lingkungan ini.</span>}
              </span>
            </li>)}</ul>}
          </section>
          {!!details?.adjustments.length&&<details className="rounded-xl border bg-card p-4"><summary className="cursor-pointer font-semibold">Riwayat penyesuaian</summary><ul className="mt-3 divide-y">{details.adjustments.map(row=><li key={row.id} className="py-2 text-sm"><strong>{row.costGroup?.name??'Periode'}{row.nature?' / '+row.nature.name:''}</strong> · {formatIdr(row.amount.toFixed(2))} · {statusLabel(row.status)}<p className="text-muted-foreground">{row.reason}</p></li>)}</ul></details>}
          {chosen.activeCalculationRunId&&<CostStructureDashboard key={chosen.id} periods={[{id:chosen.id,fiscalYear:chosen.fiscalYear,fiscalPeriod:chosen.fiscalPeriod,company:chosen.company,status:chosen.status}]} embedded canReview={canReview} canAdmin={canAdmin}/>}
        </>:<section className="overflow-x-auto rounded-xl border bg-card">
          <ul className="divide-y sm:hidden">{visiblePeriods.map(p=><li key={p.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><strong>{periodLabel(p.fiscalYear,p.fiscalPeriod)}</strong><span className="rounded-full bg-muted px-2 py-1 text-xs">{statusLabel(p.status)}</span></div>
            <p className="mt-1 text-xs text-muted-foreground">{p.company.companyCode} · {p.company.companyName}</p>
            <p className="mt-2 text-sm">{source(p.uploads[0]?.storageProvider)}{p.uploads[0]&&` · v${p.uploads[0].version}`}</p>
            <Link href={href({view:'period'},p.id)} prefetch={false} className="mt-2 inline-flex min-h-9 items-center text-sm font-semibold text-primary">Buka periode</Link>
          </li>)}</ul>
          <table className="hidden min-w-[550px] w-full text-left text-sm sm:table"><thead className="border-b bg-muted/50 text-muted-foreground"><tr>{['Perusahaan / periode','Status','Sumber','Versi aktif','Aksi'].map(label=><th scope="col" key={label} className="px-4 py-3 font-medium">{label}</th>)}</tr></thead>
            <tbody>{visiblePeriods.map(p=><tr key={p.id} className={`border-b last:border-0 ${p.id===context.periodId?'bg-muted/30':'hover:bg-muted/20'}`}>
              <td className="px-4 py-3"><span className="font-semibold">{periodLabel(p.fiscalYear,p.fiscalPeriod)}</span><span className="block text-xs text-muted-foreground">{p.company.companyCode} · {p.company.companyName}</span></td>
              <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-medium ${p.status==='FINALIZED'?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground'}`}>{statusLabel(p.status)}</span></td>
              <td className="px-4 py-3">{source(p.uploads[0]?.storageProvider)}</td><td className="px-4 py-3">{p.uploads[0]? `v${p.uploads[0].version}`:'—'}</td><td className="px-4 py-3"><Link href={href({view:'period'},p.id)} prefetch={false} className="font-semibold text-primary hover:underline">Buka periode</Link></td>
            </tr>)}</tbody>
          </table>
          {!periods.length&&<div className="p-6 text-sm text-muted-foreground"><CloudDownload className="mb-2 h-5 w-5" aria-hidden="true"/>Belum ada periode TB. Gunakan salah satu sumber data di atas jika Anda memiliki akses.</div>}
        </section>}
    </div>
  </CostModuleFrame>;
}
