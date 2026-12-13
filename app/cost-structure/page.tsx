import Link from 'next/link';
import { Suspense } from 'react';
import CostModuleFrame from '@/app/components/CostModuleFrame';
import { WorkspaceNavigation } from '@/components/cost-structure/workspace/navigation';
import { CostComparison, CostTrend } from '@/components/cost-structure/workspace/management-summary';
import { loadAnalysisWorkspace } from '@/lib/cost-fluctuation/ui/management-data';
import { workspaceHref, type WorkspaceQuery } from '@/lib/cost-fluctuation/ui/workspace';

export default async function CostStructureDashboardPage({ searchParams }: { searchParams:Promise<WorkspaceQuery> }) {
  const {finalized,options,context,unavailable}=await loadAnalysisWorkspace(await searchParams);
  return <CostModuleFrame title="Cost Structure & Fluktuasi" contentClassName="p-4 sm:p-6 lg:p-8">
    <div className="mx-auto max-w-7xl space-y-5">
      <WorkspaceNavigation view="summary" context={context} periods={options} moduleTitle/>
      {unavailable?<p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Periode yang dipilih belum memiliki TB final yang siap dianalisis. <Link href={workspaceHref('/cost-structure/upload',context,{view:'period'})} className="font-semibold text-primary hover:underline">Periksa periode</Link>.</p>:context.period?<div className="flex flex-col gap-4">
        <Suspense key={context.period.id+'-'+context.comparison+'-'+context.basis} fallback={<p aria-live="polite" className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Memuat perbandingan biaya…</p>}><CostComparison period={context.period} periods={finalized} comparison={context.comparison} basis={context.basis}/></Suspense>
        <Suspense key={context.period.id+context.basis} fallback={<p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Memuat tren bulanan…</p>}><CostTrend period={context.period} comparison={context.comparison} basis={context.basis}/></Suspense>
      </div>:<div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">Belum ada TB final yang bisa dianalisis. Buka Kelola TB untuk menyiapkan periode pertama.</div>}
    </div>
  </CostModuleFrame>;
}
