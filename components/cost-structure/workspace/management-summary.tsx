import Link from 'next/link';
import { ArrowLeftRight, BarChart3, CalendarClock, ChevronDown, CircleAlert } from 'lucide-react';
import { formatIdr, formatPercent, periodLabel } from '@/components/cost-fluctuation/analysis/formatting';
import { loadManagementComparison, loadTrend } from '@/lib/cost-fluctuation/ui/management-data';
import { basisLabels, moneyCents, waterfallChangeScale, workspaceHref, type WorkspaceBasis, type WorkspacePeriod } from '@/lib/cost-fluctuation/ui/workspace';
import { resolveComparisonMonths } from '@/lib/cost-fluctuation/analysis/periods';
import type { ComparisonType, MonthRef } from '@/lib/cost-fluctuation/analysis/types';

const panel='min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5';
const label=(m:MonthRef)=>periodLabel(m.fiscalYear,m.fiscalPeriod);
const bn=(v:number)=>new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(v/1e9);
const tone=(value:string)=>Number(value)>0?'text-rose-700':Number(value)<0?'text-emerald-700':'text-foreground';

export async function CostTrend({ period, comparison,basis }: { period:WorkspacePeriod; comparison:ComparisonType;basis:WorkspaceBasis }) {
  const months=await loadTrend(period,basis);
  const usable=months.filter(month=>month.amount!==null);
  const numbers=usable.map(month=>Number(month.amount));
  const minimum=Math.min(...numbers,0), maximum=Math.max(...numbers,0);
  const span=maximum-minimum||1;
  const x=(i:number)=>64+i*(626/(months.length-1));
  const y=(value:number)=>142-(value-minimum)*116/span;
  const last=months.at(-1);
  return <section className={panel} aria-labelledby="trend-title">
    <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="trend-title" className="font-semibold">Tren biaya 12 bulan</h2><p className="text-xs text-muted-foreground">{basisLabels[basis]} · Rp miliar · klik titik untuk memilih periode</p></div>
      {last?.amount!==null&&last?.amount!==undefined&&<span className="rounded-md bg-muted px-2.5 py-1 text-xs">{label(last)} · TB v{last.version}</span>}
    </div>
    {!usable.length?<p className="rounded-md bg-muted p-4 text-sm text-muted-foreground">Belum ada nilai bulanan yang dapat ditampilkan.</p>:<div className="overflow-x-auto"><svg viewBox="0 0 730 174" className="w-full min-w-[580px]" role="group" aria-label="Grafik tren biaya final">
      {[minimum,(minimum+maximum)/2,maximum].filter((v,i,a)=>a.indexOf(v)===i).map(v=><g key={v}><line x1="58" x2="702" y1={y(v)} y2={y(v)} className="stroke-border" strokeDasharray="4 4"/><text x="50" y={y(v)+4} textAnchor="end" className="fill-muted-foreground text-[10px]">{bn(v)}</text></g>)}
      {months.slice(1).map((month,index)=>{const previous=months[index];return month.amount!==null&&previous.amount!==null?<line key={month.fiscalYear+'-'+month.fiscalPeriod} x1={x(index)} y1={y(Number(previous.amount))} x2={x(index+1)} y2={y(Number(month.amount))} stroke="#367687" strokeWidth="2.5"/>:null;})}
      {months.map((month,i)=><g key={month.fiscalYear+'-'+month.fiscalPeriod}>
        <text x={x(i)} y="165" textAnchor="middle" className="fill-muted-foreground text-[9px]">{label(month)}</text>
        {month.amount!==null&&month.id?<Link prefetch={false} href={workspaceHref('/cost-structure',{company:period.companyCode,comparison,basis,periodId:month.id})} aria-label={`${label(month)}: ${formatIdr(month.amount)}`} className="group"><title>{label(month)} · {formatIdr(month.amount)}</title><circle cx={x(i)} cy={y(Number(month.amount))} r="13" fill="transparent"/><circle cx={x(i)} cy={y(Number(month.amount))} r={month.id===period.id?6:4.5} fill={month.id===period.id?'#bd233b':'#367687'} className="group-focus-visible:stroke-foreground group-focus-visible:stroke-2"/></Link>:<text x={x(i)} y="137" textAnchor="middle" className="fill-muted-foreground text-[12px]"><title>{label(month)}: belum tersedia</title>·</text>}
      </g>)}
    </svg></div>}
    {usable.length<months.length&&<p className="text-xs text-muted-foreground">{months.length-usable.length} bulan kosong atau belum lolos pengecekan, tidak dihitung sebagai nol.</p>}
  </section>;
}

function Metric({ name, value, detail, className='', href }: { name:string; value:string; detail:string; className?:string; href?:string }) {
  const content=<><p className="text-sm font-medium text-muted-foreground">{name}</p><p className={`mt-2 text-lg font-bold tabular-nums break-words sm:text-xl ${className}`}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></>;
  return href?<Link prefetch={false} href={href} className={`${panel} hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary`}>{content}</Link>:<div className={panel}>{content}</div>;
}

export async function CostComparison({ period, periods, comparison,basis }: { period:WorkspacePeriod; periods:WorkspacePeriod[]; comparison:ComparisonType;basis:WorkspaceBasis }) {
  const context={company:period.companyCode,periodId:period.id,comparison,basis};
  const compare=resolveComparisonMonths(period,comparison);
  const absent=[...compare.current,...compare.comparison].filter(month=>!periods.some(item=>item.companyCode===period.companyCode&&item.fiscalYear===month.fiscalYear&&item.fiscalPeriod===month.fiscalPeriod));
  const model=absent.length?{state:'unavailable' as const,missing:absent}:await loadManagementComparison(period.id,comparison,basis).catch(()=>({state:'error' as const}));
  if(model.state!=='available') {
    const monthly=(await loadTrend(period,basis).catch(()=>[])).at(-1);
    return <div className="grid gap-4 lg:grid-cols-3">
      <Metric name="Total biaya bulanan" value={monthly?.amount!=null?formatIdr(monthly.amount):'—'} detail={label(period)} />
      <section className={`${panel} lg:col-span-2`}><h2 className="flex items-center gap-2 font-semibold"><CalendarClock aria-hidden="true" className="h-4 w-4"/>Pembanding {comparison} belum tersedia</h2><p className="mt-2 text-sm text-muted-foreground">{model.state==='error'?'Data perbandingan belum bisa diverifikasi. Angka selisih tidak ditampilkan.':model.missing.length?`${model.state==='basis-unavailable'?'Sumber Derivatif belum tersedia':'TB final belum lengkap'}: ${model.missing.map(label).join(', ')}.`:'Periode pembanding tidak dapat digunakan.'}</p><Link prefetch={false} href={workspaceHref('/cost-structure/upload',context)} className="mt-3 inline-block text-sm font-semibold text-primary hover:underline">Periksa data TB</Link></section>
    </div>;
  }
  const changes=model.waterfall?.filter(row=>!row.total)??[];
  const scale=waterfallChangeScale(model.previous,changes);
  const periodRange=(months:MonthRef[])=>months.length>1?`${label(months[0])} – ${label(months[months.length-1])}`:label(months[0]);
  const currentLabel=periodRange(compare.current),previousLabel=periodRange(compare.comparison);
  const signed=(value:string)=>`${moneyCents(value)>BigInt(0)?'+':''}${formatIdr(value)}`;
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric name={comparison==='YTD'?'Total biaya YTD':'Total biaya'} value={formatIdr(model.current)} detail={`${basisLabels[basis]} · ${model.label}`}/>
      <Metric name="Biaya pembanding" value={formatIdr(model.previous)} detail={previousLabel}/>
      <Metric name="Perubahan biaya" value={formatIdr(model.variance)} detail={formatPercent(model.variancePercent,model.variancePercentStatus)} className={tone(model.variance)}/>
      <Metric name="Jenis biaya material tanpa penjelasan" value={model.unevaluated&&model.unexplained===0?'—':String(model.unexplained)} detail={`${model.explained} sudah dijelaskan${model.unevaluated?` · ${model.unevaluated} belum bisa dinilai`:''}`} href={workspaceHref('/cost-fluctuation',context,{followUp:'1'})}/>
    </div>
    <section className={panel} aria-labelledby="waterfall-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="waterfall-title" className="flex items-center gap-2 font-semibold"><BarChart3 aria-hidden="true" className="h-4 w-4"/>Penyumbang perubahan biaya</h2>
          <p className="mt-1 text-xs text-muted-foreground">Setiap batang menunjukkan selisih biaya per kelompok, bukan totalnya. Buka kelompok untuk melihat subbiaya.</p>
        </div>
        <Link prefetch={false} href={workspaceHref('/cost-fluctuation',context)} className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"><ArrowLeftRight className="h-4 w-4" aria-hidden="true"/>Buka analisis</Link>
      </div>
      {!model.waterfall?<p className="mt-4 flex items-center gap-2 rounded-md bg-muted p-3 text-sm"><CircleAlert className="h-4 w-4 shrink-0"/>Kelompok tidak merekonsiliasi tepat ke total. Lihat rincian analisis.</p>:<div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3 text-sm">
          <span>Pembanding · {previousLabel}</span><strong className="tabular-nums">{formatIdr(model.previous)}</strong>
        </div>
        {changes.length===0?<p className="px-2 text-sm text-muted-foreground">Tidak ada perubahan bersih per kelompok biaya.</p>:changes.map((item,i)=>{
          const group=model.groups.find(group=>group.key===item.key)!;
          const bar=scale.rows[i];
          const reconciled=group.parts.reduce((sum,part)=>sum+moneyCents(part.variance),BigInt(0))===moneyCents(item.variance);
          return <details key={item.key} className="group rounded-md border border-border">
            <summary className="grid min-h-12 cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary sm:grid-cols-[minmax(7rem,1fr)_minmax(6rem,2fr)_auto] [&::-webkit-details-marker]:hidden">
              <span className="flex min-w-0 items-center gap-2 break-words font-semibold"><ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180"/><span className="min-w-0">{item.label}</span></span>
              <span className="relative order-last col-span-2 h-4 rounded bg-muted/70 sm:order-none sm:col-span-1" aria-hidden="true">
                <span className="absolute inset-y-0 z-10 border-l border-dashed border-muted-foreground/70" style={{left:`${scale.baseline}%`}}/>
                <span className={`absolute inset-y-0 rounded ${moneyCents(item.variance)>BigInt(0)?'bg-rose-600':'bg-emerald-600'}`} style={{left:`${bar.left}%`,width:`${bar.width}%`}}/>
              </span>
              <span className={`text-right font-semibold tabular-nums ${tone(item.variance)}`}>{signed(item.variance)}</span>
            </summary>
            <div className="space-y-2 border-t px-3 py-3">
              <dl className="flex flex-wrap gap-x-5 gap-y-2 text-xs"><div><dt className="text-muted-foreground">{previousLabel}</dt><dd className="font-medium tabular-nums">{formatIdr(group.previous)}</dd></div><div><dt className="text-muted-foreground">{currentLabel}</dt><dd className="font-medium tabular-nums">{formatIdr(group.current)}</dd></div></dl>
              {group.parts.length>0?<ul className="divide-y text-sm" aria-label={`Subbiaya ${item.label}`}>{group.parts.map(part=><li key={part.key} className="py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><span className="font-medium">{part.label}</span><span className={`font-semibold tabular-nums ${tone(part.variance)}`}>{signed(part.variance)}</span></div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground"><span>{previousLabel}: {formatIdr(part.previous)}</span><span>{currentLabel}: {formatIdr(part.current)}</span></div>
              </li>)}</ul>:<p className="text-xs text-muted-foreground">Rincian subbiaya belum tersedia.</p>}
              {!!group.parts.length&&!reconciled&&<p className="text-xs text-muted-foreground">Rincian yang tersedia tidak menjumlah tepat ke selisih kelompok.</p>}
              <Link prefetch={false} href={workspaceHref('/cost-fluctuation',context,{group:item.key})} className="inline-block text-xs font-semibold text-primary hover:underline">Lihat analisis kelompok hingga GL</Link>
            </div>
          </details>;
        })}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted p-3 text-sm">
          <span>Periode dipilih · {currentLabel}</span><strong className="tabular-nums">{formatIdr(model.current)}</strong>
        </div>
        {changes.length>0&&<p className="px-2 text-xs text-muted-foreground">Garis putus-putus = titik awal pembanding. Skala grafik hanya untuk perubahan kumulatif. Merah: kenaikan · hijau: penurunan.</p>}
      </div>}
    </section>
  </div>;
}
