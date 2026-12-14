import Link from 'next/link';
import { cookies } from 'next/headers';
import { verifyCostStructureReadSession } from '@/lib/cost-structure/auth';
import { getSessionCookieName } from '@/lib/session';
import { CostTrendChart } from './cost-trend-chart';
import { CostReadRetry } from './read-retry';
import { ArrowLeftRight, BarChart3, CalendarClock, ChevronDown, CircleAlert } from 'lucide-react';
import { formatIdrBillions, formatPercent, periodLabel } from '@/components/cost-fluctuation/analysis/formatting';
import { loadManagementComparison, loadTrend } from '@/lib/cost-fluctuation/ui/management-data';
import { basisLabels, moneyCents, comparisonBarScale, workspaceHref, type WorkspaceBasis, type WorkspacePeriod } from '@/lib/cost-fluctuation/ui/workspace';
import { resolveComparisonMonths } from '@/lib/cost-fluctuation/analysis/periods';
import type { ComparisonType, MonthRef } from '@/lib/cost-fluctuation/analysis/types';

import { chartSeriesColors } from '@/lib/ui/financial-chart-palette';

const series=chartSeriesColors();
const groupColor=(code:string)=>code==='HPP'?series[1]:code==='ADUM'?series[2]:code==='PASAR'?series[3]:series[0];
const panel='min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5';
const label=(m:MonthRef)=>periodLabel(m.fiscalYear,m.fiscalPeriod);
const tone=(value:string)=>Number(value)>0?'text-rose-700':Number(value)<0?'text-emerald-700':'text-foreground';

export async function CostTrend({ period, comparison,basis }: { period:WorkspacePeriod; comparison:ComparisonType;basis:WorkspaceBasis }) {
  const jar=await cookies();
  const reader=await verifyCostStructureReadSession(jar.get(getSessionCookieName())?.value);
  const result=await loadTrend(period,basis,!!reader)
    .then(months=>({months,notesAvailable:!!reader}))
    .catch(async()=>{
      if(!reader)return null;
      const months=await loadTrend(period,basis).catch(()=>null);
      return months?{months,notesAvailable:false}:null;
    });
  if(!result)return <CostReadRetry title="Tren biaya gagal dimuat" description="Coba lagi tanpa mengubah perusahaan, periode, atau basis biaya." />;
  return <CostTrendChart months={result.months} period={period} comparison={comparison} basis={basis} notesAvailable={result.notesAvailable}/>;
}

function Metric({ name, value, detail, note, className='', href }: { name:string; value:string; detail:string; note?:string; className?:string; href?:string }) {
  const content=<><p className="text-sm font-medium text-muted-foreground">{name}</p><p className={`mt-2 text-lg font-bold tabular-nums break-words sm:text-xl ${className}`}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p>{note&&<p className="mt-1 text-xs text-muted-foreground">{note}</p>}</>;
  return href?<Link prefetch={false} href={href} className={`${panel} hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary`}>{content}</Link>:<div className={panel}>{content}</div>;
}

type PairedRow = ReturnType<typeof comparisonBarScale>['rows'][number];

function ComparisonBars({ amount, scale, baseline, currentLabel, previousLabel, color }: {
  amount: {current:string;previous:string}; scale:PairedRow; baseline:number; currentLabel:string; previousLabel:string; color:string;
}) {
  return <span className="block space-y-1.5">
    {(['current','previous'] as const).map(key=>{
      const current=key==='current', month=current?currentLabel:previousLabel;
      return <span key={key} className="grid grid-cols-[minmax(0,1fr)_9.5rem] items-center gap-3">
        <span className="relative h-2.5 rounded-sm bg-muted/60" aria-hidden="true">
          {baseline>0&&<span className="absolute inset-y-0 z-10 border-l border-muted-foreground/70" style={{left:`${baseline}%`}}/>}
          <span className={`absolute inset-y-0 rounded-sm ${current?'':'bg-slate-400/55'}`} style={{backgroundColor:current?color:undefined,left:`${scale[key].left}%`,width:`${scale[key].width}%`}}/>
        </span>
        <span className={`text-right text-[11px] tabular-nums sm:text-xs ${current?'font-medium':'text-muted-foreground'}`}><span className="sr-only">{month}: </span>{formatIdrBillions(amount[key])}</span>
      </span>;
    })}
  </span>;
}

export async function CostComparison({ period, periods, comparison,basis }: { period:WorkspacePeriod; periods:WorkspacePeriod[]; comparison:ComparisonType;basis:WorkspaceBasis }) {
  const context={company:period.companyCode,periodId:period.id,comparison,basis};
  const compare=resolveComparisonMonths(period,comparison);
  const absent=[...compare.current,...compare.comparison].filter(month=>!periods.some(item=>item.companyCode===period.companyCode&&item.fiscalYear===month.fiscalYear&&item.fiscalPeriod===month.fiscalPeriod));
  const model=absent.length?{state:'unavailable' as const,missing:absent}:await loadManagementComparison(period.id,comparison,basis).catch(()=>({state:'error' as const}));
  if(model.state==='error')return <CostReadRetry title="Perbandingan biaya gagal dimuat" description="Angka selisih belum ditampilkan. Coba lagi untuk periode dan basis yang sama." />;
  if(model.state!=='available') {
    const monthly=(await loadTrend(period,basis).catch(()=>[])).at(-1);
    return <div className="grid gap-4 lg:grid-cols-3">
      <Metric name="Total biaya bulanan" value={monthly?.amounts.TOTAL!=null?formatIdrBillions(monthly.amounts.TOTAL):'—'} detail={label(period)} />
      <section className={`${panel} lg:col-span-2`}><h2 className="flex items-center gap-2 font-semibold"><CalendarClock aria-hidden="true" className="h-4 w-4"/>Pembanding {comparison} belum tersedia</h2><p className="mt-2 text-sm text-muted-foreground">{model.missing.length?`${model.state==='basis-unavailable'?'Sumber Derivatif belum tersedia':'TB final belum lengkap'}: ${model.missing.map(label).join(', ')}.`:'Periode pembanding tidak dapat digunakan.'}</p><Link prefetch={false} href={workspaceHref('/cost-structure/upload',context)} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">Periksa data TB</Link></section>
    </div>;
  }
  const scale=comparisonBarScale(model.groups);
  const periodRange=(months:MonthRef[])=>months.length>1?`${label(months[0])} – ${label(months[months.length-1])}`:label(months[0]);
  const currentLabel=periodRange(compare.current),previousLabel=periodRange(compare.comparison);
  const signed=(value:string)=>formatIdrBillions(value,true);
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric name={comparison==='YTD'?'Total biaya YTD':'Total biaya'} value={formatIdrBillions(model.current)} detail={`${basisLabels[basis]} · ${model.label}`}/>
      <Metric name="Biaya pembanding" value={formatIdrBillions(model.previous)} detail={previousLabel}/>
      <Metric name="Perubahan biaya" value={formatIdrBillions(model.variance)} detail={formatPercent(model.variancePercent,model.variancePercentStatus)} className={tone(model.variance)}/>
      <Metric name="Perubahan biaya yang perlu dijelaskan" value={`${model.unexplained+model.explained} item`}
        detail={`${model.unexplained} belum dijelaskan · ${model.explained} sudah dijelaskan`}
        note={model.unevaluated>0?`${model.unevaluated} belum bisa dinilai dan belum termasuk hitungan.`:undefined}
        href={workspaceHref('/cost-fluctuation',context,model.unexplained>0?{followUp:'1'}:undefined)}/>
    </div>
    <section className={panel} aria-labelledby="waterfall-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="waterfall-title" className="flex items-center gap-2 font-semibold"><BarChart3 aria-hidden="true" className="h-4 w-4"/>Penyumbang perubahan biaya</h2>
          <p className="mt-1 text-xs text-muted-foreground">Biaya per kelompok. Buka kelompok untuk melihat subbiaya.</p>
        </div>
        <Link prefetch={false} href={workspaceHref('/cost-fluctuation',context)} className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"><ArrowLeftRight className="h-4 w-4" aria-hidden="true"/>Buka analisis</Link>
      </div>
      {!model.waterfall?<p className="mt-4 flex items-center gap-2 rounded-md bg-muted p-3 text-sm"><CircleAlert className="h-4 w-4 shrink-0"/>Kelompok tidak merekonsiliasi tepat ke total. Lihat rincian analisis.</p>:<div className="mt-4 space-y-3">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{backgroundImage:`linear-gradient(90deg,${series[1]} 33%,${series[2]} 33% 66%,${series[3]} 66%)`}} aria-hidden="true"/>Batang berwarna · Dipilih · {currentLabel}</span>
          <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-sm bg-slate-400/55" aria-hidden="true"/>Pembanding · {previousLabel}</span>
        </div>
        {model.groups.length===0?<p className="px-2 text-sm text-muted-foreground">Belum ada kelompok biaya untuk dibandingkan.</p>:model.groups.map((group,i)=>{
          const partScale=comparisonBarScale(group.parts);
          const color=groupColor(group.code);
          const variance=moneyCents(group.variance);
          const reconciled=group.parts.reduce((sum,part)=>sum+moneyCents(part.variance),BigInt(0))===variance;
          return <details key={group.key} className="group rounded-md border border-border">
            <summary className="block min-h-12 cursor-pointer list-none space-y-2 rounded-md px-3 py-3 text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-2 break-words font-semibold"><ChevronDown aria-hidden="true" className="size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180"/>{group.label}</span>
                <span className={`text-right font-semibold tabular-nums ${tone(group.variance)}`}><span className="mr-1 font-normal text-muted-foreground">Selisih</span>{signed(group.variance)}</span>
              </span>
              <ComparisonBars amount={group} color={color} scale={scale.rows[i]} baseline={scale.baseline} currentLabel={currentLabel} previousLabel={previousLabel}/>
            </summary>
            <div className="space-y-2 border-t px-3 py-3">
              {group.parts.length>0?<><p className="text-xs text-muted-foreground">Subbiaya · skala batang dalam kelompok ini</p><ul className="divide-y text-sm" aria-label={`Subbiaya ${group.label}`}>{group.parts.map((part,partIndex)=><li key={part.key} className="space-y-1.5 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span className="font-medium">{part.label}</span><span className={`font-semibold tabular-nums ${tone(part.variance)}`}>{signed(part.variance)}</span></div>
                <ComparisonBars amount={part} color={color} scale={partScale.rows[partIndex]} baseline={partScale.baseline} currentLabel={currentLabel} previousLabel={previousLabel}/>
              </li>)}</ul></>:<p className="text-xs text-muted-foreground">Rincian subbiaya belum tersedia.</p>}
              {!!group.parts.length&&!reconciled&&<p className="text-xs text-muted-foreground">Rincian yang tersedia tidak menjumlah tepat ke selisih kelompok.</p>}
              <Link prefetch={false} href={workspaceHref('/cost-fluctuation',context,{group:group.key})} className="inline-block text-xs font-semibold text-primary hover:underline">Lihat analisis kelompok hingga GL</Link>
            </div>
          </details>;
        })}
        <p className="px-2 text-xs text-muted-foreground">Batang utama: biaya periode terpilih. Bayangan: biaya pembanding. Merah: biaya naik · hijau: biaya turun.</p>
      </div>}
    </section>
  </div>;
}
