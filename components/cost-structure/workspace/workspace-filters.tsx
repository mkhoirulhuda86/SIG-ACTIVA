'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { basisLabels, comparisons, resolveWorkspaceBasis, workspaceHref, type WorkspacePeriod } from '@/lib/cost-fluctuation/ui/workspace';
import type { WorkspaceContext } from './navigation';
import { periodLabel } from '@/components/cost-fluctuation/analysis/formatting';

const input = 'mt-1 min-h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground';
export function WorkspaceFilters({ periods, context, path,showBasis }: { periods:WorkspacePeriod[]; context:WorkspaceContext; path:string;showBasis:boolean }) {
  const router=useRouter();
  const [pending,start]=useTransition();
  const move=(next:WorkspaceContext)=>start(()=>router.push(workspaceHref(path,next),{scroll:false}));
  const companies=[...new Set(periods.map(period=>period.companyCode))].sort();
  return <div aria-busy={pending} className={`grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3 ${showBasis&&context.company==='7000'?'xl:grid-cols-4':''}`}>
    <label className="text-xs font-medium text-muted-foreground">Perusahaan<select className={input} value={context.company??''} disabled={pending} onChange={e=>{const company=e.target.value;move({...context,company,basis:resolveWorkspaceBasis(company,context.basis),periodId:periods.find(p=>p.companyCode===company)?.id});}}>{companies.map(company=><option key={company}>{company}</option>)}</select></label>
    <label className="text-xs font-medium text-muted-foreground">Periode<select className={input} disabled={pending} value={context.periodId??''} onChange={e=>move({...context,periodId:Number(e.target.value)})}>{periods.filter(p=>p.companyCode===context.company).map(p=><option key={p.id} value={p.id}>{periodLabel(p.fiscalYear,p.fiscalPeriod)}</option>)}</select></label>
    <label className="text-xs font-medium text-muted-foreground">Pembanding<select className={input} disabled={pending} value={context.comparison??'MOM'} onChange={e=>move({...context,comparison:comparisons.find(t=>t===e.target.value)??'MOM'})}><option value="MOM">MoM · Bulan sebelumnya</option><option value="YOY">YoY · Bulan sama tahun lalu</option><option value="YTD">YTD · Kumulatif tahun lalu</option></select></label>
    {showBasis&&context.company==='7000'&&<label className="text-xs font-medium text-muted-foreground">Basis biaya<select className={input} disabled={pending} value={context.basis??'COMBINED'} onChange={e=>move({...context,basis:resolveWorkspaceBasis('7000',e.target.value)})}>{(['COMBINED','GHOPO','DERIV'] as const).map(basis=><option key={basis} value={basis}>{basisLabels[basis]}</option>)}</select></label>}
  </div>;
}
