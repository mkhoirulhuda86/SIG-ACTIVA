'use client';
import {useEffect,useId,useRef,useState} from 'react';

export type OtaAdminRelease={id:string;version:string;sequence:number};
export type OtaAdminDevice={id:string;name:string;version:string|null;highestSequence:number|null;eligible:boolean;online:boolean};
export type OtaAdminProgress={deviceId:string;releaseId:string;deviceName:string;releaseVersion:string;state:'QUEUED'|'DEFERRED'|'DOWNLOADING'|'VERIFYING'|'RESTARTING'|'VERIFIED'|'ROLLED_BACK'|'FAILED'|'EXPIRED'|'UNKNOWN'};
export type OtaAdminListing={releases:OtaAdminRelease[];devices:OtaAdminDevice[];progress:OtaAdminProgress[]};
type Target={id:string;name:string;version:string|null};
type Confirm={release:OtaAdminRelease;targets:Target[]};

const stateLabel:Record<OtaAdminProgress['state'],string>={
 QUEUED:'Dalam antrean',DEFERRED:'Menunggu job selesai',DOWNLOADING:'Mengunduh',VERIFYING:'Memverifikasi paket',
 RESTARTING:'Memulai ulang',VERIFIED:'Versi baru terverifikasi',ROLLED_BACK:'Kembali ke versi sebelumnya',
 FAILED:'Update gagal',EXPIRED:'Kedaluwarsa',UNKNOWN:'Perlu verifikasi pembaruan',
};
const btn='inline-flex min-h-11 items-center justify-center rounded-lg border border-border px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';
const primary=btn+' border-primary bg-primary text-primary-foreground';

export default function DesktopAgentUpdates({listing,loading,readFailed,onRefresh,onQueue}:{
 listing:OtaAdminListing|null;loading:boolean;readFailed:boolean;
 onRefresh:()=>void;onQueue:(releaseId:string,deviceIds:string[])=>Promise<void>;
}){
 const headingId=useId(),dialogId=useId();
 const [releaseId,setReleaseId]=useState<string|null>(null);
 const [selected,setSelected]=useState<string[]>([]);
 const [confirm,setConfirm]=useState<Confirm|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [submitError,setSubmitError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null);
 const openButton=useRef<HTMLButtonElement|null>(null);
 const cancelButton=useRef<HTMLButtonElement>(null);
 const release=listing?.releases.find(r=>r.id===(releaseId??listing?.releases[0]?.id));
 const alreadyAssigned=new Set((listing?.progress??[]).filter(p=>p.releaseId===release?.id).map(p=>p.deviceId));
 const needsUpdate=(d:OtaAdminDevice)=>!!release&&d.highestSequence!==null&&d.highestSequence<release.sequence;
 const eligible=(listing?.devices??[]).filter(d=>d.eligible&&needsUpdate(d)&&!alreadyAssigned.has(d.id));
 const eligibleIds=new Set(eligible.map(d=>d.id));
 const currentSelection=eligible.filter(d=>selected.includes(d.id));
 const maxBatch=10;
 const selectedIds=new Set(currentSelection.map(d=>d.id));
 const activeAvailable=eligible.filter(d=>d.online&&!selectedIds.has(d.id));
 const stale=loading||readFailed;
 useEffect(()=>{
  const el=dialog.current;
  if(confirm&&el&&!el.open){el.showModal();cancelButton.current?.focus();}
  if(!confirm&&el?.open)el.close();
 },[confirm]);
 function begin(targets:Target[],trigger:HTMLButtonElement){
  if(stale||busy||!release||!targets.length||targets.length>maxBatch||!targets.every(t=>eligibleIds.has(t.id)))return;
  openButton.current=trigger;
  setSubmitError('');setMessage('');
  setConfirm({release,targets:targets.map(({id,name,version})=>({id,name,version}))});
 }
 async function queue(){
  if(busy||!confirm||stale)return;
  if(!listing?.releases.some(r=>r.id===confirm.release.id)||
     !confirm.targets.every(t=>eligibleIds.has(t.id))){
    setSubmitError('Versi atau perangkat berubah. Tutup dan tinjau ulang daftar terbaru.');return;
  }
  setBusy(true);setSubmitError('');
  try{
    await onQueue(confirm.release.id,confirm.targets.map(t=>t.id));
    setMessage(`Update ${confirm.release.version} masuk antrean untuk ${confirm.targets.length} perangkat.`);
    setConfirm(null);setSelected([]);onRefresh();
  }catch{setSubmitError('Permintaan belum terkonfirmasi. Perbarui status sebelum mengirim ulang.');}
  finally{setBusy(false);}
 }
 return <section aria-labelledby={headingId} className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5">
  <header className="flex flex-wrap items-start justify-between gap-2">
   <div><h2 id={headingId} className="text-lg font-semibold">Update Desktop Agent</h2>
   <p className="text-sm text-muted-foreground">Versi resmi akan dipasang setelah pekerjaan aktif selesai. Agent memulai ulang tanpa menutup SAP.</p></div>
   <button type="button" className={btn} onClick={onRefresh} disabled={loading||busy}>{loading?'Memuat…':'Perbarui status'}</button>
  </header>
  {readFailed&&<p role="alert" className="text-sm text-destructive">Status belum bisa dibaca. Perbarui sebelum menjadwalkan update.</p>}
  {listing&&<>
   <div className="flex flex-wrap items-end gap-2">
    <label className="flex flex-col gap-1 text-sm font-medium">Versi rilis
     <select className="min-h-11 rounded-lg border border-border bg-background px-3" value={release?.id??''}
       onChange={e=>{setReleaseId(e.target.value);setSelected([]);}} disabled={stale||busy}>
      <option value="">Pilih versi</option>
      {listing.releases.map(r=><option key={r.id} value={r.id}>{r.version}</option>)}
     </select>
    </label>
    <button type="button" className={btn} disabled={stale||busy||!activeAvailable.length||currentSelection.length>=maxBatch}
      onClick={()=>setSelected([...selectedIds,...activeAvailable.map(d=>d.id)].slice(0,maxBatch))}>Pilih agent aktif</button>
    <button type="button" className={primary} aria-haspopup="dialog"
      disabled={stale||busy||!release||!currentSelection.length} onClick={e=>begin(currentSelection,e.currentTarget)}>Tinjau update ({currentSelection.length})</button>
   </div>
   {release&&<p className="text-xs text-muted-foreground">Maksimal {maxBatch} perangkat per pengiriman.</p>}
   <div className="overflow-x-auto" role="region" aria-label="Perangkat yang dapat diperbarui" tabIndex={0}>
    <table className="w-full text-left text-sm"><thead className="bg-muted text-xs"><tr>
     <th scope="col" className="px-3 py-2">Pilih</th><th scope="col" className="px-3 py-2">Perangkat</th>
     <th scope="col" className="px-3 py-2">Versi terpasang</th><th scope="col" className="px-3 py-2">Status</th><th scope="col" className="px-3 py-2">Tindakan</th>
    </tr></thead><tbody className="divide-y">{listing.devices.map(d=><tr key={d.id}>
     <td className="px-3 py-2"><input type="checkbox" aria-label={`Pilih perangkat ${d.name}`}
      checked={selectedIds.has(d.id)} disabled={stale||busy||!eligibleIds.has(d.id)||(!selectedIds.has(d.id)&&currentSelection.length>=maxBatch)}
      onChange={e=>{const checked=e.target.checked;setSelected(old=>{
       const active=old.filter(id=>eligibleIds.has(id));
       return checked?[...new Set([...active,d.id])].slice(0,maxBatch):active.filter(id=>id!==d.id);
      });}}/></td>
     <td className="px-3 py-2 font-medium">{d.name}</td><td className="px-3 py-2 tabular-nums">{d.version??'Belum terdeteksi'}</td>
     <td className="px-3 py-2">{d.highestSequence===null?'Belum siap OTA':
      !d.online?'Menunggu online':alreadyAssigned.has(d.id)?'Lihat progres update':
      needsUpdate(d)?(d.eligible?'Perlu update':'Belum siap menerima update'):
      release?'Versi terkini atau lebih baru':'Aktif'}</td>
     <td className="px-3 py-2">{needsUpdate(d)&&!alreadyAssigned.has(d.id)?<button type="button" className={primary}
      aria-label={`Update Desktop Agent ${d.name}`} aria-haspopup="dialog"
      disabled={stale||busy||!eligibleIds.has(d.id)}
      onClick={e=>begin([d],e.currentTarget)}>Update</button>:null}</td>
    </tr>)}</tbody></table>
   </div>
   {!listing.releases.length&&<p className="text-sm text-muted-foreground">Belum ada paket resmi yang bisa dipilih.</p>}
   {listing.progress.length>0&&<section aria-label="Progres update" className="space-y-2">
    <h3 className="font-semibold">Progres update</h3>
    <ul className="divide-y text-sm">{listing.progress.map(p=><li className="flex flex-wrap justify-between gap-2 py-2" key={p.releaseId+':'+p.deviceId}>
      <span>{p.deviceName} · {p.releaseVersion}</span><span>{stateLabel[p.state]}</span>
    </li>)}</ul>
   </section>}
  </>}
  <p role="status" className={message?'text-sm':'sr-only'}>{message}</p>
  <dialog ref={dialog} aria-labelledby={dialogId}
    className="m-auto max-h-[85dvh] w-[min(30rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-black/40"
    onClose={()=>openButton.current?.focus()} onCancel={e=>{e.preventDefault();if(!busy)setConfirm(null);}}>
   {confirm&&<>
    <h3 id={dialogId} className="text-base font-semibold">Konfirmasi update Desktop Agent</h3>
    <p className="my-2 text-sm">Kirim versi {confirm.release.version} ke {confirm.targets.length} perangkat. Update hanya dimulai ketika perangkat siap.</p>
    <ul className="list-inside list-disc text-sm">{confirm.targets.map(t=><li key={t.id}>{t.name} · {t.version??'Versi belum terdeteksi'} → {confirm.release.version}</li>)}</ul>
    {submitError&&<p role="alert" className="mt-2 text-sm text-destructive">{submitError}</p>}
    <div className="mt-4 flex flex-wrap justify-end gap-2">
     <button ref={cancelButton} type="button" className={btn} disabled={busy} onClick={()=>setConfirm(null)}>Batal</button>
     <button type="button" className={primary} disabled={busy||stale} onClick={()=>void queue()}>{busy?'Mengirim…':'Kirim update'}</button>
    </div>
   </>}
  </dialog>
 </section>;
}
