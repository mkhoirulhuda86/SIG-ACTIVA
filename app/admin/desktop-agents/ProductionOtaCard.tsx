'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {otaCanQueue,otaLabels,parseOtaListing} from './productionOtaView.mjs';
const endpoint='/api/admin/desktop-agents/ota';
const releaseIdPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type KnownDevice={id:string;name:string;revokedAt:string|null};
type Listing=NonNullable<ReturnType<typeof parseOtaListing>>;

export default function ProductionOtaCard({devices,disabled}:{devices:KnownDevice[];disabled:boolean}){
 const [data,setData]=useState<Listing|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [candidateId,setCandidateId]=useState(''),[notice,setNotice]=useState('');
 const lock=useRef(false),generation=useRef(0),mounted=useRef(false),unavailable=useRef(false);
 const refresh=useCallback(async(signal?:AbortSignal)=>{
  const run=++generation.current;
  try{
   const response=await fetch(endpoint,{cache:'no-store',signal});
   if(response.status===404&&mounted.current&&run===generation.current&&!signal?.aborted)unavailable.current=true;
   const body=response.ok?parseOtaListing(await response.json()):null;
   if(mounted.current&&run===generation.current&&!signal?.aborted)setData(body);
  }catch{if(mounted.current&&run===generation.current&&!signal?.aborted)setData(null);}
 },[]);
 useEffect(()=>{
  mounted.current=true;
  const ctrl=new AbortController();
  void refresh(ctrl.signal);
  const tick=setInterval(()=>{if(!lock.current&&!unavailable.current)void refresh(ctrl.signal);},10000);
  return()=>{mounted.current=false;++generation.current;ctrl.abort();clearInterval(tick);};
 },[refresh]);
 const device=data&&devices.find(x=>x.id===data.id&&!x.revokedAt);
 if(!data||!device)return null;
 const offered=data.availableRelease;
 const mayQueue=!disabled&&!busy&&otaCanQueue(data);
 const candidate=candidateId.trim().toLowerCase();
 const canRegister=!disabled&&!busy&&releaseIdPattern.test(candidate)&&candidate!==offered?.id;
 const submit=async(action:'publish'|'enqueue')=>{
  const releaseId=action==='publish'?candidate:offered?.id;
  if(!releaseId||lock.current||!(action==='publish'?canRegister:mayQueue))return;
  lock.current=true;++generation.current;setBusy(true);setError('');setNotice('');
  try{
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,releaseId}),cache:'no-store'});
   if(response.status!==202){
    if(mounted.current)setError(response.status===409?'Rilis atau agent belum siap. Periksa status sebelum mencoba lagi.':'Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');
   }else if(action==='publish'&&mounted.current){
    setCandidateId('');
    setNotice('Rilis pilot terdaftar. Update belum dimulai.');
   }
  }catch{if(mounted.current)setError('Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');}
  finally{if(mounted.current)await refresh();lock.current=false;if(mounted.current)setBusy(false);}
 };
 return <section aria-labelledby="production-ota-heading" aria-busy={busy} className="rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5">
  <h2 id="production-ota-heading" className="font-semibold">Pembaruan Desktop Agent</h2>
  <p className="mt-2 text-sm font-medium">{device.name}</p>
  <p className="text-sm text-muted-foreground">Terpasang: {data.installedVersion??'Belum terverifikasi'} · Tersedia: {offered?.version??'Tidak ada'}</p>
  <p role="status" className="mt-2 text-sm">{otaLabels[data.state as keyof typeof otaLabels]}</p>
  {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  <button type="button" className="mt-3 min-h-11 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" disabled={!mayQueue} onClick={()=>void submit('enqueue')}>Update agent</button>
  <form className="mt-4 border-t border-border pt-4" onSubmit={event=>{event.preventDefault();void submit('publish');}}>
   <label htmlFor="ota-pilot-release" className="block text-sm font-medium">ID rilis pilot</label>
   <p id="ota-pilot-help" className="mb-2 text-sm text-muted-foreground">Hanya paket yang disetujui dan bertanda tangan. Pendaftaran tidak memulai update.</p>
   <input id="ota-pilot-release" type="text" aria-describedby="ota-pilot-help" value={candidateId} onChange={event=>setCandidateId(event.target.value)} maxLength={36} required autoComplete="off" spellCheck={false} disabled={disabled||busy} className="mr-2 min-h-11 rounded-lg border border-border bg-background px-3 py-2 text-sm"/>
   <button type="submit" disabled={!canRegister} className="mt-2 min-h-11 rounded-lg border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Daftarkan rilis pilot</button>
  </form>
 </section>;
}
