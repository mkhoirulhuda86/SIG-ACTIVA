'use client';
import {useEffect,useRef,useState} from 'react';
export default function OtaOwnerPreview(){
 const once=useRef(false);
 const [status,setStatus]=useState('checking');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const queueLock=useRef(false);
 const ordinal=status==='READY_1'?1:status==='READY_2'?2:null;
 const labels:Record<string,string>={checking:'Memeriksa akses uji…',UNAVAILABLE:'Akses uji tidak tersedia.',READY_1:'Siap mengirim update ke agent uji.',PENDING_1:'Update sedang diproses.',READY_2:'Update berhasil. Uji pemulihan versi siap dijalankan.',PENDING_2:'Uji pemulihan versi sedang diproses.',COMPLETE:'Update dan pemulihan versi berhasil.',BLOCKED:'Hasil uji tidak sesuai. Uji dihentikan.'};
 async function read(){
  try{const r=await fetch('/ota-preview/session',{cache:'no-store'});const j=await r.json();setStatus(r.ok&&typeof j.status==='string'?j.status:'UNAVAILABLE');}
  catch{setStatus('UNAVAILABLE');}
 }
 useEffect(()=>{
  if(once.current)return;once.current=true;
  const token=new URLSearchParams(window.location.hash.slice(1)).get('grant')??'';
  if(window.location.hash)window.history.replaceState(null,'',window.location.pathname);
  void (async()=>{
   try{
    if(token){if(!/^[a-f0-9]{64}$/.test(token)){setStatus('UNAVAILABLE');return;}
    const r=await fetch('/ota-preview/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store'});
    if(!r.ok){setStatus('UNAVAILABLE');return;}}
    await read();
   }catch{setStatus('UNAVAILABLE');}
  })();
 },[]);
 async function queue(){
  if(queueLock.current||ordinal===null)return;queueLock.current=true;setBusy(true);
  setError('');
  try{const r=await fetch('/ota-preview/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ordinal}),cache:'no-store'});
   if(!r.ok){const data=await r.json().catch(()=>null);setError(data?.reason==='NOT_READY'?'Agent uji belum siap. Segarkan status sebelum mencoba lagi.':`Perintah update tidak diterima (${r.status}).`);return;}
   await read();}
  catch{setError('Perintah update tidak terkonfirmasi. Segarkan status sebelum mencoba lagi.');}
  finally{queueLock.current=false;setBusy(false);}
 }
 return <main><h1>Uji OTA SIG Activa</h1><p role="status">{labels[status]??labels.UNAVAILABLE}</p>{error&&<p role="alert">{error}</p>}<button type="button" disabled={busy||ordinal===null} onClick={()=>void queue()}>{ordinal===2?'Uji pemulihan versi':'Update agent uji'}</button> <button type="button" disabled={busy} onClick={()=>void read()}>Segarkan status</button></main>;
}
