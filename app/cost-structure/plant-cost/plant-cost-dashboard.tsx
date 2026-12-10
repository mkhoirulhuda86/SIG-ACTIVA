'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowDownToLine, CalendarDays, ChartNoAxesCombined, Factory, FileCheck2, Layers3, UploadCloud } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { periodRange, type PlantReport } from '@/lib/cost-structure/plant-cost/report';

const endpoint = '/api/cost-structure/plant-cost';
const money = (cents?: number) => cents == null ? '—' : 'Rp ' + new Intl.NumberFormat('id-ID',{maximumFractionDigits:2}).format(cents/100);
const compact = (cents?: number) => cents == null ? '—' : 'Rp ' + new Intl.NumberFormat('id-ID',{maximumFractionDigits:2}).format(cents/1e11) + ' M';
const monthName = (period: string, year = false) => new Intl.DateTimeFormat('id-ID',{month:'short',...(year ? {year:'numeric'} : {}),timeZone:'UTC'}).format(new Date(period+'-01T00:00:00Z'));
const textInput = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary';
const panel = 'min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5';
const action = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50';
type Preview = {hash:string; period:string; source:string; sheet:string; totalCents:number; plantCount:number; accountCount:number; blankCells:number};

async function responseJson(response: Response) {
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new Error(value?.error ?? 'Permintaan tidak dapat diproses.');
  return value;
}

function Publish({onDone}: {onDone:(period:string)=>void}) {
  const [period,setPeriod] = useState('');
  const [file,setFile] = useState<File | null>(null);
  const [preview,setPreview] = useState<Preview | null>(null);
  const [confirmed,setConfirmed] = useState(false);
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  async function submit(event:FormEvent, publish=false) {
    event.preventDefault();
    if (!file || !period || (publish && (!preview || !confirmed))) return;
    const form = new FormData();
    form.set('file',file); form.set('period',period);
    if (publish && preview) { form.set('confirmHash',preview.hash); form.set('final','yes'); }
    setBusy(true); setMessage('');
    try {
      const result = await responseJson(await fetch(endpoint+'/publish',{method:'POST',body:form}));
      if(result.status === 'preview') setPreview(result);
      else {setPreview(null); setConfirmed(false); setMessage(result.status === 'existing' ? 'File ini sudah diterbitkan untuk periode tersebut.' : 'Closing berhasil diterbitkan.'); onDone(period);}
    } catch(error) {setMessage(error instanceof Error ? error.message : 'Unggah gagal.');}
    finally {setBusy(false);}
  }
  return <details className={panel}>
    <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold"><UploadCloud size={18}/> Tambahkan data closing</summary>
    <p className="mt-2 text-sm text-muted-foreground">Gunakan kertas kerja GHOPO final yang sudah dihitung dan disimpan. Pilih satu bulan. Data yang sudah terbit tidak ditimpa.</p>
    <form onSubmit={e=>void submit(e)} className="mt-3 grid items-end gap-3 sm:grid-cols-[10rem_1fr_auto]">
      <label className="space-y-1 text-xs font-medium">Bulan closing<input aria-label="Bulan closing" className={textInput} type="month" required value={period} disabled={busy} onChange={e=>{setPeriod(e.target.value);setPreview(null);setConfirmed(false);setMessage('');}} /></label>
      <label className="space-y-1 text-xs font-medium">Workbook .xlsx<input aria-label="Workbook closing" className={textInput+' py-2'} type="file" accept=".xlsx" required disabled={busy} onChange={e=>{setFile(e.target.files?.[0]??null);setPreview(null);setConfirmed(false);setMessage('');}} /></label>
      <button className={action} disabled={busy || !file || !period}>Pratinjau</button>
    </form>
    {preview && <form className="mt-4 space-y-3 rounded-xl border border-border bg-muted/30 p-4 text-sm" onSubmit={e=>void submit(e,true)}>
      <p><strong>{monthName(preview.period,true)}</strong> · {preview.plantCount} plant · {preview.accountCount} akun · <strong>{money(preview.totalCents)}</strong></p>
      <p className="break-words text-muted-foreground">{preview.source} / {preview.sheet}. {preview.blankCells} sel kosong tetap kosong.</p>
      <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Saya sudah mencocokkan pratinjau dengan hasil closing final.</label>
      <button className={action} disabled={!confirmed || busy}><FileCheck2 size={16}/> Terbitkan periode</button>
    </form>}
    {message && <p className="mt-3 text-sm" role="status">{message}</p>}
  </details>;
}

export default function PlantCostDashboard({canPublish,demo}: {canPublish:boolean;demo:boolean}) {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [periods,setPeriods] = useState<string[]>([]);
  const [mode,setMode] = useState<'year'|'custom'>('year');
  const [start,setStart] = useState(year+'-01'), [end,setEnd] = useState(year+'-12');
  const [plant,setPlant] = useState(''), [account,setAccount] = useState('');
  const [report,setReport] = useState<PlantReport | null>(null);
  const [error,setError] = useState(''), [loading,setLoading] = useState(true);
  const [downloadState,setDownloadState] = useState<'idle'|'busy'>('idle');
  const [revision,setRevision] = useState(0), [page,setPage] = useState(0);
  const from=mode==='year'?year+'-01':start, to=mode==='year'?year+'-12':end;
  const query = new URLSearchParams({from,to,...(plant?{plant}:{}),...(account?{account}:{})}).toString();
  const [applied,setApplied] = useState('');
  let rangeError = '';
  try {periodRange(from,to);} catch(error) {rangeError=(error as Error).message;}
  useEffect(()=>{
    const ac=new AbortController();
    fetch(endpoint+'?catalog=1',{signal:ac.signal}).then(responseJson).then(result=>{
      setPeriods(result.periods);
      if(result.periods.length) setYear(result.periods[0].slice(0,4));
    }).catch(()=>{});
    return ()=>ac.abort();
  },[]);
  useEffect(()=>{
    if(rangeError) return;
    const ac=new AbortController();
    fetch(endpoint+'?'+query,{signal:ac.signal}).then(responseJson).then(value=>{
      if(!ac.signal.aborted) {setReport(value);setError('');setApplied(query);setLoading(false);}
    }).catch(e=>{if(!ac.signal.aborted){setError(e.message);setApplied(query);setLoading(false);}});
    return ()=>ac.abort();
  },[query,rangeError,revision]);
  const ready=report && applied===query && !rangeError && !error && !loading ? report : null;
  const years=[...new Set([...periods.map(x=>x.slice(0,4)),year])].sort().reverse();
  const chart=ready?.months.map(month=>({month, label:monthName(month, mode==='custom'), amount:ready.monthly[month] ?? null})) ?? [];
  const last=ready?.periods.at(-1)?.period;
  const lastIx=last ? (ready?.months.indexOf(last) ?? -1) : -1;
  const latest=last ? ready?.monthly[last] : undefined;
  const prior=lastIx>0 ? ready?.monthly[ready.months[lastIx-1]] : undefined;
  const delta=latest!=null && prior!=null ? latest-prior : undefined;
  const strength = Math.max(1,...(ready?.byPlant.flatMap(x=>Object.values(x.monthly).map(Math.abs)) ?? []));
  function selectPlant(v:string) {setPlant(v);setPage(0);}
  function clearFilters() {setPlant('');setAccount('');setPage(0);}
  async function download() {
    setDownloadState('busy');
    try {
      const response=await fetch(endpoint+'?'+query+'&format=xlsx');
      if(!response.ok) await responseJson(response);
      const link=document.createElement('a');
      const url=URL.createObjectURL(await response.blob());
      link.href=url;link.download='Biaya_Per_Plant_7000_'+from+'_'+to+'.xlsx';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(e) {setError(e instanceof Error ? e.message : 'Unduhan gagal.');}
    finally {setDownloadState('idle');}
  }
  return <div className="mx-auto max-w-[1520px] space-y-5">
    {demo && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><strong>Preview · Data simulasi.</strong> Data closing dan database production tidak digunakan pada halaman ini.</p>}
    <div data-cost-motion className="rounded-3xl border border-border bg-gradient-to-br from-slate-950 via-slate-900 to-[#143448] p-5 text-white sm:p-7">
      <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[.18em] text-cyan-300"><Layers3 size={16}/> Cost Accounting · Company 7000</p>
      <div className="flex flex-wrap items-end justify-between gap-4"><div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Biaya per Plant</h1>
        <p className="mt-2 max-w-xl text-sm text-slate-200">Pantau tren bulanan, bandingkan plant, dan telusuri akun pembentuk biaya dari hasil closing GHOPO.</p>
      </div><button onClick={()=>void download()} disabled={!ready?.rows.length || downloadState==='busy'} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-bold text-slate-900 disabled:opacity-50"><ArrowDownToLine size={17}/>{downloadState==='busy'?'Menyiapkan Excel…':'Unduh Excel'}</button></div>
    </div>
    <div data-cost-motion className={panel}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 font-semibold"><CalendarDays size={16}/> Periode & filter</h2><button onClick={clearFilters} className="text-sm font-semibold text-primary">Reset plant & akun</button></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[.9fr_1.4fr_1fr_1.5fr]">
        <label className="space-y-1 text-xs font-medium">Tampilan<select value={mode} onChange={e=>{const next=e.target.value as typeof mode;setStart(from);setEnd(to);setMode(next);setPage(0);}} className={textInput}><option value="year">Satu tahun</option><option value="custom">Pilih periode</option></select></label>
        {mode==='year' ? <label className="space-y-1 text-xs font-medium">Tahun<select value={year} onChange={e=>{setYear(e.target.value);setPage(0);}} className={textInput}>{years.map(y=><option key={y}>{y}</option>)}</select></label> : <div className="grid grid-cols-2 gap-2"><label className="space-y-1 text-xs font-medium">Mulai<input value={start} onChange={e=>{setStart(e.target.value);setPage(0);}} type="month" className={textInput} /></label><label className="space-y-1 text-xs font-medium">Sampai<input value={end} onChange={e=>{setEnd(e.target.value);setPage(0);}} type="month" className={textInput}/></label></div>}
        <label className="space-y-1 text-xs font-medium">Plant<select value={plant} onChange={e=>selectPlant(e.target.value)} className={textInput}><option value="">Semua plant</option>{plant&&!report?.plants.some(x=>x.code===plant)&&<option>{plant}</option>}{report?.plants.map(x=><option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select></label>
        <label className="space-y-1 text-xs font-medium">Akun G/L<select value={account} onChange={e=>{setAccount(e.target.value);setPage(0);}} className={textInput}><option value="">Semua akun</option>{account&&!report?.accounts.some(x=>x.code===account)&&<option>{account}</option>}{report?.accounts.map(x=><option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select></label>
      </div>
    </div>
    {rangeError || (applied===query && error) ? <div role="alert" className={panel}>{rangeError || error}{!rangeError && <button className="ml-3 text-sm font-semibold text-primary" onClick={()=>{setError('');setApplied('');setRevision(x=>x+1);}}>Coba lagi</button>}</div> : !ready ? <div role="status" className={panel}>Memuat biaya per plant…</div> : !ready.rows.length ? <div className={panel}><h2 className="font-semibold">{ready.periods.length?'Tidak ada rincian untuk filter ini':'Belum ada closing yang diterbitkan'}</h2><p className="mt-1 text-sm text-muted-foreground">Periode tanpa data tidak dianggap nol. {ready.periods.length?'Coba filter yang berbeda.':'Dashboard akan terisi setelah data closing final diterbitkan.'}</p></div> : <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {label:'Total periode terpilih',value:compact(ready.total),hint:money(ready.total),Icon:ChartNoAxesCombined},
          {label:'Bulan terakhir terbit',value:compact(latest),hint:last?monthName(last,true):'Belum tersedia',Icon:CalendarDays},
          {label:'Perubahan bulanan',value:delta==null?'—':(delta>0?'+':'')+compact(delta),hint:typeof prior==='number'&&prior>0&&delta!=null ? new Intl.NumberFormat('id-ID',{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'}).format(delta/prior)+' vs bulan sebelumnya':'Persentase tidak tersedia',Icon:Activity},
          {label:'Cakupan closing',value:ready.periods.length+' / '+ready.months.length,hint:ready.byPlant.length+' plant pada filter aktif',Icon:Factory},
        ].map(({label,value,hint,Icon})=><div key={label} className={panel}><p className="flex items-center gap-2 text-sm text-muted-foreground"><Icon size={17} className="text-sky-600"/>{label}</p><p className="mt-2 text-2xl font-bold tabular-nums text-foreground">{value}</p><p className="mt-1 text-xs text-muted-foreground">{hint}</p></div>)}
      </div>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[1.85fr_1fr]">
        <section className={panel}><h2 className="font-bold">Tren biaya bulanan</h2><p className="text-sm text-muted-foreground">Biaya aktual berdasarkan filter aktif · Rp miliar</p>
          <div className="mt-4 h-64 w-full min-w-0" aria-label="Grafik tren biaya bulanan"><ResponsiveContainer width="100%" height="100%"><LineChart data={chart} margin={{left:0,right:20,top:10,bottom:0}}>
            <CartesianGrid strokeDasharray="3 4" vertical={false} stroke="currentColor" className="text-slate-300/50"/><XAxis dataKey="label" fontSize={11} axisLine={false} tickLine={false}/><YAxis fontSize={11} axisLine={false} tickLine={false} tickFormatter={(n:number)=>String(Math.round(n/1e11*10)/10)}/>
            <Tooltip labelStyle={{color:'#0f172a'}} formatter={(value)=>[money(typeof value==='number'?value:undefined),'Biaya']}/><Line dataKey="amount" type="linear" stroke="#1484a1" strokeWidth={3} dot={{r:3}} activeDot={{r:6}} connectNulls={false} isAnimationActive={false}/>
          </LineChart></ResponsiveContainer></div>
        </section>
        <section className={panel}><h2 className="font-bold">Plant dengan biaya terbesar</h2><p className="mb-4 text-sm text-muted-foreground">Klik plant untuk memfokuskan laporan.</p><ul className="space-y-3">{ready.byPlant.slice(0,6).map(p=><li key={p.plant}><button className="block w-full rounded-lg text-left hover:bg-muted/60" onClick={()=>selectPlant(plant===p.plant?'':p.plant)}><span className="flex justify-between gap-2 text-xs"><span className="truncate font-medium">{p.plant} · {p.plantName}</span><span className="shrink-0 tabular-nums">{compact(p.total)}</span></span><span className="mt-1 block h-2 rounded-full bg-muted"><span className={'block h-full rounded-full '+(p.total<0?'bg-amber-500':'bg-sky-600')} style={{width:Math.max(0,Math.abs(p.total)/Math.max(1,...ready.byPlant.map(x=>Math.abs(x.total)))*100)+'%'}}/></span></button></li>)}</ul></section>
      </div>
      <section className={panel}><h2 className="font-bold">Peta biaya per plant</h2><p className="text-sm text-muted-foreground">Semakin pekat, semakin besar nominal. Oranye menandai nilai negatif. Pilih sel untuk melihat rinciannya.</p><div className="mt-3 overflow-x-auto"><table className="w-full whitespace-nowrap text-xs"><thead className="bg-primary text-primary-foreground"><tr><th className="px-2 py-2 text-left">Plant</th>{ready.months.map(m=><th key={m} className="px-2 py-2 text-center">{monthName(m,mode==='custom')}</th>)}</tr></thead><tbody>{ready.byPlant.map(p=><tr key={p.plant} className="border-b border-border"><th scope="row" className="px-2 py-2 text-left font-medium">{p.plant} · {p.plantName}</th>{ready.months.map(m=>{const value=p.monthly[m];return <td key={m} className="px-1 py-1 text-center">{value===undefined?'—':<button className={'w-full rounded px-2 py-1 font-medium '+(value===0?'bg-muted text-foreground':'text-slate-950')} title={money(value)} aria-label={p.plant+' '+monthName(m,true)+' '+money(value)} style={value===0?undefined:{backgroundColor:'rgba('+(value<0?'251, 146, 60':'56, 189, 248')+', '+(0.18+Math.abs(value)/strength*0.65)+')'}} onClick={()=>{setMode('custom');setStart(m);setEnd(m);selectPlant(p.plant);}}>{compact(value)}</button>}</td>;})}</tr>)}</tbody></table></div></section>
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-bold">Rincian akun × plant</h2><p className="text-sm text-muted-foreground">Rupiah penuh · {ready.rows.length.toLocaleString('id-ID')} kombinasi · — berarti tidak ada nilai</p></div><div className="flex items-center gap-2 text-sm"><button className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={page<=0} onClick={()=>setPage(p=>p-1)}>Sebelumnya</button><span>{page+1}/{Math.ceil(ready.rows.length/20)}</span><button className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={(page+1)*20>=ready.rows.length} onClick={()=>setPage(p=>p+1)}>Berikutnya</button></div></div>
        <div className="mt-3 overflow-x-auto"><table className="w-full whitespace-nowrap text-xs"><thead className="bg-primary text-primary-foreground"><tr><th className="px-3 py-2 text-left">Akun</th><th className="px-3 py-2 text-left">Plant</th>{ready.months.map(m=><th className="px-3 py-2 text-right" key={m}>{monthName(m,mode==='custom')}</th>)}<th className="px-3 py-2 text-right">Total</th></tr></thead>
          <tbody>{ready.rows.slice(page*20,(page+1)*20).map(row=><tr key={row.account+':'+row.plant} className="border-b border-border hover:bg-muted/50"><th scope="row" className="max-w-72 truncate px-3 py-2 text-left font-medium" title={row.accountName}>{row.account} · {row.accountName}</th><td className="px-3 py-2">{row.plant}</td>{ready.months.map(m=><td key={m} className="px-3 py-2 text-right tabular-nums">{money(row.monthly[m])}</td>)}<td className="px-3 py-2 text-right font-semibold tabular-nums">{money(row.total)}</td></tr>)}</tbody></table></div>
      </section>
    </>}
    {canPublish && !demo && <Publish onDone={p=>{setPeriods(previous=>[...new Set([...previous,p])]);setYear(p.slice(0,4));setMode('year');setRevision(x=>x+1);clearFilters();}}/>}
  </div>;
}