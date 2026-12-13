'use client';
import DesktopAgentDevicePicker from '@/components/DesktopAgentDevicePicker';
import { useEffect,useRef,useState } from 'react';
import { RefreshCw,Monitor,Play,ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { HppLoadingBar,useHppReveal } from '../HppUx';
import { IMPORT_MONTHS,type PeriodPlan } from '@/lib/hpp/import-model';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import { AdminListingError,useAdminListing } from '@/hooks/useAdminListing';
import {presence} from '@/lib/hpp/agent-presence';
import type { AgentRow } from '@/lib/hpp/agent-model';
type Device={id:string;name:string;lastSeenAt:string|null;runtimeState:string|null;revokedAt:string|null};
type Job={id:string;deviceId:string;fiscalYear:number;fiscalPeriod:number;status:string;sourceMode:string|null;createdAt:string;leaseUntil:string|null;errorCode:string|null;publishedId:number|null;label:string;note:string;action:'none'|'review'|'cancel'};
type Listing={devices:Device[];jobs:Job[];isAdmin:boolean;sapPublishEnabled:boolean;autoFillEnabled:boolean};
type Review={id:string;hash:string;mode:string;year:number;plan:PeriodPlan;disposition:'hold'|'fill'|'replace'|'unchanged';previous:Pick<AgentRow,'code'|'plant'|'cogm'|'deliveryQty'>[];rows:AgentRow[]};
const panel='min-w-0 rounded-xl border border-border bg-card p-4 shadow';
const btn='inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border px-3 py-2 text-xs font-semibold transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40';
const field='min-h-11 rounded-md border border-border bg-background px-2 text-xs';
const note='text-xs text-muted-foreground';
const when=(s:string|null)=>s?new Date(s).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB':'-';
const tones:Record<string,string>={online:'border-emerald-500/30 text-emerald-700 dark:text-emerald-300',waiting:'border-amber-500/30 text-amber-800 dark:text-amber-300',offline:'border-red-500/30 text-red-700 dark:text-red-300',muted:'border-border text-muted-foreground'};
function DeviceBadge({device,stale,checkedAt}:{device:Device;stale:boolean;checkedAt:number}){
 const s=presence(device,checkedAt);
 return <span className={'inline-flex whitespace-nowrap rounded-full border px-2 py-1 font-semibold '+tones[stale?'muted':s.tone]}>{stale?'Status belum diperbarui':s.label}</span>;
}
async function request(payload?:unknown,id?:string){
 const res=await fetch('/api/hpp/sync'+(id?'?jobId='+encodeURIComponent(id):''),payload===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),cache:'no-store'});
 const x=await res.json();if(!res.ok)throw Error(x.error||'SAP Sync gagal');return x;
}
async function readListing(signal:AbortSignal):Promise<Listing & {checkedAt:number}>{
 const res=await fetch('/api/hpp/sync',{cache:'no-store',signal});
 if(res.status===401||res.status===403)throw new AdminListingError('access');
 if(!res.ok)throw new AdminListingError('read');
 const data=await res.json() as Listing;
 if(!Array.isArray(data?.devices)||!Array.isArray(data.jobs))throw new AdminListingError('read');
 return {...data,checkedAt:Date.now()};
}
export default function HppSync(){
 const {data:listing,error:readError,pending:loading,refresh}=useAdminListing(readListing);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [name,setName]=useState(''),[token,setToken]=useState(''),[deviceId,setDeviceId]=useState('');
 const [year,setYear]=useState(new Date().getFullYear()),[period,setPeriod]=useState(new Date().getMonth()+1);
 const [review,setReview]=useState<Review|null>(null),[reason,setReason]=useState(''),[confirm,setConfirm]=useState(false),[search,setSearch]=useState('');
 const [decision,setDecision]=useState<'replace'|'keep'|null>(null);
 const root=useRef<HTMLDivElement>(null), reviewRef=useRef<HTMLElement>(null),dialog=useRef<HTMLDialogElement>(null),back=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(decision&&dialog.current&&!dialog.current.open){dialog.current.showModal();back.current?.focus();}},[decision]);
 useHppReveal(root,!!listing);
 useEffect(()=>{const id=window.setInterval(()=>{if(!document.hidden)void refresh();},15000);return()=>clearInterval(id);},[refresh]);
 async function action(payload:Record<string,unknown>){
  if(busy)return;
  setBusy(true);setError('');
  try{const r=await request(payload);
   if(payload.action==='register'){setToken(r.token);setDeviceId(r.device.id);setName('');toast.success('Device terdaftar. Simpan token sekali ini.');}
   else{toast.success(payload.action==='publish'?'Data HPP diganti':payload.action==='keep-current'?'Data HPP lama dipertahankan':payload.action==='enqueue'?'Job masuk antrean':'Perubahan tersimpan');if(payload.action==='publish'||payload.action==='keep-current'||payload.action==='cancel'||payload.action==='revoke')setReview(null);}
   await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Gagal memproses');}
  finally{setBusy(false);}
 }
 async function openReview(id:string){
  setBusy(true);setError('');setReview(null);setReason('');setConfirm(false);setSearch('');
  try{setReview(await request(undefined,id) as Review);window.setTimeout(()=>reviewRef.current?.scrollIntoView({behavior:'auto',block:'start'}),50);}
  catch(e){setError(e instanceof Error?e.message:'Review gagal');}finally{setBusy(false);}
 }
 const oldByKey=new Map((review?.previous??[]).map(r=>[JSON.stringify([r.code,r.plant]),r]));
 function applyDecision(){
  if(!review||!decision||review.disposition!=='replace'||busy)return;
  const base={jobId:review.id,hash:review.hash,currentId:review.plan.currentId};
  if(decision==='replace'&&(!listing?.sapPublishEnabled||!confirm||reason.trim().length<5))return;
  dialog.current?.close();setDecision(null);
  void action(decision==='replace'?{...base,action:'publish',reason,confirm,confirmReplace:true}:{...base,action:'keep-current',confirmKeep:true});
 }
 const devices=listing?.devices??[],jobs=listing?.jobs??[],filtered=review?.rows.filter(r=>[r.code,r.name,r.plant].join(' ').toLowerCase().includes(search.toLowerCase()))??[];
 return <div ref={root} className="min-w-0 space-y-4 text-sm" aria-busy={busy||loading}>
  <HppLoadingBar active={busy}/>
  <div className="flex flex-wrap items-center justify-between gap-2"><p className={note}>Hasil SAP diproses sesuai status periode. Penggantian selalu memerlukan konfirmasi.</p><button className={btn} disabled={busy||loading} onClick={()=>void refresh()}><RefreshCw size={14}/>Perbarui SAP Sync</button></div>
  {listing?.autoFillEnabled&&<div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">Hasil SAP yang valid otomatis mengisi periode kosong. Data yang sudah berisi hanya dapat diganti setelah konfirmasi.</div>}
  {listing&&!listing.sapPublishEnabled&&<div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Penggantian data SAP masih terkunci. Hasil sintetis tidak dapat dipublikasikan.</div>}
  {error&&<p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</p>}
  {readError==='access'?<WorkspaceFeedback kind="error" title="Akses SAP Sync tidak tersedia" description="Masuk kembali atau hubungi administrator jika akses masih ditolak."/>:readError==='read'&&<WorkspaceFeedback kind="error" title="SAP Sync tidak dapat dimuat" description={listing?'Menampilkan data terakhir. Status perangkat dan antrean belum diperbarui.':'Data perangkat dan antrean belum tersedia.'} action={loading?undefined:{label:'Coba lagi',onClick:()=>void refresh()}}/>}
  {loading&&!listing&&<WorkspaceFeedback kind="loading" title="Memuat SAP Sync…"/>}
  {listing&&<>
   <section data-hpp-reveal className={panel}><h2 className="flex items-center gap-2 font-semibold"><Monitor size={18} className="text-primary"/>Perangkat Desktop Agent</h2><p className={note+' mt-1'}>Status diperbarui setiap 15 detik. Offline berarti agent tidak mengirim kabar selama 60 detik.</p>
    {listing?.isAdmin&&<div className="my-3 flex flex-wrap gap-2"><input className={field} placeholder="Nama komputer agent" aria-label="Nama komputer agent" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/><button className={btn} disabled={busy||!name.trim()} onClick={()=>void action({action:'register',name})}>Daftarkan perangkat</button></div>}
    {token&&<div className="my-3 space-y-2 rounded border border-amber-300 bg-amber-50 p-3"><p className="text-xs font-semibold">Token hanya ditampilkan sekali. Simpan pada perangkat yang berwenang; jangan bagikan atau commit.</p><input className={field+' w-full font-mono'} readOnly type="password" value={token} aria-label="Token agent"/><div className="flex gap-2"><button className={btn} onClick={()=>void navigator.clipboard.writeText(token).then(()=>toast.success('Token disalin')).catch(()=>toast.error('Gagal menyalin token'))}>Salin token</button><button className={btn} onClick={()=>setToken('')}>Tutup token</button></div></div>}
    <div className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary" tabIndex={0} role="region" aria-label="Tabel perangkat SAP"><table className="w-full text-xs"><thead className="bg-muted"><tr>{['Perangkat','Status','Heartbeat terakhir','Aksi'].map(x=><th scope="col" key={x} className="p-2 text-left">{x}</th>)}</tr></thead><tbody>{devices.map(d=><tr key={d.id} className="border-b border-border"><td className="p-2 font-medium">{d.name}</td><td className="p-2">{<DeviceBadge device={d} stale={!!readError} checkedAt={listing.checkedAt}/> }</td><td className="p-2">{when(d.lastSeenAt)}</td><td className="p-2">{listing?.isAdmin&&!d.revokedAt&&<button className={btn} disabled={busy} onClick={()=>{if(window.confirm('Cabut token dan batalkan job terbuka perangkat ini?'))void action({action:'revoke',deviceId:d.id});}}>Cabut akses</button>}</td></tr>)}</tbody></table></div>
    {!readError&&!devices.length&&<p className={note+' py-4 text-center'}>Belum ada perangkat terdaftar.</p>}
   </section>
   <section data-hpp-reveal className={panel}><h2 className="font-semibold">Permintaan ekstraksi HPP</h2><p className={note+' mt-1'}>Cakupan dikunci dari periode aktif terakhir pada tahun yang sama. Tahun baru membutuhkan baseline Excel terlebih dahulu.</p><div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"><label className="flex flex-col gap-1 text-xs">Tahun<input type="number" min={2000} max={2100} className={field} value={year} onChange={e=>setYear(Number(e.target.value))}/></label><label className="flex flex-col gap-1 text-xs">Periode<select className={field} value={period} onChange={e=>setPeriod(Number(e.target.value))}>{IMPORT_MONTHS.map((m,i)=><option key={m} value={i+1}>{m}</option>)}</select></label><label className="flex flex-col gap-1 text-xs">Perangkat<DesktopAgentDevicePicker className={field} devices={devices} value={deviceId} onChange={setDeviceId}/></label><button className={btn} disabled={busy||!devices.some(d=>d.id===deviceId&&!d.revokedAt)||!Number.isInteger(year)||year<2000||year>2100} onClick={()=>void action({action:'enqueue',year,period,deviceId})}><Play size={14}/>Tarik data SAP</button></div></section>
   <section data-hpp-reveal className={panel}><h2 className="font-semibold">Antrean & histori job</h2><p className={note+' mt-1'}>100 job terbaru · refresh otomatis 15 detik. Job kedaluwarsa perlu dibatalkan atau diproses saat agent kembali polling.</p><div className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary" tabIndex={0} role="region" aria-label="Tabel antrean SAP"><table className="w-full text-xs"><thead className="bg-muted"><tr>{['Periode','Perangkat','Status','Sumber','Diminta','Catatan','Aksi'].map(x=><th scope="col" className="p-2 text-left" key={x}>{x}</th>)}</tr></thead><tbody>{jobs.map(j=><tr className="border-b border-border" key={j.id}><td className="p-2 whitespace-nowrap">{IMPORT_MONTHS[j.fiscalPeriod-1]} {j.fiscalYear}</td><td className="p-2">{devices.find(d=>d.id===j.deviceId)?.name??j.deviceId}</td><td className="p-2 font-medium">{j.status==='RUNNING'&&j.leaseUntil&&Date.parse(j.leaseUntil)<=listing.checkedAt?'LEASE EXPIRED':j.status==='QUEUED'&&devices.some(d=>d.id===j.deviceId&&presence(d,listing.checkedAt).label==='Menunggu Login SAP')?'Menunggu Login SAP':j.label}</td><td className="p-2">{j.sourceMode??'-'}</td><td className="p-2">{when(j.createdAt)}</td><td className="p-2">{j.note}</td><td className="p-2"><div className="flex flex-wrap gap-1">{j.action==='review'&&<button className={btn} disabled={busy} onClick={()=>void openReview(j.id)}>Review</button>}{j.action==='cancel'&&<button className={btn} disabled={busy} onClick={()=>{if(window.confirm('Batalkan job ini?'))void action({action:'cancel',jobId:j.id});}}>Batalkan</button>}</div></td></tr>)}</tbody></table></div>{!readError&&!jobs.length&&<p className={note+' py-4 text-center'}>Belum ada job.</p>}</section>
   {review&&<section ref={reviewRef} className={panel+' scroll-mt-24'}><h2 className="flex items-center gap-2 font-semibold"><ShieldCheck size={18}/>Review hasil agent</h2><p className={note}>{review.mode} · {review.plan.count} kombinasi · {review.plan.action}</p><div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Terisi',review.plan.filled],['Berubah',review.plan.changed],['Hilang',review.plan.missing],['Menjadi kosong',review.plan.cleared]].map(([l,n])=><div key={l} className="rounded border border-border p-3"><p className={note}>{l}</p><strong className="text-xl">{n}</strong></div>)}</div><input className={field+' w-full'} aria-label="Cari hasil" placeholder="Cari kode, plant, deskripsi" value={search} onChange={e=>setSearch(e.target.value)}/><div className="mt-2 max-h-96 overflow-auto"><table className="w-full text-xs"><thead className="sticky top-0 bg-muted"><tr>{['Material','Deskripsi','Plant','COGM lama','COGM SAP','Qty lama','Qty SAP'].map(x=><th scope="col" className="p-2 text-left" key={x}>{x}</th>)}</tr></thead><tbody>{filtered.map(r=><tr key={JSON.stringify([r.code,r.plant])} className="border-b border-border"><td className="p-2">{r.code}</td><td className="p-2">{r.name}</td><td className="p-2">{r.plant}</td><td className="p-2 text-right tabular-nums">{oldByKey.get(JSON.stringify([r.code,r.plant]))?.cogm??'-'}</td><td className="p-2 text-right tabular-nums">{r.cogm??'-'}</td><td className="p-2 text-right tabular-nums">{oldByKey.get(JSON.stringify([r.code,r.plant]))?.deliveryQty??'-'}</td><td className="p-2 text-right tabular-nums">{r.deliveryQty??'-'}</td></tr>)}</tbody></table></div><p className={note+' mt-2'}>{filtered.length} baris · nilai sumber tanpa konversi. Verifikasi unit dan rekonsiliasi SAP sebelum publikasi.</p>{review.disposition==='replace'&&<p className="mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">Periode sudah berisi. Revisi lama tetap tersimpan. Penggantian memerlukan konfirmasi.</p>}{review.disposition==='hold'&&<p className="mt-3 rounded border border-red-200 bg-red-50 p-2 text-xs text-red-900">Data tidak dapat disimpan: periksa cakupan, nilai yang hilang, atau satuan.</p>}<label className="mt-3 block text-xs">Catatan review<textarea className="mt-1 block w-full rounded border border-border p-2" value={reason} maxLength={1000} onChange={e=>{setReason(e.target.value);setConfirm(false);}}/></label><label className="my-2 flex gap-2 text-xs"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>Saya telah memeriksa sumber, periode, kelengkapan dan nilai hasil SAP.</label><div className="mt-3 flex flex-wrap gap-2"><button className={btn} disabled={busy} onClick={()=>setDecision('keep')}>Pertahankan data lama</button><button className={btn+' border-red-700 bg-red-700 text-white hover:bg-red-800'} disabled={busy||!listing?.sapPublishEnabled||!confirm||reason.trim().length<5} onClick={()=>setDecision('replace')}>Ganti data periode</button></div></section>}
   <dialog ref={dialog} onClose={()=>setDecision(null)} aria-labelledby="hpp-confirm-title" aria-describedby="hpp-confirm-description" className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-black/45">
    {review&&decision&&<><h2 id="hpp-confirm-title" className="text-lg font-semibold">{decision==='replace'?'Ganti data HPP?':'Pertahankan data HPP lama?'}</h2><p className="my-2 font-semibold">{IMPORT_MONTHS[review.plan.period-1]} {review.year} · Revisi {review.plan.revision}</p><p id="hpp-confirm-description" className={note}>{decision==='replace'?'Hasil SAP menjadi data aktif di dashboard untuk periode ini. Revisi lama tetap tersimpan.':'Review ditutup. Dashboard tetap menampilkan data lama.'}</p><div className="mt-5 flex flex-wrap justify-end gap-2"><button ref={back} className={btn} onClick={()=>dialog.current?.close()}>Batal</button><button className={decision==='replace'?btn+' border-red-700 bg-red-700 text-white hover:bg-red-800':btn} disabled={busy} onClick={applyDecision}>{decision==='replace'?'Ya, ganti data HPP':'Ya, pertahankan'}</button></div></>}
   </dialog>
  </>}
 </div>;
}
