'use client';
import {useCallback,useEffect,useState} from 'react';

type Job={id:string;period:string;status:string;errorCode?:string;preview?:{accountCount:number;transactionCount:number;note:string}};
type Device={id:string;name:string};
export default function OiExpStagingPreview(){
 const [jobs,setJobs]=useState<Job[]>([]);
 const [devices,setDevices]=useState<Device[]>([]);
 const [deviceId,setDevice]=useState('');
 const [month,setMonth]=useState('');
 const [error,setError]=useState('');
 const [ready,setReady]=useState(false);
 const [busy,setBusy]=useState(false);
 const load=useCallback(async()=>{
  try{
   const r=await fetch('/api/fluktuasi/oi-exp-pilot',{cache:'no-store'});
   if(!r.ok){setReady(false);setError('Pilot hanya tersedia di staging untuk pengguna yang berwenang.');return;}
   const b=await r.json();
   setJobs(b.jobs);setDevices(b.devices);setReady(true);setError('');
  }catch{setError('Staging tidak dapat dihubungi.');}
 },[]);
 useEffect(()=>{void load();},[load]);
 async function enqueue(){
  setBusy(true);setError('');
  try{
   const r=await fetch('/api/fluktuasi/oi-exp-pilot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'enqueue',period:month.replace('-','.'),deviceId})});
   if(!r.ok){setError((await r.json()).error||'Job gagal dibuat.');return;}
   await load();
  }catch{setError('Staging tidak dapat dihubungi.');}finally{setBusy(false);}
 }
 return <main className="p-6 space-y-4">
  <h1 className="text-xl font-semibold">Pilot Fluktuasi OI/EXP</h1>
  <p>FAGLL03 All Items · Company code 2000, 7900, 7000. Pilot ini hanya membuat pratinjau dari data simulasi.</p>
  {error&&<p role="alert">{error}</p>}
  {ready&&<>
   <div className="flex flex-wrap gap-3 items-end">
    <label>Periode <input className="border p-2" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
    <label>Desktop agent <select className="border p-2" value={deviceId} onChange={e=>setDevice(e.target.value)}><option value="">Pilih perangkat staging</option>{devices.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
    <button className="border rounded px-3 py-2" disabled={!month||!deviceId||busy} onClick={()=>void enqueue()}>Antrekan simulasi</button>
    <button className="border rounded px-3 py-2" onClick={()=>void load()}>Muat ulang</button>
   </div>
   <table className="min-w-full border text-left"><thead><tr><th>Periode</th><th>Status</th><th>Catatan</th></tr></thead><tbody>{jobs.map(j=><tr key={j.id}><td>{j.period}</td><td>{j.status==='PREVIEW'?'Pratinjau siap':j.status==='RUNNING'?'Diproses':j.status==='QUEUED'?'Antrean':'Gagal'}</td><td>{j.preview?j.preview.accountCount+' akun · '+j.preview.transactionCount+' baris simulasi':j.errorCode??''}</td></tr>)}</tbody></table>
  </>}
 </main>;
}
