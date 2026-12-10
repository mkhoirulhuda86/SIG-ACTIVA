'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChartNoAxesCombined, ChevronRight, X } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compareAmounts, compareRows, costSeries, type CostSeries } from '@/lib/cost-structure/plant-cost/analysis';
import { allPlantSeries, drillRows, metricLabels, type DrillScope, type MapMetric, type Metric, type MetricKind } from '@/lib/cost-structure/plant-cost/plant-metrics';
import { summarizeGroups, type PlantReport } from '@/lib/cost-structure/plant-cost/report';
import { sectionName } from '@/lib/cost-structure/plant-cost/groups';

const palette=['#107b98','#c24d1d','#7046b0','#247251','#b43263','#8c6603','#2863c0','#943819','#118071','#687417','#644198','#276075','#b5152d','#956605','#434b87','#548232','#255ab1'];
const pattern=['','5 3','2 3','8 3 2 3'];
const money=new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:2});
const number=new Intl.NumberFormat('id-ID',{maximumFractionDigits:2});
const percent=new Intl.NumberFormat('id-ID',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'});
const monthFormat=new Intl.DateTimeFormat('id-ID',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(value:string)=>value?monthFormat.format(new Date(value+'-01T00:00:00Z')):'—';
const exact=(v?:number)=>v===undefined?'—':money.format(v/100);
const compact=(v?:number)=>v===undefined?'—':number.format(v/1e11);
const panel='min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6';
const select='block h-10 w-full min-w-0 rounded-lg border border-border bg-background px-3 text-sm focus-visible:outline-primary';
const numeric='whitespace-nowrap px-3 py-2 text-right tabular-nums';
const mapKinds:MapMetric[]=['total','fixed','variable'];

type Drill={report:PlantReport;scope:DrillScope;metricName:string};
type Tab='trend'|'compare';

type TrendVisibility={hiddenPlants:ReadonlySet<string>;onVisibility:(change:'show-all'|'hide-all'|string)=>void};

function TrendPlot({series,months,onDrill,hiddenPlants,onVisibility}: {series:CostSeries[];months:string[];onDrill:(plant:string,period?:string)=>void}&TrendVisibility) {
  const [focus,setFocus]=useState('');
  const shown=series.flatMap((item,index)=>hiddenPlants.has(item.id)?[]:[{item,index}]);
  const values=months.map(m=>({period:m,month:month(m),...Object.fromEntries(shown.map(({item})=>['p'+item.id,item.monthly[m]??null]))}));
  const available=shown.filter(({item})=>Object.keys(item.monthly).length>0).length;
  const emphasize=hiddenPlants.has(focus)?'':focus;
  return <>
    <fieldset className="mt-4 min-w-0 rounded-xl border border-border px-3 pb-3">
      <legend className="px-1 text-xs font-bold">Plant yang ditampilkan</legend>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span aria-live="polite" className="text-muted-foreground">{shown.length} dari {series.length} plant tampil</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" onClick={()=>onVisibility('show-all')} disabled={shown.length===series.length} className="rounded-md px-2 py-1.5 font-semibold text-primary hover:bg-muted disabled:opacity-50">Tampilkan semua</button>
          <button type="button" onClick={()=>onVisibility('hide-all')} disabled={!shown.length} className="rounded-md px-2 py-1.5 font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50">Sembunyikan semua</button>
        </div>
      </div>
      <div aria-label="Daftar plant pada grafik" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-5">
        {series.map((s,i)=>{
          const visible=!hiddenPlants.has(s.id);
          return <div key={s.id} className={'flex min-w-0 items-stretch rounded-lg border border-border '+(visible?'bg-card':'bg-muted/50 text-muted-foreground')}>
            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2 py-2 text-xs hover:bg-muted" onMouseEnter={()=>{if(visible)setFocus(s.id);}} onMouseLeave={()=>setFocus('')}>
              <input type="checkbox" aria-label={'Tampilkan '+s.label} data-plant-toggle={s.id} checked={visible} onChange={()=>onVisibility(s.id)} className="h-4 w-4 shrink-0 accent-primary"/>
              <span aria-hidden="true" className="hidden h-2 w-2 shrink-0 rounded-full sm:block" style={{background:palette[i%palette.length]}}/>
              <span className="min-w-0 break-words">{s.label}{!Object.keys(s.monthly).length&&<span className="block text-[10px] text-muted-foreground">Tidak ada data</span>}</span>
            </label>
            <button type="button" data-plant-legend={s.id} aria-label={'Buka rincian '+s.label} title="Buka rincian plant" className="shrink-0 rounded-r-lg border-l border-border px-1.5 hover:bg-muted focus-visible:outline-primary" onClick={()=>onDrill(s.id)}><ChevronRight size={14}/></button>
          </div>;
        })}
      </div>
    </fieldset>
    <p className="mt-3 text-xs text-muted-foreground">{available} plant memiliki data untuk pilihan ini · Rp miliar. Klik titik untuk rincian bulanan atau panah di samping nama plant untuk rincian rentang.</p>
    {available>0?<div className="mt-3 h-[22rem] min-w-0 sm:h-[26rem]" aria-label="Grafik tren plant terpilih">
      <ResponsiveContainer width="100%" height="100%"><LineChart data={values} margin={{top:12,right:14,bottom:5,left:0}}>
        <CartesianGrid stroke="#cbd5e1" strokeOpacity={.5} strokeDasharray="3 4" vertical={false}/>
        <XAxis dataKey="month" fontSize={11} minTickGap={20}/><YAxis width={50} fontSize={11} tickFormatter={v=>compact(v)}/>
        <Tooltip contentStyle={{color:'#172539',backgroundColor:'#fff',maxHeight:'45vh',overflowY:'auto'}} formatter={value=>exact(typeof value==='number'?value:undefined)}/>
        {shown.map(({item:s,index:i})=><Line key={s.id} dataKey={'p'+s.id} name={s.label} stroke={palette[i%palette.length]} strokeDasharray={pattern[Math.floor(i/5)%pattern.length]} strokeWidth={emphasize===s.id?3:1.9} strokeOpacity={emphasize && emphasize!==s.id ? .28 : 1} connectNulls={false} isAnimationActive={false} activeDot={false} dot={(point)=>{
          const p=point as {cx?:number;cy?:number;payload?:{period?:string};value?:number|null};
          if(p.value==null||p.cx===undefined||p.cy===undefined)return <g/>;
          return <circle key={s.id+':'+p.payload?.period} data-plant-point={s.id} data-period={p.payload?.period} cx={p.cx} cy={p.cy} r={emphasize===s.id?4:3.2} stroke={palette[i%palette.length]} fill="var(--card)" strokeWidth={1.7} opacity={emphasize && emphasize!==s.id ? .28 : 1} className="cursor-pointer" onClick={()=>onDrill(s.id,p.payload?.period)}><title>{s.label} · {month(p.payload?.period??'')} · {exact(p.value)}</title></circle>;
        }}/>)}
      </LineChart></ResponsiveContainer>
    </div>:<p role="status" className="mt-4 rounded-lg bg-muted p-4 text-sm">{!shown.length?'Belum ada plant yang dipilih. Centang plant di atas untuk menampilkan grafik.':'Tidak ada nilai untuk plant dan jenis biaya yang dipilih.'}</p>}
  </>;
}

function Heatmap({report,onOpen}: {report:PlantReport;onOpen:(data:Drill)=>void}) {
  const [kind,setKind]=useState<MapMetric>('total');
  const list=useMemo(()=>allPlantSeries(report,{kind}),[report,kind]);
  const strength=list.reduce((max,p)=>Object.values(p.monthly).reduce((high,v)=>Math.max(high,Math.abs(v)),max),1);
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold">Peta biaya per plant</h2><p className="mt-1 text-sm text-muted-foreground">Rp miliar. Warna lebih pekat berarti nilai lebih besar; oranye menandai nilai negatif.</p></div>
      <label className="block space-y-1 text-xs font-semibold">Jenis biaya peta<select aria-label="Jenis biaya peta" className={select} value={kind} onChange={e=>setKind(e.target.value as MapMetric)}>{mapKinds.map(k=><option key={k} value={k}>{metricLabels[k]}</option>)}</select></label>
    </div>
    <div className="mt-4 overflow-x-auto rounded-lg border border-border"><table className="w-full text-xs">
      <thead className="bg-primary text-primary-foreground"><tr><th scope="col" className="sticky left-0 z-10 min-w-32 bg-primary px-3 py-2 text-left">Plant</th>{report.months.map(m=><th scope="col" key={m} className="whitespace-nowrap px-3 py-2">{month(m)}</th>)}</tr></thead>
      <tbody>{list.map(p=><tr data-heatmap-plant={p.id} className="border-b border-border last:border-b-0" key={p.id}>
        <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 text-left font-medium">{p.label}</th>
        {report.months.map(period=>{const value=p.monthly[period];return <td key={period} className="px-1 py-1 text-center">
          {value===undefined?<span className="text-muted-foreground">—</span>:<button type="button" data-heatmap-month={period} title={exact(value)} aria-label={p.label+' · '+month(period)+' · '+metricLabels[kind]+' · '+exact(value)} className={'min-h-7 w-full rounded px-1.5 tabular-nums '+(value===0?'bg-muted text-foreground':'text-slate-950')} style={value===0?undefined:{backgroundColor:'rgba('+(value<0?'251,146,60':'56,189,248')+','+(0.17+Math.abs(value)/strength*.65)+')'}} onClick={()=>onOpen({report,scope:{plant:p.id,period,metric:{kind}},metricName:metricLabels[kind]})}>{compact(value)}</button>}
        </td>;})}
      </tr>)}</tbody>
    </table></div>
  </section>;
}

function DrillDialog({data,close}: {data:Drill;close:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=ref.current;if(node&&!node.open)node.showModal();},[]);
  const {report,scope,metricName}=data;
  const plants=report.plants;
  const label=plants.find(p=>p.code===scope.plant)?.name??'';
  const rows=drillRows(report,scope);
  const groups=summarizeGroups(rows);
  return <dialog ref={ref} aria-labelledby="plant-drill-title" onClose={close} className="fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-auto rounded-2xl border border-border bg-card p-0 text-foreground shadow-2xl backdrop:bg-black/50">
    <div className="sticky top-0 z-10 flex justify-between gap-3 border-b border-border bg-card p-4 sm:p-5">
      <div><p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">Rincian biaya plant</p><h2 id="plant-drill-title" className="mt-1 text-lg font-bold">{scope.plant} · {label}</h2><p className="text-sm text-muted-foreground">{metricName} · {scope.period?month(scope.period):month(report.months[0])+' s.d. '+month(report.months.at(-1)??'')}</p></div>
      <button type="button" aria-label="Tutup rincian" autoFocus onClick={()=>ref.current?.close()} className="self-start rounded-full border border-border p-2 hover:bg-muted"><X size={18}/></button>
    </div>
    <div className="p-4 sm:p-5">
      <p className="mb-3 rounded-lg bg-muted px-3 py-2 text-sm font-bold">Jumlah: {rows.length?exact(rows.reduce((a,b)=>a+b.total,0)):'—'}</p>
      {!groups.length?<p className="py-3 text-sm text-muted-foreground">Tidak ada nilai biaya untuk pilihan ini.</p>:<div className="space-y-2">{groups.map(group=>
        <details className="rounded-lg border border-border" key={group.key} open={groups.length===1}>
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold hover:bg-muted"><span>{group.name}</span><span className="ml-2 text-xs font-normal text-muted-foreground">({sectionName(group.costType)})</span><span className="float-right ml-2 tabular-nums">{exact(group.total)}</span></summary>
          <ul className="border-t border-border text-xs">{group.accounts.map(a=><li className="flex justify-between gap-2 border-b border-border px-3 py-2 last:border-b-0" key={a.account}><span>{a.account} · {a.accountName}</span><span className="shrink-0 tabular-nums">{exact(a.total)}</span></li>)}</ul>
        </details>)}</div>}
    </div>
  </dialog>;
}

function Comparison({report,catalog,metric,metricName,onOpen}: {report:PlantReport;catalog:string[];metric:Metric;metricName:string;onOpen:(data:Drill)=>void}) {
  const periods=[...new Set([...catalog,...report.periods.map(p=>p.period)])].sort().reverse();
  const latest=report.periods.at(-1)?.period??periods[0]??'';
  const [plantA,setPlantA]=useState(''),[plantB,setPlantB]=useState(''),[periodA,setPeriodA]=useState(''),[periodB,setPeriodB]=useState('');
  const [extra,setExtra]=useState<Record<string,PlantReport>>({}),[failure,setFailure]=useState('');
  const a=periodA||latest,b=periodB||latest;
  const need=[...new Set([a,b].filter(m=>m&&!report.months.includes(m)))].join(',');
  useEffect(()=>{
    if(!need)return;
    const controller=new AbortController();
    Promise.all(need.split(',').map(async m=>{
      const response=await fetch('/api/cost-structure/plant-cost?'+new URLSearchParams({from:m,to:m}),{signal:controller.signal});
      if(!response.ok)throw new Error('Tidak bisa memuat periode pembanding.');
      return [m,await response.json() as PlantReport] as const;
    })).then(items=>{if(!controller.signal.aborted){setExtra(old=>({...old,...Object.fromEntries(items)}));setFailure('');}})
      .catch(e=>{if(!controller.signal.aborted)setFailure(e.message);});
    return ()=>controller.abort();
  },[need]);
  const find=(m:string)=>report.months.includes(m)?report:extra[m];
  const ra=find(a),rb=find(b);
  const roster=(result?:PlantReport)=>[...new Map([...(result?.plants??[]),...report.plants].map(p=>[p.code,p])).values()].sort((x,y)=>x.code.localeCompare(y.code));
  const rosterA=roster(ra),rosterB=roster(rb);
  const pa=plantA||rosterA[0]?.code||'',pb=plantB||rosterB[1]?.code||rosterB[0]?.code||'';
  const scopeA={plant:pa,period:a,metric},scopeB={plant:pb,period:b,metric};
  const rowsA=ra?drillRows(ra,scopeA):[],rowsB=rb?drillRows(rb,scopeB):[];
  const toValue=(rows:typeof rowsA)=>rows.length?rows.reduce((n,r)=>n+r.total,0):undefined;
  const diff=compareAmounts(toValue(rowsA),toValue(rowsB));
  const accounts=metric.kind==='group'||metric.kind==='account';
  const compare=compareRows(costSeries(rowsA,accounts?'account':'group'),costSeries(rowsB,accounts?'account':'group'));
  const labelA=rosterA.find(p=>p.code===pa)?.name??'',labelB=rosterB.find(p=>p.code===pb)?.name??'';
  function side(label:'A'|'B',code:string,period:string,plants:typeof rosterA,setPlant:(s:string)=>void,setPeriod:(s:string)=>void) {
    return <div className="rounded-xl border border-border bg-muted/30 p-3"><p className="mb-2 text-sm font-bold">Pilihan {label}</p><div className="grid gap-2 sm:grid-cols-2">
      <label className="space-y-1 text-xs font-semibold">Plant {label}<select aria-label={'Plant '+label} className={select} value={code} onChange={e=>setPlant(e.target.value)}>{plants.map(p=><option key={p.code} value={p.code}>{p.code} · {p.name}</option>)}</select></label>
      <label className="space-y-1 text-xs font-semibold">Periode {label}<select aria-label={'Periode '+label} className={select} value={period} onChange={e=>{setFailure('');setPeriod(e.target.value);}}>{periods.map(m=><option key={m} value={m}>{month(m)}</option>)}</select></label>
    </div></div>;
  }
  return <>
    <div className="mt-4 grid gap-3 lg:grid-cols-2">{side('A',pa,a,rosterA,setPlantA,setPeriodA)}{side('B',pb,b,rosterB,setPlantB,setPeriodB)}</div>
    <p className="mt-2 text-xs text-muted-foreground">Pilih kombinasi bebas. Untuk membandingkan waktu, pilih plant yang sama. Untuk membandingkan plant, pilih bulan yang sama.</p>
    {failure?<p role="alert" className="mt-3 text-sm">{failure}</p>:!ra||!rb?<p role="status" className="mt-3 text-sm">Memuat periode pembanding…</p>:<>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <button type="button" onClick={()=>onOpen({report:ra,scope:scopeA,metricName})} className="rounded-lg border border-border p-3 text-left hover:bg-muted"><span className="block text-xs text-muted-foreground">A · {pa} {labelA} · {month(a)} ↗</span><strong className="text-sm">{exact(diff.base)}</strong></button>
        <button type="button" onClick={()=>onOpen({report:rb,scope:scopeB,metricName})} className="rounded-lg border border-border p-3 text-left hover:bg-muted"><span className="block text-xs text-muted-foreground">B · {pb} {labelB} · {month(b)} ↗</span><strong className="text-sm">{exact(diff.current)}</strong></button>
        <div className="rounded-lg bg-muted p-3"><p className="text-xs text-muted-foreground">Selisih B − A {diff.pct===undefined?'':'· '+percent.format(diff.pct)}</p><strong className="text-sm">{exact(diff.delta)}</strong></div>
      </div>
      {compare.length>0&&<div className="mt-3 max-h-80 overflow-auto rounded-lg border border-border">
        <table className="w-full text-xs"><thead className="sticky top-0 bg-primary text-primary-foreground"><tr><th scope="col" className="px-3 py-2 text-left">{accounts?'Akun':'Grup akun'} · Rp miliar</th><th scope="col" className={numeric}>A</th><th scope="col" className={numeric}>B</th><th scope="col" className={numeric}>Selisih</th></tr></thead><tbody>
          {compare.map(row=><tr key={row.id} className="border-b border-border last:border-b-0">
            <th scope="row" className="px-3 py-2 text-left font-medium">{row.label}</th>{[row.base,row.current,row.delta].map((v,i)=><td key={i} title={exact(v)} className={numeric}>{compact(v)}</td>)}
          </tr>)}
        </tbody></table>
      </div>}
    </>}
  </>;
}

export function PlantAnalysis({report,catalog,hiddenPlants,onVisibility}: {report:PlantReport;catalog:string[]}&TrendVisibility) {
  const [tab,setTab]=useState<Tab>('trend'),[kind,setKind]=useState<MetricKind>('total'),[chosen,setChosen]=useState('');
  const [drill,setDrill]=useState<Drill|null>(null);
  const byGroup=useMemo(()=>costSeries(report.rows,'group').sort((a,b)=>a.label.localeCompare(b.label,'id')),[report.rows]);
  const options=kind==='group'?byGroup:kind==='account'?report.accounts.map(a=>({id:a.code,label:a.code+' · '+a.name})):[];
  const id=options.some(o=>o.id===chosen)?chosen:options[0]?.id;
  const metric=useMemo(()=>({kind,id}),[kind,id]);
  const metricName=options.find(o=>o.id===id)?.label??metricLabels[kind];
  const series=useMemo(()=>allPlantSeries(report,metric),[report,metric]);
  return <>
    <section className={panel}>
      <p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">Analisis GHOPO · Company 7000</p>
      <h2 className="mt-1 text-xl font-bold tracking-tight">Tren dan perbandingan biaya</h2>
      <div className="my-4 flex flex-wrap gap-1.5 rounded-xl bg-muted p-1.5" aria-label="Mode analisis">
        {([{id:'trend',label:'Tren semua plant',icon:ChartNoAxesCombined},{id:'compare',label:'Bandingkan plant & periode',icon:ArrowLeftRight}] as const).map(({id,label,icon:Icon})=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)} className={'flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold sm:text-sm '+(tab===id?'bg-card text-primary shadow-sm':'text-muted-foreground hover:bg-card')}><Icon size={15}/>{label}</button>)}
      </div>
      <div className="grid gap-2 sm:grid-cols-[14rem_minmax(0,1fr)]">
        <label className="space-y-1 text-xs font-semibold">Jenis biaya<select aria-label="Jenis biaya" className={select} value={kind} onChange={e=>{setKind(e.target.value as MetricKind);setChosen('');}}>{Object.entries(metricLabels).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
        {options.length>0&&<label className="space-y-1 text-xs font-semibold">{kind==='group'?'Pilih grup akun':'Pilih akun G/L'}<select aria-label={kind==='group'?'Pilih grup akun':'Pilih akun G/L'} className={select} value={id??''} onChange={e=>setChosen(e.target.value)}>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
      </div>
      {tab==='trend'?<TrendPlot series={series} months={report.months} hiddenPlants={hiddenPlants} onVisibility={onVisibility} onDrill={(plant,period)=>setDrill({report,scope:{plant,period,metric},metricName})}/>:<Comparison report={report} catalog={catalog} metric={metric} metricName={metricName} onOpen={setDrill}/>}
      <p className="mt-3 text-xs text-muted-foreground">Tanda — berarti nilai tidak tersedia, bukan nol.</p>
    </section>
    <Heatmap report={report} onOpen={setDrill}/>
    {drill&&<DrillDialog data={drill} close={()=>setDrill(null)}/>}
  </>;
}