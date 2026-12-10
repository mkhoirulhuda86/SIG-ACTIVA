'use client';
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, ChartNoAxesCombined, Factory } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { compareAmounts, compareRows, commonPlantWindow, costSeries, limitCostWindow, type CostDimension, type CostSeries } from '@/lib/cost-structure/plant-cost/analysis';
import type { PlantReport } from '@/lib/cost-structure/plant-cost/report';

const dimensions={group:'Grup akun',account:'Akun G/L',plant:'Plant'} as const;
const colors=['#087e9d','#cc5b26','#7548b2','#316d51'];
const locale=new Intl.NumberFormat('id-ID',{maximumFractionDigits:3});
const rupiah=new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:2});
const proportion=new Intl.NumberFormat('id-ID',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'});
const monthFmt=new Intl.DateTimeFormat('id-ID',{month:'short',year:'numeric',timeZone:'UTC'});
const month=(m:string)=>monthFmt.format(new Date(m+'-01T00:00:00Z'));
const exact=(x?:number)=>x===undefined?'—':rupiah.format(x/100);
const compact=(x?:number)=>x===undefined?'—':locale.format(x/1e11);
const panel='min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-6';
const select='h-10 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-sm focus-visible:outline-primary';
export type AnalysisTab='trend'|'plants'|'periods';

function Chart({series,months}: {series:CostSeries[];months:string[]}) {
  const values=months.map(m=>Object.fromEntries([['month',month(m)],...series.map((x,i)=>['s'+i,x.monthly[m]??null])]));
  if(!series.length) return <p className="my-5 rounded-lg bg-muted p-4 text-sm">Tidak ada nilai yang bisa ditampilkan.</p>;
  return <div className="mt-4 h-64 min-w-0 sm:h-72" aria-label="Grafik tren biaya dalam miliar rupiah"><ResponsiveContainer width="100%" height="100%">
    <LineChart data={values} margin={{top:12,right:15,bottom:2,left:0}}>
      <CartesianGrid stroke="#cbd5e1" strokeOpacity={0.5} strokeDasharray="3 4" vertical={false}/>
      <XAxis dataKey="month" fontSize={11} minTickGap={18}/><YAxis width={51} fontSize={11} tickFormatter={value=>compact(value)}/>
      <Tooltip contentStyle={{color:'#172539',backgroundColor:'#fff'}} formatter={value=>exact(typeof value==='number'?value:undefined)}/>
      <Legend wrapperStyle={{fontSize:11,paddingTop:8}}/>
      {series.map((v,i)=><Line key={v.id} dataKey={'s'+i} name={v.label} stroke={colors[i%colors.length]} strokeWidth={2.6} dot={{r:3}} connectNulls={false} isAnimationActive={false}/>)}
    </LineChart>
  </ResponsiveContainer></div>;
}

function Delta({base,current,left,right}: {base?:number;current?:number;left:string;right:string}) {
  const {delta,pct}=compareAmounts(base,current);
  return <div className="mt-4 grid gap-2 sm:grid-cols-3">
    {[{label:left,value:exact(base)},{label:right,value:exact(current)},{label:'Selisih B − A',value:exact(delta)}].map((card,i)=>
      <div key={i} className={'min-w-0 rounded-xl border border-border p-3 '+(i===2?'bg-muted':'bg-background')}><p className="truncate text-xs text-muted-foreground" title={card.label}>{card.label}</p><p className="mt-1 break-words text-sm font-bold tabular-nums lg:text-base">{card.value}</p>{i===2&&pct!==undefined&&<p className="text-xs text-muted-foreground">{proportion.format(pct)} vs A</p>}</div>)}
  </div>;
}
function VarianceTable({data,left,right}: {data:ReturnType<typeof compareRows>;left:string;right:string}) {
  const [all,setAll]=useState(false);
  return <div className="mt-4">
    <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>Rincian menurut selisih terbesar · Rp miliar</span>{data.length>12&&<button type="button" className="font-semibold text-primary" onClick={()=>setAll(!all)}>{all?'Ringkas':'Lihat semua '+data.length}</button>}</div>
    <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full text-xs">
      <thead className="bg-primary text-primary-foreground"><tr><th scope="col" className="min-w-36 px-3 py-2 text-left">Rincian</th><th scope="col" className="px-3 py-2 text-right" title={left}>A</th><th scope="col" className="px-3 py-2 text-right" title={right}>B</th><th scope="col" className="whitespace-nowrap px-3 py-2 text-right">Selisih</th><th scope="col" className="px-3 py-2 text-right">%</th></tr></thead>
      <tbody>{(all?data:data.slice(0,12)).map(row=><tr key={row.id} className="border-b border-border last:border-b-0 hover:bg-muted/50">
        <th scope="row" className="px-3 py-2 text-left font-medium">{row.label}</th>
        {[row.base,row.current,row.delta].map((v,i)=><td key={i} title={exact(v)} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{compact(v)}</td>)}
        <td className="px-3 py-2 text-right tabular-nums">{row.pct===undefined?'—':proportion.format(row.pct)}</td>
      </tr>)}</tbody>
    </table></div>
  </div>;
}
type Props={report:PlantReport;catalog:string[];plant:string;account:string;onResetPlant:()=>void;tab:AnalysisTab;setTab:(tab:AnalysisTab)=>void};
export function PlantAnalysis({report,catalog,plant,account,onResetPlant,tab,setTab}:Props) {
  const [dimension,setDimension]=useState<CostDimension>('group'),[chosen,setChosen]=useState('');
  const [comparisonDimension,setComparisonDimension]=useState<CostDimension>('group');
  const groups=useMemo(()=>costSeries(report.rows,dimension),[report.rows,dimension]);
  const plants=useMemo(()=>costSeries(report.rows,'plant'),[report.rows]);
  const [plantA,setPlantA]=useState(plants[0]?.id??''),[plantB,setPlantB]=useState(plants[1]?.id??'');
  const options=[...new Set([...catalog,...report.periods.map(p=>p.period)])].sort();
  const last=report.periods.at(-1)?.period??options.at(-1)??'';
  const prior=report.periods.at(-2)?.period??options.filter(m=>m<last).at(-1)??'';
  const [pickedA,setPickedA]=useState(''),[pickedB,setPickedB]=useState('');
  const a=pickedA||prior,b=pickedB||last;
  const [extra,setExtra]=useState<Record<string,PlantReport>>({});
  const [fetchError,setFetchError]=useState('');
  const need=[a,b].filter(m=>m&&!report.months.includes(m)).join(',');
  useEffect(()=>{
    if(tab!=='periods'||!need)return;
    const controller=new AbortController();
    const load=need.split(',').map(async m=>{
      const query=new URLSearchParams({from:m,to:m,plant,account});
      const response=await fetch('/api/cost-structure/plant-cost?'+query,{signal:controller.signal});
      if(!response.ok)throw new Error('Gagal memuat salah satu periode.');
      return [m,await response.json()] as const;
    });
    Promise.all(load).then(pairs=>{if(!controller.signal.aborted){setExtra(old=>({...old,...Object.fromEntries(pairs)}));setFetchError('');}})
      .catch(e=>{if(!controller.signal.aborted)setFetchError(e.message);});
    return ()=>controller.abort();
  },[need,tab,plant,account]);
  const find=(m:string)=>report.months.includes(m)?report:extra[m];
  const pa=plants.find(p=>p.id===plantA),pb=plants.find(p=>p.id===plantB);
  const shared=commonPlantWindow(pa,pb,report.months);
  const compareDim=comparisonDimension==='plant'?'group':comparisonDimension;
  const trend=chosen?groups.filter(item=>item.id===chosen):groups.slice(0,4);
  const windowsA=find(a),windowsB=find(b);
  const menu=[{id:'trend',label:'Tren biaya',icon:ChartNoAxesCombined},{id:'plants',label:'Bandingkan plant',icon:Factory},{id:'periods',label:'Bandingkan periode',icon:ArrowLeftRight}] as const;
  const picker=(label:string,value:CostDimension,change:(v:CostDimension)=>void,includePlant=true)=><label className="block min-w-0 space-y-1 text-xs font-semibold">{label}<select aria-label={label} className={select} value={value} onChange={e=>change(e.target.value as CostDimension)}>{Object.entries(dimensions).filter(([key])=>includePlant||key!=='plant').map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>;
  const pickerPlant=(label:string,value:string,other:string,onChange:(x:string)=>void)=><label className="block min-w-0 space-y-1 text-xs font-semibold">{label}<select aria-label={label} className={select} value={value} onChange={e=>onChange(e.target.value)}>{plants.map(p=><option key={p.id} value={p.id} disabled={p.id===other}>{p.label}</option>)}</select></label>;
  const pickerMonth=(label:string,value:string,other:string,onChange:(x:string)=>void)=><label className="block min-w-0 space-y-1 text-xs font-semibold">{label}<select aria-label={label} className={select} value={value} onChange={e=>{setFetchError('');onChange(e.target.value);}}><option value="" disabled>Pilih periode</option>{options.map(m=><option key={m} value={m} disabled={m===other}>{month(m)}</option>)}</select></label>;
  return <section className={panel}>
    <p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">Analisis GHOPO · Company 7000</p>
    <h2 className="mt-1 text-xl font-bold tracking-tight">Tren dan perbandingan biaya</h2>
    <div className="my-4 flex flex-wrap gap-1.5 rounded-xl bg-muted p-1.5" aria-label="Mode analisis">
      {menu.map(({id,label,icon:Icon})=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>setTab(id)} className={'flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold sm:text-sm '+(tab===id?'bg-card text-primary shadow-sm':'text-muted-foreground hover:bg-card')}><Icon size={15}/>{label}</button>)}
    </div>
    {tab==='trend'&&<>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        {picker('Lihat tren menurut',dimension,x=>{setDimension(x);setChosen('');})}
        <label className="block min-w-0 space-y-1 text-xs font-semibold">Seri tren<select aria-label="Seri tren" className={select} value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">Maks. 4 terbesar pada filter aktif</option>{groups.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Rp miliar. Grafik mengikuti filter dan rentang di atas. Arahkan kursor ke titik untuk melihat rupiah penuh.</p>
      <Chart series={trend} months={report.months}/>
    </>}
    {tab==='plants'&&(plants.length<2?<div className="rounded-lg bg-muted p-4 text-sm">Perlu minimal dua plant pada filter aktif. {plant&&<button type="button" className="font-semibold text-primary" onClick={onResetPlant}>Tampilkan semua plant</button>}</div>:<>
      <div className="grid gap-3 sm:grid-cols-3">{pickerPlant('Plant A',plantA,plantB,setPlantA)}{pickerPlant('Plant B',plantB,plantA,setPlantB)}{picker('Rincian per',compareDim,setComparisonDimension,false)}</div>
      {pa&&pb&&<>
        <p className="mt-2 text-xs text-muted-foreground">Total dibandingkan pada bulan yang punya data di kedua plant ({shared.length} dari {report.months.length} bulan). Grafik tetap menampilkan seluruh rentang.</p>
        <Delta base={shared.length?shared.reduce((n,m)=>n+pa.monthly[m],0):undefined} current={shared.length?shared.reduce((n,m)=>n+pb.monthly[m],0):undefined} left={'A · '+pa.label} right={'B · '+pb.label}/>
        <Chart series={[pa,pb]} months={report.months}/>
        {shared.length>0&&<VarianceTable key={compareDim} left={pa.label} right={pb.label} data={compareRows(costSeries(limitCostWindow(report.rows.filter(r=>r.plant===plantA),shared),compareDim),costSeries(limitCostWindow(report.rows.filter(r=>r.plant===plantB),shared),compareDim))}/>}
      </>}
    </>)}
    {tab==='periods'&&<>
      <div className="grid gap-3 sm:grid-cols-3">{pickerMonth('Periode A',a,b,setPickedA)}{pickerMonth('Periode B',b,a,setPickedB)}{picker('Rincian per',comparisonDimension,setComparisonDimension)}</div>
      <p className="mt-2 text-xs text-muted-foreground">Pilih dua bulan closing, termasuk beda tahun jika datanya tersedia. Filter akun dan plant yang sama berlaku untuk keduanya.</p>
      {fetchError?<p role="alert" className="mt-3 text-sm text-red-700">{fetchError}</p>:!a||!b?<p className="mt-3 text-sm text-muted-foreground">Perlu dua bulan closing.</p>:!windowsA||!windowsB?<p role="status" className="mt-3 text-sm">Memuat periode pembanding…</p>:<>
        <Delta base={windowsA.monthly[a]} current={windowsB.monthly[b]} left={'A · '+month(a)} right={'B · '+month(b)}/>
        <VarianceTable key={comparisonDimension} left={month(a)} right={month(b)} data={compareRows(costSeries(limitCostWindow(windowsA.rows,[a]),comparisonDimension),costSeries(limitCostWindow(windowsB.rows,[b]),comparisonDimension),a,b)}/>
      </>}
    </>}
    <p className="mt-3 text-xs text-muted-foreground">Tanda — berarti tidak ada data atau persentase tidak dapat dihitung; bukan nol.</p>
  </section>;
}