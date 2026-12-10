'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Layers3 } from 'lucide-react';
import { sectionName } from '@/lib/cost-structure/plant-cost/groups';
import { summarizeGroups, type PlantReport } from '@/lib/cost-structure/plant-cost/report';

const exact=new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',minimumFractionDigits:0,maximumFractionDigits:2});
const compact=new Intl.NumberFormat('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2});
const percent=new Intl.NumberFormat('id-ID',{style:'percent',maximumFractionDigits:1});
const month=new Intl.DateTimeFormat('id-ID',{month:'short',year:'2-digit',timeZone:'UTC'});
const label=(m:string)=>month.format(new Date(m+'-01T00:00:00Z'));
const totalLabel=(n:number)=>'Rp '+compact.format(n/1e11)+' M';
const numeric='whitespace-nowrap px-3 py-2.5 text-right tabular-nums';
function Amount({value}: {value?:number}) {
  return value===undefined?<span className="text-muted-foreground" aria-label="Tidak ada data">—</span>:<span title={exact.format(value/100)}>{compact.format(value/1e11)}</span>;
}

export function CostBreakdown({report}: {report:PlantReport}) {
  const [open,setOpen]=useState(''), [account,setAccount]=useState('');
  const [showZero,setShowZero]=useState(false);
  const groups=summarizeGroups(report.rows);
  const latest=report.periods.at(-1)?.period;
  const previous=latest?report.months[report.months.indexOf(latest)-1]:undefined;
  const peak=Math.max(1,...groups.map(g=>Math.abs(g.total)));
  return <section className="min-w-0 rounded-2xl border border-border bg-card shadow-sm">
    <div className="border-b border-border p-4 sm:p-5">
      <p className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300"><Layers3 size={16}/> Komposisi biaya</p>
      <h2 className="text-xl font-bold tracking-tight">Biaya menurut jenis</h2>
      <p className="mt-1 text-sm text-muted-foreground">Pilih jenis biaya untuk melihat akun, lalu buka akun untuk membandingkan tren antar-plant. Pengelompokan mengikuti sheet GHOPO.</p>
    </div>
    {['VAR','FIXED',''].map(type=>{
      const subset=groups.filter(g=>g.costType===type);
      if(!subset.length)return null;
      return <div key={type} className="border-b border-border p-4 last:border-b-0 sm:p-5">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h3 className="font-bold">{sectionName(type)}</h3>
          <span className="whitespace-nowrap text-sm font-semibold tabular-nums">{totalLabel(subset.reduce((n,g)=>n+g.total,0))}</span>
        </div>
        <div className="hidden grid-cols-[minmax(15rem,1fr)_8rem_9rem_8rem] gap-3 bg-primary px-3 py-2 text-right text-xs font-bold text-primary-foreground sm:grid sm:rounded-t-lg">
          <span className="text-left">Jenis biaya</span><span>{latest?label(latest):'Bulan terakhir'}</span><span>Perubahan bulanan</span><span>Total periode</span>
        </div>
        {subset.map(group=>{
          const expanded=open===group.key;
          const last=latest?group.monthly[latest]:undefined, prior=previous?group.monthly[previous]:undefined;
          const diff=last!==undefined&&prior!==undefined ? last-prior : undefined;
          const visible=group.accounts.filter(a=>showZero||a.hasActivity);
          return <div key={group.key} className="border-b border-border">
            <button type="button" aria-expanded={expanded} onClick={()=>{setOpen(expanded?'':group.key);setAccount('');setShowZero(false);}} className={'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md px-3 py-3 text-left hover:bg-muted sm:grid-cols-[minmax(15rem,1fr)_8rem_9rem_8rem] sm:gap-3 '+(expanded?'bg-sky-50 dark:bg-sky-950/40':'')}>
              <span className="flex min-w-0 items-start gap-2">{expanded?<ChevronDown size={16} className="mt-0.5 shrink-0"/>:<ChevronRight size={16} className="mt-0.5 shrink-0"/>}<span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{group.name}</span>
                <span className="mt-1 block h-1 max-w-40 rounded-full bg-muted"><span className={'block h-full rounded-full '+(group.total<0?'bg-amber-500':'bg-sky-600')} style={{width:Math.abs(group.total)/peak*100+'%'}} /></span>
              </span></span>
              <span className="hidden text-right text-xs tabular-nums sm:block">{last===undefined?'—':totalLabel(last)}</span>
              <span className={'hidden text-right text-xs tabular-nums sm:block '+(diff&&diff>0?'text-rose-700 dark:text-rose-300':'text-muted-foreground')} title={diff===undefined?undefined:exact.format(diff/100)}>
                {diff===undefined?'—':(diff>0?'+':'')+totalLabel(diff)}{diff!==undefined&&prior!==undefined&&prior>0&&<span className="block">{diff>0?'+':''}{percent.format(diff/prior)}</span>}
              </span>
              <span title={exact.format(group.total/100)} className="whitespace-nowrap text-right text-sm font-bold tabular-nums">{totalLabel(group.total)}</span>
            </button>
            {expanded&&<div className="my-2 space-y-2 rounded-lg border border-border bg-muted/20 p-2 sm:p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
                <span>Tren akun · Rp miliar · Arahkan ke angka untuk rupiah penuh</span>
                {group.accounts.some(a=>!a.hasActivity)&&<label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={showZero} onChange={e=>setShowZero(e.target.checked)}/> Tampilkan akun tanpa aktivitas</label>}
              </div>
              {visible.length===0?<p className="px-1 py-2 text-sm">Tidak ada akun dengan nilai nonnol untuk pilihan ini.</p>:<div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-primary text-primary-foreground"><tr><th scope="col" className="sticky left-0 z-10 min-w-48 bg-primary px-3 py-2 text-left">Akun G/L</th>{report.months.map(m=><th scope="col" key={m} className={numeric}>{label(m)}</th>)}<th scope="col" className={numeric}>Total</th></tr></thead>
                  <tbody>{visible.map(a=><AccountRows key={a.account} item={a} months={report.months} expanded={account===a.account} onClick={()=>setAccount(account===a.account?'':a.account)}/>)}</tbody>
                </table>
              </div>}
            </div>}
          </div>;
        })}
      </div>;
    })}
    <p className="px-4 py-3 text-xs text-muted-foreground sm:px-5">M = miliar rupiah. Tanda — berarti data belum tersedia, bukan nol.</p>
  </section>;
}

function AccountRows({item,months,expanded,onClick}: {item:ReturnType<typeof summarizeGroups>[number]['accounts'][number]; months:string[]; expanded:boolean; onClick:()=>void}) {
  return <>
    <tr className="border-b border-border bg-card">
      <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2 text-left">
        <button className="flex w-full items-start gap-2 rounded-md text-left hover:text-primary" onClick={onClick} aria-expanded={expanded}>
          {expanded?<ChevronDown size={14} className="shrink-0"/>:<ChevronRight size={14} className="shrink-0"/>}
          <span><span className="block font-bold">{item.account}</span><span className="block font-normal text-muted-foreground">{item.accountName}</span></span>
        </button>
      </th>
      {months.map(m=><td className={numeric} key={m}><Amount value={item.monthly[m]}/></td>)}<td className={numeric+' font-bold'}><Amount value={item.total}/></td>
    </tr>
    {expanded&&item.plants.map(p=><tr key={p.plant} className="border-b border-border bg-muted">
      <th scope="row" className="sticky left-0 z-10 bg-muted py-2 pl-7 pr-3 text-left font-medium">{p.plant} · {p.plantName}</th>
      {months.map(m=><td className={numeric} key={m}><Amount value={p.monthly[m]}/></td>)}<td className={numeric+' font-semibold'}><Amount value={p.total}/></td>
    </tr>)}
  </>;
}