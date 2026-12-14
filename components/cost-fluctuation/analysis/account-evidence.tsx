'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import { workspaceHref } from '@/lib/cost-fluctuation/ui/workspace';
import type { ComparisonType } from '@/lib/cost-fluctuation/analysis/types';
import { formatIdr, periodLabel } from './formatting';

type EvidenceRow = { id:number; fiscalYear:number; fiscalPeriod:number; version:number; periodId:number; side:string; source:{originalSheetName:string;sourceRowNumber:number;logicalSourceCode:string}|null; lineType:string; sourceAmount:string|null; adjustment:string; final:string };
export function AccountEvidence({ accountKey, periodId, comparison }: { accountKey:string;periodId:string;comparison:ComparisonType }) {
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[data,setData]=useState<{rows:EvidenceRow[];truncated:boolean}|null>(null);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  async function load() {
    request.current?.abort();
    const controller=new AbortController();
    request.current=controller;
    setLoading(true);setError('');
    try {
      const query=new URLSearchParams({periodId,comparison,key:accountKey});
      const response=await fetch('/api/cost-fluctuation/account-evidence?'+query,{cache:'no-store',signal:controller.signal});
      const result=await response.json();
      if(!response.ok||!Array.isArray(result.rows))throw new Error('Read failed');
      if(!controller.signal.aborted)setData(result);
    } catch {
      if(!controller.signal.aborted)setError('Coba lagi untuk akun dan periode yang sama.');
    } finally { if(!controller.signal.aborted)setLoading(false); }
  }
  return <section className="mt-4 rounded-xl border bg-card p-4">
    <h3 className="font-semibold">Rincian pembentuk akun</h3>
    <p className="mt-1 text-xs text-muted-foreground">Baris yang tersedia pada versi TB final. Hasil impor Desktop Agent dapat berupa ringkasan, bukan transaksi SAP individual.</p>
    {!data&&!loading&&!error&&<button type="button" onClick={()=>void load()} className="mt-3 min-h-11 rounded-md border px-3 py-2 text-sm font-semibold hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary">Tampilkan rincian pembentuk</button>}
    {loading&&<WorkspaceFeedback kind="loading" title="Memuat rincian pembentuk…" className="mt-3"/>}
    {error&&<WorkspaceFeedback kind="error" title="Rincian pembentuk gagal dimuat" description={error} className="mt-3" action={{label:'Coba lagi',onClick:()=>void load()}}/>}
    {data&&<ul className="mt-3 divide-y">{data.rows.map(row=><li key={row.id} className="space-y-1 py-3 text-sm">
      <Link prefetch={false} href={workspaceHref('/cost-structure/upload',{periodId:row.periodId,comparison},{view:'period'})} className="font-semibold text-primary hover:underline">{row.side==='current'?'Periode dipilih':'Pembanding'} · {periodLabel(row.fiscalYear,row.fiscalPeriod)} · v{row.version}</Link>
      <p className="text-xs text-muted-foreground">{row.source?`${row.source.originalSheetName} · baris ${row.source.sourceRowNumber}`:'Ringkasan TB · baris dokumen tidak tersimpan'}</p>
      <p className="tabular-nums">Sumber {formatIdr(row.sourceAmount)} · Penyesuaian {formatIdr(row.adjustment)} · <strong>Final {formatIdr(row.final)}</strong></p>
    </li>)}</ul>}
    {data&&!data.rows.length&&<p className="mt-2 text-sm text-muted-foreground">Tidak ada baris sumber tersimpan untuk akun ini.</p>}
    {data?.truncated&&<p className="mt-2 text-xs text-muted-foreground">Menampilkan 100 baris pertama. Buka arsip TB untuk melihat dokumen lengkap.</p>}
  </section>;
}
