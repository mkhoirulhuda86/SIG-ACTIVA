'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {otaCanQueue,otaLabels,parseOtaListing} from './productionOtaView.mjs';
const endpoint='/api/admin/desktop-agents/ota';
type KnownDevice={id:string;name:string;revokedAt:string|null};
type Listing=NonNullable<ReturnType<typeof parseOtaListing>>;

export default function ProductionOtaCard({devices,disabled}:{devices:KnownDevice[];disabled:boolean}){
 const [supported,setSupported]=useState<boolean|null>(null);
 const device=devices.find(d=>!d.revokedAt);
 const url=device?endpoint+'?'+new URLSearchParams({deviceId:device.id}):null;
 const [data,setData]=useState<Listing|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const lock=useRef(false),generation=useRef(0),mounted=useRef(false),unavailable=useRef(false);
 const refresh=useCallback(async(signal?:AbortSignal)=>{
  if(!url)return;
  const run=++generation.current;
  try{
   const response=await fetch(url,{cache:'no-store',signal});
   if(response.status===404&&mounted.current&&run===generation.current&&!signal?.aborted)unavailable.current=true;
   const body=response.ok?parseOtaListing(await response.json()):null;
   if(mounted.current&&run===generation.current&&!signal?.aborted){setSupported(response.ok);setData(body);}
  }catch{if(mounted.current&&run===generation.current&&!signal?.aborted){setData(null);setSupported(false);}}
 },[url]);
 useEffect(()=>{
  mounted.current=true;unavailable.current=false;
  const ctrl=new AbortController();
  void refresh(ctrl.signal);
  const tick=setInterval(()=>{if(!lock.current&&!unavailable.current)void refresh(ctrl.signal);},10000);
  return()=>{mounted.current=false;++generation.current;ctrl.abort();clearInterval(tick);};
 },[refresh]);
 if(!device||!url||supported===false)return <p role="status" className="mt-3 text-sm">Status pembaruan belum tersedia.</p>;
 if(supported===null)return <p role="status" className="mt-3 text-sm">Memeriksa versi yang tersedia…</p>;
 const enrolled=data?.id===device.id?data:null;
 const offered=enrolled?.candidateRelease??enrolled?.availableRelease;
 const mayQueue=!disabled&&!busy&&otaCanQueue(enrolled);
 const submit=async()=>{
  if(!offered||!mayQueue||lock.current)return;
  lock.current=true;++generation.current;setBusy(true);setError('');setNotice('');
  let registered=false;
  const post=(action:'publish'|'enqueue')=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,releaseId:offered.id}),cache:'no-store'});
  try{
   if(enrolled?.candidateRelease){
    const result=await post('publish');
    if(result.status!==202){if(mounted.current)setError('Paket belum dapat disiapkan. Periksa status sebelum mencoba lagi.');return;}
    registered=true;
   }
   const response=await post('enqueue');
   if(response.status===202){if(mounted.current)setNotice('Update masuk antrean. Jangan tutup Desktop Agent.');}
   else if(mounted.current)setError(registered&&response.status===409?'Paket siap, tetapi agent atau antrean belum siap. Update belum dimulai.':response.status===409?'Antrean atau agent belum siap. Update belum dimulai.':'Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');
  }catch{if(mounted.current)setError('Perintah tidak terkonfirmasi. Periksa status sebelum mencoba lagi.');}
  finally{if(mounted.current)await refresh();lock.current=false;if(mounted.current)setBusy(false);}
 };
 return <section aria-label="Status pembaruan" aria-busy={busy} className="mt-3 border-t border-border pt-3">
  {enrolled?<><p className="mt-2 text-sm text-muted-foreground">Terpasang: {enrolled.installedVersion??'Belum terverifikasi'} · Tersedia: {offered?.version??'Tidak ada'}</p>
  <p role="status" className="mt-2 text-sm">{otaLabels[enrolled.state as keyof typeof otaLabels]}</p></>:<p role="status" className="mt-2 text-sm">Belum ada registrasi OTA yang terverifikasi untuk perangkat ini.</p>}
  {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
  <button type="button" className="mt-3 min-h-11 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" disabled={!mayQueue} onClick={()=>void submit()}>{busy?'Memproses…':'Mulai update'}</button>
  <p className="mt-2 text-sm text-muted-foreground">{disabled?'Update ditahan selama pekerjaan masih mengantre atau status belum terbaru.':'Desktop Agent akan mulai ulang otomatis saat antrean kosong.'}</p>
 </section>;
}
