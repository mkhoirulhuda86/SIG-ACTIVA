'use client';

import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import { hasCycleArrays, useCycleRead } from '../use-cycle-read';
type Master={receiverCc:string;receiverDescription:string;plantCode:string;plantName:string;processLabel:string;active:boolean}; type Reference={receiverCc:string;preferredReferenceCc?:string;fallbackReferenceCcs:unknown;confidence:string;reviewStatus:string;active:boolean}; type MasterData={masters:Master[];references:Reference[]};
const isMasterData = (value: unknown): value is MasterData => hasCycleArrays(value, 'masters', 'references');

export default function MasterTable() {
  const { result, retry } = useCycleRead('/api/cost-structure/cycle/master', isMasterData);
  const data = result.phase === 'ready' ? result.data : null;
  const refs = new Map(data?.references.map((reference) => [reference.receiverCc, reference]));
  return <div className="mx-auto max-w-7xl rounded-2xl border bg-card p-5"><h1 className="text-xl font-bold">Master Receiver CC & Reference</h1><p className="mt-1 text-sm text-muted-foreground">VALIDATED, PROPOSED, dan MANUAL_REQUIRED dipertahankan sebagai status governance yang berbeda. Perubahan hanya melalui API admin.</p>{result.phase === 'loading' && <WorkspaceFeedback kind="loading" title="Memuat master Cycle SAP" className="mt-4" />}
  {result.phase === 'error' && <WorkspaceFeedback kind="error" title="Master Cycle belum berhasil dimuat" description="Periksa koneksi dan akses, lalu coba lagi." action={{ label:'Coba lagi', onClick: () => void retry() }} className="mt-4" />}
  {data?.masters.length === 0 && <WorkspaceFeedback kind="empty" title="Belum ada Receiver CC dalam master" className="mt-4" />}
  {!!data?.masters.length && <div className="mt-4 max-h-[700px] overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-muted"><tr>{['Plant','Process','Receiver CC / Description','Preferred','Fallback','Confidence','Review','Active'].map(x=><th scope="col" className="p-3 text-left" key={x}>{x}</th>)}</tr></thead><tbody>{data.masters.map((m:Master)=>{const r=refs.get(m.receiverCc);return <tr className="border-t" key={m.receiverCc}><td className="p-3">{m.plantCode}<br/>{m.plantName}</td><td className="p-3">{m.processLabel}</td><td className="p-3">{m.receiverCc}<br/><span className="text-xs">{m.receiverDescription}</span></td><td className="p-3">{r?.preferredReferenceCc??'—'}</td><td className="p-3">{Array.isArray(r?.fallbackReferenceCcs)?r.fallbackReferenceCcs.join(', '):'—'}</td><td className="p-3">{r?.confidence??'—'}</td><td className="p-3 font-semibold">{r?.reviewStatus??'—'}</td><td className="p-3">{m.active&&r?.active!==false?'Ya':'Tidak'}</td></tr>})}</tbody></table></div>}</div>
}
