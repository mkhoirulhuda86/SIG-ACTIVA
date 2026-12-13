'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatIdr, formatIdrBillions, periodLabel } from '@/components/cost-fluctuation/analysis/formatting';
import { basisLabels, workspaceHref, type WorkspaceBasis, type WorkspacePeriod } from '@/lib/cost-fluctuation/ui/workspace';
import type { ComparisonType } from '@/lib/cost-fluctuation/analysis/types';
import { trendDriversByDirection } from '@/lib/cost-fluctuation/ui/trend-display';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import type { TrendMetric, TrendNote, TrendPoint } from '@/lib/cost-fluctuation/ui/trend';

import { chartSeriesColors } from '@/lib/ui/financial-chart-palette';

const series=chartSeriesColors();
const metricColor:Record<TrendMetric,string>={TOTAL:series[0],HPP:series[1],ADUM:series[2],PASAR:series[3]};
const labels:Record<TrendMetric,string>={TOTAL:'Total biaya',HPP:'HPP',ADUM:'ADUM',PASAR:'PASAR'};
const monthLabel=(month:TrendPoint)=>periodLabel(month.fiscalYear,month.fiscalPeriod);
const scaleLabel=new Intl.NumberFormat('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2});
const bn=(v:number)=>scaleLabel.format(v/1e9);

const moneyM=(value:string|null|undefined,signed=false)=>formatIdrBillions(value,signed,'M');
const signed=(value:string)=>moneyM(value,true);
function TrendExplanation({note}:{note:TrendNote}) {
  const suggestion=note.suggestion;
  const directions=suggestion?trendDriversByDirection(suggestion):null;
  const drivers=(items:NonNullable<TrendNote['suggestion']>['primary'])=>items.map(item=>
    `${item.code?item.label:`Komponen perhitungan: ${item.label}`} (${signed(item.amount)})`).join('; ');
  return <li className="space-y-1 text-xs break-words">
    <p className="font-semibold">{note.label} ({signed(note.change)})</p>
    {!suggestion||!directions?<p>{note.reason}</p>:<>
      {directions.increases.length>0&&<p>Peningkatan: {drivers(directions.increases)}</p>}
      {directions.decreases.length>0&&<p>Penurunan: {drivers(directions.decreases)}</p>}
      {!suggestion.hasDetails?<p>Rincian GL tidak tersedia untuk perubahan ini.</p>:!suggestion.reconciled
        ?<p>Rincian yang tersedia belum merekonsiliasi selisih penuh. Sisa belum dirinci: {signed(suggestion.remainder)}.</p>
        :Number(suggestion.remainder)!==0&&<p>Komponen lain, neto: {signed(suggestion.remainder)}.</p>}
    </>}
  </li>;
}

export function CostTrendChart({ months, period, comparison, basis, notesAvailable }: {
  months:TrendPoint[];period:WorkspacePeriod;comparison:ComparisonType;basis:WorkspaceBasis;notesAvailable:boolean;
}) {
  const [metric,setMetric]=useState<TrendMetric>('TOTAL');
  const [activeId,setActiveId]=useState<number|null>(null);
  const [cache,setCache]=useState<Record<string,TrendPoint['notes']|'failed'>>({});
  const lineColor=metricColor[metric];
  const usable=months.filter(month=>month.amounts[metric]!==null);
  const current=usable.find(month=>month.id===activeId)??usable.at(-1);
  const extent=usable.map(month=>Number(month.amounts[metric]));
  const minimum=Math.min(0,...extent), maximum=Math.max(0,...extent);
  const x=(i:number)=>64+i*(626/Math.max(1,months.length-1));
  const y=(value:number)=>142-(value-minimum)*116/(maximum-minimum||1);
  const baseContext={company:period.companyCode,basis,periodId:current?.id};
  const persisted=current?.notes[metric]??[];
  const monthId=current?.id, comparisonKey=current?.comparisonKey;
  const requestKey=monthId&&comparisonKey?`${monthId}:${basis}:${comparisonKey}`:null;
  const cached=requestKey?cache[requestKey]:undefined;
  const shouldRead=activeId!==null&&notesAvailable&&!!requestKey&&persisted.length<3&&cached===undefined;
  const notes=cached&&cached!=='failed'?cached[metric]:persisted;
  useEffect(()=>{
    if(!shouldRead||!monthId||!comparisonKey||!requestKey)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      const query=new URLSearchParams({periodId:String(monthId),company:period.companyCode,basis,key:comparisonKey});
      void fetch(`/api/cost-fluctuation/trend-notes?${query}`,{cache:'no-store',signal:controller.signal})
        .then(async response=>{
          if(!response.ok)throw new Error('Trend request failed');
          const result=await response.json() as {notes:TrendPoint['notes']};
          if(!controller.signal.aborted)setCache(previous=>({...previous,[requestKey]:result.notes}));
        }).catch(()=>{
          if(!controller.signal.aborted)setCache(previous=>({...previous,[requestKey]:'failed'}));
        });
    },350);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[shouldRead,monthId,comparisonKey,requestKey,period.companyCode,basis]);

  return <section className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="trend-title">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="trend-title" className="font-semibold">Tren biaya 12 bulan</h2><p className="text-xs text-muted-foreground">{basisLabels[basis]} · Rp miliar (M) · pilih periode untuk melihat nilai dan penjelasannya</p></div>
      <div role="group" aria-label="Jenis biaya pada tren" className="flex flex-wrap gap-1">
        {(Object.keys(labels) as TrendMetric[]).filter(key=>key!=='HPP'||period.companyCode!=='2000').map(key=><button type="button" key={key} aria-pressed={metric===key} onClick={()=>setMetric(key)}
          className={`min-h-11 rounded-md border px-2.5 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${metric===key?'border-primary/50 bg-primary/10 text-primary':'border-border hover:bg-muted'}`}><span className="mr-1.5 inline-block size-2 rounded-full" style={{backgroundColor:metricColor[key]}} aria-hidden="true"/>{labels[key]}</button>)}
      </div>
    </div>
    {!usable.length?<WorkspaceFeedback kind="empty" title={`Belum ada nilai bulanan ${labels[metric]}`} description="Periode tanpa data tidak dihitung sebagai nol."/>:<>
      <label className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
        Periode pada tren
        <select className="min-h-11 max-w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-primary"
          aria-controls="trend-point-detail" value={current?.id??''} onFocus={()=>{if(current?.id!==undefined)setActiveId(current.id);}} onChange={event=>setActiveId(Number(event.target.value))}>
          {months.map(month=><option key={monthLabel(month)} value={month.id??monthLabel(month)}
            disabled={month.amounts[metric]===null||month.id===undefined}>{monthLabel(month)}{month.amounts[metric]===null||month.id===undefined?' · belum tersedia':''}</option>)}
        </select>
      </label>
      <div className="overflow-x-auto"><svg viewBox="0 0 730 174" className="w-full min-w-[580px]" role="group" aria-label={`Grafik tren ${labels[metric]}`}>
      {[minimum,(minimum+maximum)/2,maximum].filter((v,i,a)=>a.indexOf(v)===i).map(v=><g key={v}><line x1="58" x2="702" y1={y(v)} y2={y(v)} className="stroke-border" strokeDasharray="4 4"/><text x="50" y={y(v)+4} textAnchor="end" className="fill-muted-foreground text-[10px]">{bn(v)}</text></g>)}
      {months.slice(1).map((month,index)=>{const value=month.amounts[metric], previous=months[index].amounts[metric];return value!==null&&previous!==null?<line key={month.fiscalYear+'-'+month.fiscalPeriod} x1={x(index)} y1={y(Number(previous))} x2={x(index+1)} y2={y(Number(value))} stroke={lineColor} strokeWidth="2.5"/>:null;})}
      {months.map((month,i)=>{
        const amount=month.amounts[metric], id=month.id;
        return <g key={month.fiscalYear+'-'+month.fiscalPeriod}>
          <text x={x(i)} y="165" textAnchor="middle" className="fill-muted-foreground text-[9px]">{monthLabel(month)}</text>
          {amount!==null&&id!==undefined?<g tabIndex={0} role="button" aria-pressed={id===current?.id} aria-controls="trend-point-detail"
            aria-label={`${monthLabel(month)}: ${moneyM(amount)}, ${formatIdr(amount,2)}`} className="group cursor-pointer focus:outline-none"
            onMouseEnter={()=>setActiveId(id)} onFocus={()=>setActiveId(id)} onClick={()=>setActiveId(id)}
            onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setActiveId(id);}}}>
            <circle cx={x(i)} cy={y(Number(amount))} r="14" fill="transparent"/>
            <circle cx={x(i)} cy={y(Number(amount))} r={id===current?.id?6:4.5} fill={lineColor} className="group-focus-visible:stroke-foreground group-focus-visible:stroke-2"/>
          </g>:<text x={x(i)} y="137" textAnchor="middle" className="fill-muted-foreground text-[12px]"><title>{monthLabel(month)}: belum tersedia</title>·</text>}
        </g>;
      })}
    </svg></div></>}
    {usable.length<months.length&&<p className="text-xs text-muted-foreground">{months.length-usable.length} bulan belum memiliki nilai yang bisa ditampilkan, bukan nol.</p>}
    {current&&<div id="trend-point-detail" className="mt-3 space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div aria-live="polite"><p className="font-semibold">{monthLabel(current)} · {labels[metric]}</p><p className="tabular-nums">{moneyM(current.amounts[metric])}{current.version!==undefined&&<span className="ml-2 text-xs text-muted-foreground">TB v{current.version}</span>}</p><p className="mt-0.5 text-xs tabular-nums text-muted-foreground">{formatIdr(current.amounts[metric],2)}</p></div>
        <Link prefetch={false} href={workspaceHref('/cost-structure',{...baseContext,comparison})} className="text-xs font-medium text-primary hover:underline">Pilih periode ini</Link>
      </div>
      <div>
        <p className="text-xs font-medium text-muted-foreground">Penjelasan utama MoM dari Analisis Fluktuasi</p>
        {notes.length>0&&<ul className="mt-1 space-y-2">{notes.map(note=><TrendExplanation key={note.key} note={note}/>)}</ul>}
        {!notesAvailable?<p className="mt-1 text-xs text-muted-foreground">Catatan belum bisa ditampilkan.</p>
          :!current.canCompare?<p className="mt-1 text-xs text-muted-foreground">Data pembanding bulan sebelumnya belum tersedia.</p>
          :shouldRead?<p role="status" className="mt-1 text-xs text-muted-foreground">Memuat rincian perubahan…</p>
          :cached==='failed'?<WorkspaceFeedback kind="error" className="mt-2" title="Rincian perubahan gagal dimuat" description="Nilai periode tetap ditampilkan." action={{label:'Coba lagi',onClick:()=>{if(!requestKey)return;setCache(previous=>Object.fromEntries(Object.entries(previous).filter(([key])=>key!==requestKey)));}}}/>
          :!notes.length&&<p className="mt-1 text-xs text-muted-foreground">{activeId===null&&requestKey?'Pilih periode atau fokuskan titik pada grafik untuk memuat rincian.':'Belum ada penjelasan untuk perubahan ini.'}</p>}
        <Link prefetch={false} href={workspaceHref('/cost-fluctuation',{...baseContext,comparison:'MOM'})} className="mt-2 inline-block text-xs font-medium text-primary hover:underline">Buka Analisis Fluktuasi MoM</Link>
      </div>
    </div>}
  </section>;
}
