'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {otaCanQueue,otaLabels,parseOtaListing} from './productionOtaView.mjs';
const endpoint='/api/admin/desktop-agents/ota';
type KnownDevice={id:string;name:string;revokedAt:string|null};
type Listing=NonNullable<ReturnType<typeof parseOtaListing>>;

export default function ProductionOtaCard({devices,disabled}:{devices:KnownDevice[];disabled:boolean}){
 const [data,setData]=useState<Listing|null>(null),[available,setAvailable]=useState(false),[selection,setSelection]=useState('');
 const live=devices.filter(d=>!d.revokedAt);
 const selected=live.some(d=>d.id===selection)?selection:live[0]?.id??'';
 const scoped=endpoint+(selected?'?deviceId='+encodeURIComponent(selected):'');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),generation=useRef(0),mounted=useRef(false),unavailable=useRef(false);
 const refresh=useCallback(async(signal?:AbortSignal)=>{
  const run=++generation.current;
  try{
   const response=await fetch(scoped,{cache:'no-store',signal});
   if(response.status===404&&mounted.current&&run===generation.current&&!signal?.aborted)unavailable.current=true;
   const body=response.ok?parseOtaListing(await response.json()):null;
   if(mounted.current&&run===generation.current&&!signal?.aborted){setData(body);setAvailable(response.ok);}
  }catch{if(mounted.current&&run===generation.current&&!signal?.aborted)setData(null);}
 },[scoped]);
 useEffect(()=>{
  mounted.current=true;unavailable.current=false;setData(null);setAvailable(false);
  const ctrl=new AbortController();
  void refresh(ctrl.signal);
  const tick=setInterval(()=>{if(!lock.current&&!unavailable.current)void refresh(ctrl.signal);},10000);
  return()=>{mounted.current=false;++generation.current;ctrl.abort();clearInterval(tick);};
 },[refresh]);
 const device=data&&devices.find(x=>x.id===data.id&&!x.revokedAt);
 if(!available||live.length===0)return null;
 const offered=data?.availableRelease;
 const mayQueue=!disabled&&!busy&&!!data&&!!device&&data.id===selected&&otaCanQueue(data);
 const queue=async()=>{
  if(!mayQueue||!offered||lock.current)return;
  lock.current=true;++generation.current;setBusy(true);setError('');
  try{
   const response=await fetch(scoped,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'enqueue',releaseId:offered.id}),cache:'no-store'});
   if(response.status!==202&&mounted.current)setError(response.status===409?'Agent atau rilis belum siap.':'Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');
  }catch{if(mounted.current)setError('Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');}
  finally{if(mounted.current)await refresh();lock.current=false;if(mounted.current)setBusy(false);}
 };
 return <section aria-labelledby="production-ota-heading" aria-busy={busy} className="rounded-2xl border border-border bg-card p-4 shadow-sm md:p-5">
  <h2 id="production-ota-heading" className="font-semibold">Pembaruan Desktop Agent</h2>
  <label className="mt-2 flex max-w-xs flex-col gap-1 text-sm">Perangkat
   <select value={selected} disabled={busy} onChange={event=>setSelection(event.target.value)} className="min-h-10 rounded-lg border px-2">
    {live.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
   </select>
  </label>
  {!data||!device?<p role="status" className="mt-2 text-sm text-muted-foreground">Perangkat ini belum melaporkan OTA.</p>:<>
  <p className="text-sm text-muted-foreground">Terpasang: {data.installedVersion??'Belum terverifikasi'} · Tersedia: {offered?.version??'Tidak ada'}</p>
  <p role="status" className="mt-2 text-sm">{otaLabels[data.state as keyof typeof otaLabels]}</p>
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  <button type="button" className="mt-3 min-h-11 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" disabled={!mayQueue} onClick={()=>void queue()}>Update agent</button></>}
 </section>;
}
