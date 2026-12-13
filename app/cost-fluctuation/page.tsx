import Link from 'next/link';
import { cookies } from 'next/headers';
import CostModuleFrame from '@/app/components/CostModuleFrame';
import { WorkspaceNavigation } from '@/components/cost-structure/workspace/navigation';
import { ReviewReadinessPanel } from '@/components/cost-fluctuation/governance/review-readiness-panel';
import { verifyCostStructureReadSession } from '@/lib/cost-structure/auth';
import { governancePermissions } from '@/lib/cost-fluctuation/governance/presentation';
import { getSessionCookieName } from '@/lib/session';
import { resolveFluctuationDashboardView } from '@/lib/cost-fluctuation/ui/dashboard-view';
import { loadAnalysisWorkspace } from '@/lib/cost-fluctuation/ui/management-data';
import { workspaceHref, type WorkspaceQuery } from '@/lib/cost-fluctuation/ui/workspace';
import FluctuationWorkflow from './workflow';
import MaterialityRulesPanel from './materiality-rules/panel';

export const dynamic='force-dynamic';

export default async function CostFluctuationPage({ searchParams }: { searchParams:Promise<WorkspaceQuery> }) {
  const cookieStore=await cookies();
  const user=await verifyCostStructureReadSession(cookieStore.get(getSessionCookieName())?.value);
  const query=await searchParams;
  const {finalized:periodOptions,options,context,unavailable}=await loadAnalysisWorkspace(query);
  const {canEditMateriality,showMateriality}=resolveFluctuationDashboardView(user?.role,query.tab);
  const canReview=governancePermissions(user?.role??'').canReview;
  const showReview=!showMateriality&&canReview&&!unavailable&&query.tab==='review'&&context.periodId!==undefined;
  const link=(extra?:Record<string,string>)=>workspaceHref('/cost-fluctuation',context,extra);

  return <CostModuleFrame title="Analisis Fluktuasi" contentClassName="p-4 sm:p-6 lg:p-8">
    <div className="mx-auto max-w-7xl space-y-5">
      <WorkspaceNavigation view="analysis" context={context} periods={showMateriality?undefined:options} moduleTitle/>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div><h2 className="text-lg font-semibold">{showMateriality?'Parameter Materialitas':showReview?'Review Analitis':'Telusuri perubahan biaya'}</h2><p className="text-sm text-muted-foreground">{showMateriality?'Atur ambang perubahan yang perlu penjelasan, tanpa mengubah nilai TB.':showReview?'Selesaikan review analitis tanpa mengubah status TB.':'Mulai dari kelompok biaya, lalu buka jenis biaya dan akun pembentuknya.'}</p></div>
        <div className="flex flex-wrap gap-2">
          {(showMateriality||showReview)&&<Link prefetch={false} href={link()} className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">Kembali ke analisis</Link>}
          {!showMateriality&&canEditMateriality&&<Link prefetch={false} href={link({tab:'materialitas'})} className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">Parameter Materialitas</Link>}
          {!showReview&&!showMateriality&&canReview&&!unavailable&&context.periodId&&<Link prefetch={false} href={link({tab:'review'})} className="rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent">Review periode</Link>}
        </div>
      </div>
      {showMateriality?<MaterialityRulesPanel/>:showReview?<ReviewReadinessPanel key={context.periodId} periods={periodOptions} role={user?.role??''} initialPeriodId={String(context.periodId)} fixedContext/>:unavailable?<p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Periode yang dipilih belum memiliki TB final yang siap dianalisis. <Link href={workspaceHref('/cost-structure/upload',context,{view:'period'})} className="font-semibold text-primary hover:underline">Periksa periode</Link>.</p>:context.periodId?
        <FluctuationWorkflow key={context.periodId+'-'+context.comparison+'-'+context.basis+'-'+String(query.group)+'-'+String(query.followUp)} periodOptions={periodOptions} role={user?.role??''} currentUserId={user?.uid} context={{company:context.company,periodId:context.periodId,comparison:context.comparison,basis:context.basis}} initialGroup={typeof query.group==='string'?query.group:''} followUp={query.followUp==='1'}/>
        :<p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Belum ada TB final untuk dianalisis. Buka Kelola TB untuk menyiapkan data.</p>}
    </div>
  </CostModuleFrame>;
}
