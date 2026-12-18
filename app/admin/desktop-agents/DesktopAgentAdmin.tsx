'use client';
import ProductionOtaCard from './ProductionOtaCard';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {Activity,ListChecks,Monitor,RefreshCw,LogIn,Plus} from 'lucide-react';
import {WorkspaceFeedback} from '@/app/components/ui/workspace-feedback';
import {AdminListingError,useAdminListing} from '@/hooks/useAdminListing';
import {presence} from '@/lib/hpp/agent-presence';

type Device={id:string;name:string;lastSeenAt:string|null;runtimeState:string|null;revokedAt:string|null};
type State='queued'|'working'|'review'|'complete'|'failed';
type Job={id:string;deviceId:string;kind:'HPP'|'TB'|'SETTLEMENT';companyCode:string|null;fiscalYear:number;fiscalPeriod:number;state:State;createdAt:string};
type Login={deviceId:string;capable:boolean;state:string|null;outcome:string|null;createdAt:string|null}|null;
type Listing={devices:Device[];jobs:Job[];login:Login;logins?:NonNullable<Login>[];registrationEnabled:boolean};
const endpoint='/api/admin/desktop-agents';
const labels:Record<State,string>={queued:'Dalam antrean',working:'Sedang berjalan',review:'Perlu review',complete:'Selesai',failed:'Gagal / ditutup'};
const tones:Record<string,string>={online:'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',waiting:'bg-amber-500/10 text-amber-800 dark:text-amber-300',offline:'bg-red-500/10 text-red-700 dark:text-red-300',muted:'bg-muted text-muted-foreground'};
const panel='rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5';
const focus=' focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const btn='inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium motion-safe:transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50'+focus;
const primary='inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50'+focus;
const field='min-h-11 max-w-full rounded-lg border border-border bg-background px-3 text-sm'+focus;
const when=(s:string|null)=>s?new Date(s).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'})+' WIB':'Belum pernah';
const outcomes:Record<string,string>={SAP_READY:'SAP siap',LOCAL_CREDENTIAL_MISSING:'Simpan kredensial di PC',LOCAL_REARM_REQUIRED:'Perlu izin ulang di PC',SAP_LOGIN_NOT_CONFIRMED:'Login belum terkonfirmasi',SAP_UNAVAILABLE:'SAP tidak tersedia',SAP_BLOCKED:'SAP perlu dicek di PC'};
const loginStatus=(l:NonNullable<Login>)=>l.outcome?outcomes[l.outcome]??'Perintah selesai':l.state==='QUEUED'?'Dalam antrean':l.state==='RUNNING'?'Menjalankan login':l.state==='EXPIRED'?'Perintah kedaluwarsa':null;
async function request(data?:object,deviceId=''){
 const response=await fetch(endpoint+(deviceId?'?deviceId='+encodeURIComponent(deviceId):''),data?{
  method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(data)
 }:{cache:'no-store'});
 const parsed=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(parsed.error??'Data Desktop Agent belum bisa dimuat.');
 return parsed;
}

export default function DesktopAgentAdmin(){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [name,setName]=useState(''),[token,setToken]=useState(''),[deviceId,setDeviceId]=useState(''),[state,setState]=useState<State|''>('');
 const [confirm,setConfirm]=useState<Device|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 const read=useCallback(async(signal:AbortSignal)=>{
  const response=await fetch(endpoint+(deviceId?'?deviceId='+encodeURIComponent(deviceId):''),{cache:'no-store',signal});
  if(response.status===401||response.status===403)throw new AdminListingError('access');
  if(!response.ok)throw new AdminListingError('read');
  const data=await response.json() as Listing;
  if(!Array.isArray(data?.devices)||!Array.isArray(data?.jobs)||typeof data.registrationEnabled!=='boolean'){
   throw new AdminListingError('read');
  }
  return {listing:data,deviceId};
 },[deviceId]);
 const {data,pending,error:readError,refresh}=useAdminListing(read);
 const listing=data?.listing;
 const showingPriorDevice=!!data&&data.deviceId!==deviceId;
 const outdated=!!listing&&(!!readError||showingPriorDevice);
 const onRetry=()=>void refresh();
 useEffect(()=>{
  const tick=window.setInterval(()=>{if(!document.hidden)void refresh();},15000);
  return()=>clearInterval(tick);
 },[refresh]);
 useEffect(()=>{if(confirm&&dialog.current&&!dialog.current.open)dialog.current.showModal();},[confirm]);
 async function register(e:FormEvent){
  e.preventDefault();if(busy||!name.trim())return;
  setBusy(true);setError('');setMessage('');setToken('');
  try{const data=await request({action:'register',name:name.trim()});setToken(data.token);setName('');setMessage('Perangkat terdaftar. Salin token sebelum menutupnya.');await refresh();}
  catch(e){setError(e instanceof Error?e.message:'Registrasi gagal.');}finally{setBusy(false);}
 }
 async function sendLogin(){
  if(busy||!confirm)return;
  setBusy(true);setError('');setMessage('');
  try{const data=await request({action:'sap-login',deviceId:confirm.id});dialog.current?.close();
   setMessage(data.state==='READY'?'SAP sudah aktif. Tidak ada login ulang.':'Perintah dikirim. Lihat status pada perangkat tujuan.');await refresh();}
  catch(e){dialog.current?.close();setError(e instanceof Error?e.message:'Gagal mengirim perintah.');}
  finally{setBusy(false);}
 }
 const devices=listing?.devices??[],jobs=listing?.jobs??[],active=devices.filter(d=>['online','waiting'].includes(presence(d,Date.now()).tone));
 const jobsShown=jobs.filter(j=>!state||state===j.state);
 return <div className="space-y-5" aria-busy={busy}>
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h1 className="text-2xl font-semibold tracking-tight">Kendali Desktop Agent</h1>
    <p className="text-sm text-muted-foreground">Pantau perangkat dan pekerjaan SAP dari satu tempat.</p></div>
   <button className={btn} type="button" onClick={onRetry} disabled={pending}><RefreshCw size={16} aria-hidden="true"/>{pending?"Memperbarui…":"Perbarui"}</button>
  </div>
  {listing&&error&&<p role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 p-3 text-sm">{error}</p>}
  <p className={message?'rounded-xl bg-primary/10 p-3 text-sm':'sr-only'} role="status">{message}</p>
  {readError&&<WorkspaceFeedback kind="error"
   title={readError==='access'?'Akses Desktop Agent tidak tersedia':'Data Desktop Agent tidak bisa dimuat'}
   description={readError==='access'?'Pastikan sesi Anda masih aktif dan memiliki akses admin.':listing?'Menampilkan data terakhir yang berhasil dimuat. Coba lagi untuk melihat status terbaru.':'Informasi perangkat dan antrean belum tersedia. Coba muat ulang.'}
   action={{label:'Coba lagi',onClick:onRetry}}/>}
  {!listing&&!readError&&<WorkspaceFeedback kind="loading" title="Memuat perangkat dan antrean…"/>}
  {listing&&showingPriorDevice&&!readError&&<p role="status" className="text-sm text-muted-foreground">Menampilkan antrean pilihan sebelumnya sambil memuat perangkat yang dipilih.</p>}
  {listing&&<ProductionOtaCard devices={devices} disabled={Boolean(error||readError||showingPriorDevice)}/>}
  {listing&&<>
  <div className="grid gap-3 sm:grid-cols-3">{[
   {title:'Agent terhubung',value:active.length,icon:Monitor},{title:'Dalam antrean',value:jobs.filter(j=>j.state==='queued').length,icon:ListChecks},
   {title:'Sedang berjalan',value:jobs.filter(j=>j.state==='working').length,icon:Activity},
  ].map(({title,value,icon:Icon})=><div key={title} className={panel}><div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon size={16}/>{title}</div><p className="mt-1 text-3xl font-semibold tabular-nums">{listing?value:'–'}</p></div>)}</div>
  <section className={panel}>
   <h2 className="text-lg font-semibold">Perangkat &amp; pairing</h2>
   <p className="text-sm text-muted-foreground">Status diperbarui tiap 15 detik. Login SAP hanya tersedia pada PC yang mengizinkannya.</p>
   {listing?.registrationEnabled&&<form className="my-4 flex flex-wrap items-end gap-2" onSubmit={register}>
    <label className="flex min-w-44 flex-1 flex-col gap-1 text-sm">Nama perangkat<input className={field} placeholder="Misalnya: PC Accounting Tuban" value={name} onChange={e=>setName(e.target.value)} maxLength={80} required/></label>
    <button type="submit" className={primary} disabled={busy||!name.trim()}><Plus size={16}/>Daftarkan agent</button>
   </form>}
   {token&&<div className="my-3 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
    <label className="block">Token pairing · hanya ditampilkan sekali<input value={token} readOnly type="password" className={field+' mt-1 block w-full font-mono'}/></label>
    <div className="flex flex-wrap gap-2">
     <button className={btn} onClick={()=>void navigator.clipboard.writeText(token).then(()=>setMessage('Token disalin. Tempel di Desktop Agent pada PC tujuan.')).catch(()=>setError('Token tidak dapat disalin.'))}>Salin token</button>
     <button className={btn} onClick={()=>setToken('')}>Tutup token</button>
    </div>
   </div>}
   <div className={"mt-4 overflow-x-auto"+focus} role="region" aria-label="Tabel perangkat" tabIndex={0}>
    <table className="w-full text-left text-sm"><thead className="bg-muted text-xs"><tr>{['Perangkat','Status / kontak terakhir',...(listing?.login?['Login SAP']:[])].map(x=><th scope="col" className="p-3" key={x}>{x}</th>)}</tr></thead>
    <tbody>{devices.map(d=>{
     const s=presence(d,Date.now()),l=listing?.logins?.find(login=>login.deviceId===d.id)??(listing?.login?.deviceId===d.id?listing.login:null),sap=!!l?.capable&&d.runtimeState==='WAITING_LOGIN'&&s.tone==='waiting'&&!error&&!readError&&!showingPriorDevice;
     const inProgress=l?.state==='QUEUED'||l?.state==='RUNNING';
     const hint=l?loginStatus(l):null;
     const availability=!l?'Belum diizinkan':s.tone==='offline'?'Agent offline':d.runtimeState==='READY'?'SAP sudah siap':d.runtimeState==='RUNNING'?'Agent sedang bekerja':!l.capable?'Belum diaktifkan di PC':null;
     return <tr key={d.id} className="border-b border-border">
      <td className="p-3 font-medium">{d.name}</td><td className="p-3"><span className={'rounded-full px-2 py-1 text-xs font-medium '+tones[s.tone]}>{outdated?'Belum diperbarui':s.label}</span><div className="mt-1 text-xs text-muted-foreground">{when(d.lastSeenAt)}</div></td>
      {listing?.login&&<td className="p-3"><button className={btn} disabled={busy||inProgress||!sap} onClick={()=>setConfirm(d)}><LogIn size={15}/>Login SAP</button>{(hint||availability)&&<div className="mt-1 text-xs text-muted-foreground">{hint??availability}</div>}</td>}
     </tr>;
    })}</tbody></table>
    {!outdated&&devices.length===0&&<WorkspaceFeedback className="mt-3" kind="empty" title="Belum ada perangkat." description="Perangkat yang sudah terdaftar akan muncul di sini."/>}
   </div>
  </section>
  <section className={panel}>
   <div className="flex flex-wrap items-end justify-between gap-3">
    <div><h2 className="text-lg font-semibold">Antrean gabungan</h2><p className="text-sm text-muted-foreground">HPP, Trial Balance, dan Settlement. Menampilkan sampai 100 pekerjaan.</p></div>
    <div className="flex flex-wrap gap-2">
     <label className="flex flex-col gap-1 text-xs">Perangkat<select className={field} value={deviceId} onChange={e=>setDeviceId(e.target.value)}><option value="">Semua perangkat</option>{devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
     <label className="flex flex-col gap-1 text-xs">Status<select className={field} value={state} onChange={e=>setState(e.target.value as State|'')}><option value="">Semua status</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    </div>
   </div>
   <div className={"mt-4 overflow-x-auto"+focus} role="region" aria-label="Tabel antrean gabungan" tabIndex={0}><table className="w-full text-left text-sm"><thead className="bg-muted text-xs"><tr>{['Proses','Periode','Perangkat','Status','Waktu permintaan'].map(x=><th scope="col" className="p-3" key={x}>{x}</th>)}</tr></thead>
    <tbody>{jobsShown.map(j=><tr key={j.kind+j.id} className="border-b border-border"><td className="p-3 font-medium">{j.kind==='SETTLEMENT'?'Settlement':j.kind==='TB'?'Trial Balance':'HPP'}{j.companyCode&&<span className="ml-1 text-xs text-muted-foreground">{j.companyCode}</span>}</td><td className="p-3 whitespace-nowrap">{String(j.fiscalPeriod).padStart(2,'0')}/{j.fiscalYear}</td><td className="p-3">{devices.find(d=>d.id===j.deviceId)?.name??'Perangkat lain'}</td><td className="p-3">{labels[j.state]}</td><td className="p-3 whitespace-nowrap">{when(j.createdAt)}</td></tr>)}</tbody></table>
     {!outdated&&!jobsShown.length&&<WorkspaceFeedback kind="empty" className="mt-3"
     title={deviceId||state?'Tidak ada pekerjaan untuk filter ini.':'Belum ada pekerjaan dalam antrean.'}
     action={deviceId||state?{label:'Reset filter',onClick:()=>{setDeviceId('');setState('');}}:undefined}/>}
   </div>
  </section>
  </>}
  <dialog ref={dialog} onClose={()=>setConfirm(null)} aria-labelledby="desktop-login-title" className="m-auto w-[min(92vw,28rem)] rounded-xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-black/50">
   <h2 className="text-lg font-semibold" id="desktop-login-title">Kirim perintah Login SAP?</h2>
   <p className="mt-2 text-sm text-muted-foreground">Tujuan: <strong>{confirm?.name}</strong>. Perintah berlaku 90 detik dan tidak mengirim password ke SIG Activa.</p>
   <div className="mt-4 flex justify-end gap-2"><button className={btn} autoFocus onClick={()=>dialog.current?.close()}>Batal</button><button className={primary} disabled={busy} onClick={()=>void sendLogin()}>Kirim Login SAP</button></div>
  </dialog>
 </div>;
}
