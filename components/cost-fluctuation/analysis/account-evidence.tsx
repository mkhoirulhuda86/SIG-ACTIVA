'use client';

import Link from 'next/link';
import { useState } from 'react';
import { workspaceHref } from '@/lib/cost-fluctuation/ui/workspace';
import type { ComparisonType } from '@/lib/cost-fluctuation/analysis/types';
import { formatIdr, periodLabel } from './formatting';

type EvidenceRow = { id:number; fiscalYear:number; fiscalPeriod:number; version:number; periodId:number; side:string; source:{originalSheetName:string;sourceRowNumber:number;logicalSourceCode:string}|null; lineType:string; sourceAmount:string|null; adjustment:string; final:string };
export function AccountEvidence({ accountKey, periodId, comparison }: { accountKey:string;periodId:string;comparison:ComparisonType }) {
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),[data,setData]=useState<{rows:EvidenceRow[];truncated:boolean}|null>(null);
  async function load() {
    setLoading(true);setError('');
    try {
      const query=new URLSearchParams({periodId,comparison,key:accountKey});
      const response=await fetch('/api/cost-fluctuation/account-evidence?'+query);
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??'Rincian sumber belum dapat dibaca.');
      setData(result);
    } catch(error) {
      setError(error instanceof Error?error.message:'Rincian sumber belum dapat dibaca.');
    } finally { setLoading(false); }
  }
  return <section className="mt-4 rounded-xl border bg-card p-4">
    <h3 className="font-semibold">Rincian pembentuk akun</h3>
    <p className="mt-1 text-xs text-muted-foreground">Baris yang tersedia pada versi TB final. Hasil impor Desktop Agent dapat berupa ringkasan, bukan transaksi SAP individual.</p>
    {!data&&<button type="button" disabled={loading} onClick={()=>void load()} className="mt-3 rounded-md border px-3 py-2 text-sm font-semibold hover:bg-accent disabled:opacity-50">{loading?'Memuat…':'Tampilkan rincian pembentuk'}</button>}
    {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    {data&&<ul className="mt-3 divide-y">{data.rows.map(row=><li key={row.id} className="space-y-1 py-3 text-sm">
      <Link prefetch={false} href={workspaceHref('/cost-structure/upload',{periodId:row.periodId,comparison},{view:'period'})} className="font-semibold text-primary hover:underline">{row.side==='current'?'Periode dipilih':'Pembanding'} · {periodLabel(row.fiscalYear,row.fiscalPeriod)} · v{row.version}</Link>
      <p className="text-xs text-muted-foreground">{row.source?`${row.source.originalSheetName} · baris ${row.source.sourceRowNumber}`:'Ringkasan TB · baris dokumen tidak tersimpan'}</p>
      <p className="tabular-nums">Sumber {formatIdr(row.sourceAmount)} · Penyesuaian {formatIdr(row.adjustment)} · <strong>Final {formatIdr(row.final)}</strong></p>
    </li>)}</ul>}
    {data&&!data.rows.length&&<p className="mt-2 text-sm text-muted-foreground">Tidak ada baris sumber tersimpan untuk akun ini.</p>}
    {data?.truncated&&<p className="mt-2 text-xs text-muted-foreground">Menampilkan 100 baris pertama. Buka arsip TB untuk melihat dokumen lengkap.</p>}
  </section>;
}
