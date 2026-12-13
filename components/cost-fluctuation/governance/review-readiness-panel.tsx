'use client';

import { useCallback, useEffect, useState } from 'react';
import { governancePermissions } from '@/lib/cost-fluctuation/governance/presentation';
import { periodLabel } from '../analysis/formatting';

type Period={id:number;companyCode:string;fiscalYear:number;fiscalPeriod:number};
type ReviewSummary={
  ready:boolean;
  blockers:string[];
  comparisons:Array<{type:string;available:boolean;label:string}>;
  review?:{reviewStatus:string;note?:string|null}|null;
  metrics:{material:number;explained:number;notConfigured:number;notEvaluable:number};
};
const labels={material:'Jenis biaya material',explained:'Sudah dijelaskan',notConfigured:'Belum ada aturan',notEvaluable:'Belum bisa dinilai'} as const;
const blockerText=(code:string)=>({
  AVAILABLE:'Belum ada perbandingan yang lengkap.',
  NOT_CONFIGURED:'Ada pos yang belum memiliki aturan materialitas.',
  NOT_EVALUABLE:'Ada pos yang materialitasnya belum bisa dinilai.',
  FINALIZED:'Periode TB belum final.',
} as Record<string,string>)[code]??'Ada jenis biaya material yang belum memiliki penjelasan tersimpan.';
const field='rounded-md border bg-background px-3 py-2 text-sm';
const action='rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50';

export function ReviewReadinessPanel({periods,role,initialPeriodId,fixedContext=false}:{periods:Period[];role:string;initialPeriodId?:string;fixedContext?:boolean}) {
  const [periodId,setPeriodId]=useState(initialPeriodId??''),[summary,setSummary]=useState<ReviewSummary|null>(null),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[message,setMessage]=useState('');
  const canReview=governancePermissions(role).canReview;
  const load=useCallback(async(signal?:AbortSignal)=>{
    if(!periodId)return;
    setBusy(true);setMessage('');
    try {
      const response=await fetch(`/api/cost-fluctuation/review?periodId=${periodId}`,{signal});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??'Kesiapan periode belum bisa dibaca.');
      if(!signal?.aborted)setSummary(result);
    } catch(error) {
      if(!signal?.aborted){setSummary(null);setMessage(error instanceof Error?error.message:'Pemeriksaan gagal.');}
    } finally {if(!signal?.aborted)setBusy(false);}
  },[periodId]);
  useEffect(()=>{if(!fixedContext&&!initialPeriodId)return;const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[fixedContext,initialPeriodId,load]);
  async function complete(){
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/cost-fluctuation/review/complete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({periodId:Number(periodId),note})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??'Review belum bisa diselesaikan.');
      await load();setMessage('Review analitis selesai. Status TB tidak berubah.');
    } catch(error) {setMessage(error instanceof Error?error.message:'Review belum bisa diselesaikan.');}
    finally{setBusy(false);}
  }
  const completeStatus=summary?.review?.reviewStatus==='COMPLETED';
  return <div className="space-y-4">
    {!fixedContext&&<div className="flex flex-wrap gap-3 rounded-xl border bg-card p-4">
      <select className={field} aria-label="Periode final" value={periodId} onChange={e=>{setPeriodId(e.target.value);setSummary(null);}}><option value="">Pilih periode final</option>{periods.map(p=><option key={p.id} value={p.id}>{p.companyCode} · {periodLabel(p.fiscalYear,p.fiscalPeriod)}</option>)}</select>
      <button type="button" onClick={()=>void load()} disabled={!periodId||busy} className={action}>Periksa kesiapan</button>
    </div>}
    {busy&&!summary&&<p role="status" className="rounded-xl border bg-card p-4 text-sm">Memeriksa kesiapan review…</p>}
    {message&&<p role="status" className="rounded-xl border bg-card p-4 text-sm">{message}</p>}
    {fixedContext&&!summary&&!busy&&<button type="button" onClick={()=>void load()} className={action}>Coba lagi</button>}
    {summary&&<>
      <div className="grid gap-3 sm:grid-cols-3">{summary.comparisons.map(item=><div key={item.type} className="rounded-xl border bg-card p-4"><strong>{item.type}</strong><p className={`mt-1 text-sm ${item.available?'text-emerald-700':'text-muted-foreground'}`}>{item.available?'Tersedia':'Belum tersedia'}</p><p className="mt-1 text-xs text-muted-foreground">{item.label}</p></div>)}</div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{(Object.keys(labels) as Array<keyof typeof labels>).map(key=><div key={key} className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{labels[key]}</p><p className="mt-1 text-xl font-semibold tabular-nums">{summary.metrics[key]}</p></div>)}</div>
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="font-semibold">{completeStatus?'Review selesai':summary.ready?'Siap diselesaikan':'Belum bisa diselesaikan'}</h3>
        {!summary.ready&&<ul className="list-disc space-y-1 pl-5 text-sm">{[...new Set(summary.blockers.map(blockerText))].map(label=><li key={label}>{label}</li>)}</ul>}
        {canReview&&summary.ready&&!completeStatus&&<><label className="block text-sm">Catatan review (opsional)<textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={5000} className={`mt-1 block min-h-20 w-full ${field}`}/></label><button type="button" onClick={()=>void complete()} disabled={busy} className={action}>Selesaikan review analitis</button></>}
        {completeStatus&&summary.review?.note&&<p className="text-sm text-muted-foreground">{summary.review.note}</p>}
      </section>
    </>}
  </div>;
}
