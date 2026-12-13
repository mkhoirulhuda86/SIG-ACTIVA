'use client';
import { useEffect, useRef, useState } from 'react';
import { MessageSquare, Pencil, Loader2, X } from 'lucide-react';
import ChartMonthTarget from './ChartMonthTarget';
import { fmt, months, delta, pct, type HppRow } from './model';
import { monthRevision, needsReview, type HppExplanation, type PeriodRevision } from '@/lib/hpp/explanations';

import { chartSeriesColors } from '@/lib/ui/financial-chart-palette';

const series=chartSeriesColors();
const button='inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 py-2 text-xs font-semibold transition-colors hover:bg-muted disabled:opacity-50';
const blue=series[0];
export default function CogmExplanationChart({row,year,current,base,enabled,periods}:{row:HppRow;year:number|null;current:number;base:number;enabled:boolean;periods:PeriodRevision[]}) {
  const [notes,setNotes]=useState<HppExplanation[]>([]);
  const [canEdit,setCanEdit]=useState(false);
  const [loading,setLoading]=useState(enabled);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [hover,setHover]=useState<number|null>(null);
  const [lastMonth,setLastMonth]=useState<number|null>(null);
  const [readMonth,setReadMonth]=useState<number|null>(null);
  const reader=useRef<HTMLDialogElement>(null);
  const [editMonth,setEditMonth]=useState(current);
  const [draft,setDraft]=useState('');
  const [saving,setSaving]=useState(false);
  const [saveError,setSaveError]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  useEffect(()=>{
    if(!enabled||year===null)return;
    const controller=new AbortController();
    const query=new URLSearchParams({year:String(year),code:row.code,plant:row.plant});
    void fetch('/api/hpp/explanations?'+query,{signal:controller.signal,cache:'no-store'}).then(async r=>{
      const body=await r.json();if(!r.ok)throw new Error(body.error||'Gagal memuat penjelasan.');
      if(!controller.signal.aborted){setNotes(body.notes);setCanEdit(body.canEdit===true);setError('');}
    }).catch(e=>{if(!controller.signal.aborted){setError(e.message);setCanEdit(false);}}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[enabled,year,row.code,row.plant,retry]);
  const values=row.c;
  const valid=values.filter((v):v is number=>v!==null);
  const getNote=(i:number)=>notes.find(n=>n.fiscalPeriod===i+1);
  const available=(i:number)=>values[i]!==null&&monthRevision(periods,i+1)!==null;
  const editable=canEdit&&!loading&&!error&&enabled;
  const chosen=hover??lastMonth??current;
  const first=Array.from({length:12},(_,i)=>i).find(available);
  function changeMonth(i:number){setEditMonth(i);setDraft(getNote(i)?.explanation??'');setSaveError('');}
  function highlight(i:number){setHover(i);setLastMonth(i);}
  function openReader(i:number){setReadMonth(i);reader.current?.showModal();}
  function openEditor(i:number){if(!editable||!available(i))return;changeMonth(i);dialog.current?.showModal();}
  async function save(){
    if(saving||!editable||!available(editMonth)||!draft.trim())return;
    setSaving(true);setSaveError('');
    try{
      const r=await fetch('/api/hpp/explanations',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        fiscalYear:year,materialCode:row.code,plant:row.plant,fiscalPeriod:editMonth+1,explanation:draft,
        currentRevision:monthRevision(periods,editMonth+1),previousRevision:monthRevision(periods,editMonth),revision:getNote(editMonth)?.revision??0
      })});
      const body=await r.json();if(!r.ok)throw new Error(body.error||'Gagal menyimpan penjelasan.');
      if(active.current){setNotes(old=>[...old.filter(n=>n.fiscalPeriod!==body.note.fiscalPeriod),body.note]);highlight(editMonth);dialog.current?.close();}
    }catch(e){if(active.current)setSaveError(e instanceof Error?e.message:'Gagal menyimpan penjelasan.');}
    finally{if(active.current)setSaving(false);}
  }
  const W=600,H=245,L=84,R=16,T=19,B=32;
  let max=valid.length?Math.max(...valid):1,min=valid.length?Math.min(...valid):0;
  const pad=(max-min)*.12||Math.max(Math.abs(max)*.1,1);
  min=min>=0?Math.max(0,min-pad):min-pad;max+=pad;
  const x=(i:number)=>L+i*(W-L-R)/11,y=(v:number)=>T+(max-v)/(max-min)*(H-T-B);
  const selected=hover===null?undefined:getNote(hover);
  return <div data-testid="hpp-cogm-chart" className="min-w-0 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h4 className="font-semibold">COGM per unit</h4><p className="text-[11px] leading-relaxed text-muted-foreground">Nilai asli sumber · titik kosong tidak diinterpolasi</p></div>
      {editable&&first!==undefined&&<button type="button" className={button} onClick={()=>openEditor(available(chosen)?chosen:first)}><Pencil size={13}/>Input Penjelasan</button>}
    </div>
    {loading&&<p role="status" className="flex items-center gap-1 text-[11px] text-muted-foreground"><Loader2 size={12} className="animate-spin"/>Memuat penjelasan…</p>}
    {error&&<div className="flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">{error}<button className={button} onClick={()=>{setLoading(true);setError('');setRetry(v=>v+1);}}>Coba lagi</button></div>}
    {!enabled&&<p className="text-[11px] text-muted-foreground">Penjelasan tersedia pada data database SIG Activa, bukan snapshot lokal.</p>}
    {valid.length===0?<p className="py-8 text-center text-xs text-muted-foreground">Tidak ada observasi.</p>:<div className="relative" onPointerLeave={event=>{if(event.pointerType!=='touch')setHover(null);}}>
      <svg viewBox={'0 0 '+W+' '+H} className="h-auto w-full" role="group" aria-label="COGM per bulan, pilih bulan untuk membaca penjelasan">
        {Array.from({length:5},(_,i)=>{const v=min+(max-min)*i/4;return <g key={i}><line x1={L} x2={W-R} y1={y(v)} y2={y(v)} stroke="#e0e8ee"/><text x={L-8} y={y(v)+4} textAnchor="end" fill="#687c8b" fontSize="11">{fmt(v)}</text></g>;})}
        <rect x={x(current)-10} y={T} width="20" height={H-B-T} fill="#dcebf3" opacity=".7"/>
        {current!==base&&<line x1={x(base)} x2={x(base)} y1={T} y2={H-B} stroke="#9baeba" strokeDasharray="4 4"/>}
        {hover!==null&&<line x1={x(hover)} x2={x(hover)} y1={T} y2={H-B} stroke={blue} strokeDasharray="3 3"/>}
        {months.map((m,i)=>{const v=values[i],prev=values[i-1],n=getNote(i);return <g key={m}>
          <text x={x(i)} y={H-10} textAnchor="middle" fontSize="11" fill="#687c8b" fontWeight={i===current||i===hover?700:400}>{m}</text>
          {v!==null&&<>{i>0&&prev!==null&&<line x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(v)} stroke={blue} strokeWidth="2.3"/>}<circle cx={x(i)} cy={y(v)} r={i===current||i===hover?5:3.5} fill={blue} stroke="white" strokeWidth="1.4"/>
          {n&&<g transform={'translate('+(x(i)-5)+','+Math.max(2,y(v)-18)+')'}><path d="M0 0h10v7H5l-3 3V7H0z" fill={needsReview(n,periods)?series[3]:blue}/></g>}</>}
        </g>;})}
        {months.map((m,i)=><ChartMonthTarget key={m} center={x(i)} top={T} hitWidth={(W-L-R)/11} hitHeight={H-T} labelBaseline={H-10} aria-label={m+' '+year+' COGM '+fmt(values[i],2)+', Delivery quantity '+fmt(row.q[i],3)+(getNote(i)?', '+getNote(i)!.explanation:'')} onPointerEnter={()=>highlight(i)} onFocus={()=>highlight(i)} onBlur={()=>setHover(null)} onClick={e=>{highlight(i);if(e.detail===0||window.matchMedia('(hover: hover) and (pointer: fine)').matches){if(editable&&available(i))openEditor(i);else if(getNote(i))openReader(i);}}} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();highlight(i);if(editable&&available(i))openEditor(i);else if(getNote(i))openReader(i);}if(e.key==='Escape')setHover(null);}}/>)}
      </svg>
      {hover!==null&&<div role="tooltip" className="pointer-events-none absolute z-10 w-[min(18rem,85%)] rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-lg" style={{top:0,left:hover<6?'auto':0,right:hover<6?0:'auto'}}>
        <div className="flex items-center justify-between gap-2 text-xs font-semibold"><span>{months[hover]} {year}</span><span style={{color:hover>0&&(delta(row,hover,hover-1)??0)>0?'#ba4d43':'#167c75'}}>{hover>0?pct(delta(row,hover,hover-1)):'—'}</span></div>
        <p className="mt-1 text-xs">COGM: <b>{fmt(values[hover],2)}</b>{hover>0?' · vs '+months[hover-1]+' '+fmt(values[hover-1],2):''}</p>
        <p className="mt-1 text-xs">Delivery quantity: <b>{fmt(row.q[hover],3)}</b>{hover>0?' · vs '+months[hover-1]+' '+fmt(row.q[hover-1],3):''}</p>
        <div className="mt-2 border-t border-border pt-2 text-xs"><div className="flex items-center gap-1 font-semibold"><MessageSquare size={12}/>Penjelasan fluktuasi</div>
          {selected&&needsReview(selected,periods)&&<p className="mt-1 font-semibold text-amber-700">Perlu review · versi data berubah</p>}
          <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">{loading?'Memuat…':error?'Penjelasan tidak dapat dimuat.':(selected?(selected.explanation.length>300?selected.explanation.slice(0,300)+'…':selected.explanation):undefined)??(enabled?'Belum ada penjelasan.':'Snapshot lokal.')}</p>
        </div>
      </div>}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[11px] text-muted-foreground">Hover atau tap bulan untuk membaca. {editable?'Klik pada desktop untuk input/edit. ':''}Ikon komentar menandai bulan yang memiliki penjelasan.</p>{getNote(chosen)&&<button type="button" className={button} onClick={()=>openReader(chosen)}><MessageSquare size={13}/>Baca lengkap · {months[chosen]}</button>}</div>
    <dialog ref={reader} aria-labelledby="hpp-explanation-reader" className="fixed inset-0 m-auto w-[min(92vw,32rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-background p-5 text-foreground shadow-xl backdrop:bg-black/50"><div className="flex items-start justify-between gap-2"><h3 id="hpp-explanation-reader" className="font-semibold">Penjelasan {readMonth!==null?months[readMonth]:''} {year}</h3><button type="button" aria-label="Tutup" onClick={()=>reader.current?.close()}><X size={18}/></button></div><p className="mt-1 text-xs text-muted-foreground">{row.code} · Plant {row.plant}</p>{readMonth!==null&&getNote(readMonth)&&needsReview(getNote(readMonth)!,periods)&&<p className="mt-2 text-xs text-amber-700">Perlu review · versi data berubah</p>}<p className="mt-3 whitespace-pre-wrap break-words text-sm">{readMonth!==null?getNote(readMonth)?.explanation:''}</p><div className="mt-4 flex justify-end"><button type="button" className={button} onClick={()=>reader.current?.close()}>Tutup</button></div></dialog>
    <dialog ref={dialog} aria-labelledby="hpp-explanation-title" className="fixed inset-0 m-auto w-[min(92vw,32rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50" onCancel={e=>{if(saving)e.preventDefault();}}>
      <form onSubmit={e=>{e.preventDefault();void save();}} className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-2"><div><h3 id="hpp-explanation-title" className="font-semibold">Penjelasan Fluktuasi HPP</h3><p className="text-xs text-muted-foreground">{row.name} · {row.code} · Plant {row.plant}</p></div><button type="button" aria-label="Tutup" disabled={saving} onClick={()=>dialog.current?.close()}><X size={18}/></button></div>
        <label className="block text-xs font-semibold">Periode<select className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2" value={editMonth} disabled={saving} onChange={e=>changeMonth(Number(e.target.value))}>{months.map((m,i)=><option key={m} value={i} disabled={!available(i)}>{m} {year}{getNote(i)?' · sudah diisi':''}</option>)}</select></label>
        <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs"><div>COGM sebelumnya<strong className="block">{editMonth>0?fmt(values[editMonth-1],2):'—'}</strong></div><div>COGM periode<strong className="block">{fmt(values[editMonth],2)}</strong></div><div>MoM<strong className="block">{editMonth>0?pct(delta(row,editMonth,editMonth-1)):'—'}</strong></div></div>
        {getNote(editMonth)&&needsReview(getNote(editMonth)!,periods)&&<p className="text-xs text-amber-700">Versi data telah berubah. Review alasan sebelum menyimpan kembali.</p>}
        <label className="block text-xs font-semibold">Penjelasan kenaikan / penurunan<textarea required maxLength={4000} rows={5} value={draft} disabled={saving} onChange={e=>setDraft(e.target.value)} className="mt-1 w-full resize-y rounded-md border border-border bg-background p-2 text-sm font-normal" placeholder="Jelaskan penyebab perubahan COGM..."/></label>
        <p className="text-right text-xs text-muted-foreground">{draft.length}/4000</p>
        {saveError&&<p role="alert" className="text-xs text-destructive">{saveError}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={saving} onClick={()=>dialog.current?.close()}>Batal</button><button type="submit" className="rounded-md bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50" disabled={saving||!draft.trim()}>{saving?'Menyimpan…':'Simpan penjelasan'}</button></div>
      </form>
    </dialog>
  </div>;
}
