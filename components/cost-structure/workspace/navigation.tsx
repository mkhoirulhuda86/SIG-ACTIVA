import Link from 'next/link';
import { BarChart3, GitCompareArrows, Database } from 'lucide-react';
import { workspaceHref, type WorkspacePeriod, type WorkspaceBasis } from '@/lib/cost-fluctuation/ui/workspace';
import type { ComparisonType } from '@/lib/cost-fluctuation/analysis/types';
import { WorkspaceFilters } from './workspace-filters';

export type WorkspaceContext = { company?: string; periodId?: number; comparison?: ComparisonType; basis?:WorkspaceBasis };
type View = 'summary' | 'analysis' | 'data';
const tabs = [
  { id:'summary', label:'Ringkasan', path:'/cost-structure', Icon:BarChart3 },
  { id:'analysis', label:'Analisis Fluktuasi', path:'/cost-fluctuation', Icon:GitCompareArrows },
  { id:'data', label:'Kelola TB', path:'/cost-structure/upload', Icon:Database },
] as const;

export function WorkspaceNavigation({ view, context = {}, periods, moduleTitle }: { view: View; context?: WorkspaceContext; periods?: WorkspacePeriod[]; moduleTitle?: boolean }) {
  return <div data-cost-motion className="space-y-4">
    {moduleTitle && <header><p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Cost Accounting</p><h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Cost Structure &amp; Fluktuasi</h1><p className="mt-1 text-sm text-muted-foreground">Tren biaya, penyebab perubahan, dan data TB dalam satu ruang kerja.</p></header>}
    <nav aria-label="Cost Structure dan Fluktuasi" className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border">
      {tabs.map(({id,label,path,Icon}) => <Link key={id} prefetch={false} href={workspaceHref(path,context)} aria-current={view===id?'page':undefined} className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-1 text-sm transition-colors ${view===id?'border-primary font-semibold text-primary':'border-transparent font-medium text-muted-foreground hover:text-foreground'}`}><Icon aria-hidden="true" className="h-4 w-4"/>{label}</Link>)}
    </nav>
    {periods && periods.length>0 && <WorkspaceFilters periods={periods} context={context} path={tabs.find(tab=>tab.id===view)!.path} showBasis={view!=='data'}/>}
  </div>;
}
