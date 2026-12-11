"use client";
import {useEffect,useState} from 'react';
type Scope={company:string;year:number;period:number};
type Job=Scope&{id:string;status:string;result?:{status:string;orders:number|null;exceptionOrders:string[];reason?:string}};
type Actual={companies:string[];jobs:Job[]};
const label:Record<string,string>={QUEUED:'Antrean',RUNNING:'Berjalan',POSTING:'Izin posting diberikan',DONE:'Hasil diterima',EXPIRED:'Kedaluwarsa tanpa posting',UNVERIFIED:'Perlu verifikasi SAP',HELD:'Ditahan sebelum posting',NO_ORDERS:'Tidak ada order',ACTUAL_COMPLETED:'KO8G selesai',ACTUAL_EXCEPTION:'Ada exception',ACTUAL_UNVERIFIED:'Posting belum terverifikasi'};
export default function SettlementActualPanel({open,year,period}:{open:boolean;year:string;period:string}){
 const [data,setData]=useState<Actual|null>(null);
 const [company,setCompany]=useState('');
 const [review,setReview]=useState<Scope|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 useEffect(()=>{
  if(!open)return;
  const ctrl=new AbortController();
  let loading=false;
  async function refresh(){
   if(loading||ctrl.signal.aborted)return;
   loading=true;
   try{
    const r=await fetch('/api/settlement-actual',{cache:'no-store',signal:ctrl.signal});
    if(r.status===404){setData(null);clearInterval(timer);return;}
    if(!r.ok)throw Error();
    const value=await r.json() as Actual;
    if(ctrl.signal.aborted)return;
    setData(value);
    setCompany(c=>value.companies.includes(c)?c:value.companies[0]||'');
   }catch{if(!ctrl.signal.aborted)setMessage('Status Production Run belum dapat dibaca.');}
   finally{loading=false;}
  }
  const timer=setInterval(()=>{void refresh();},10000);void refresh();
  return()=>{clearInterval(timer);ctrl.abort();};
 },[open]);
 async function post(scope:Scope){
  setBusy(true);setMessage('');
  try{
   const r=await fetch('/api/settlement-actual',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...scope,ack:'POST'})});
   const out=await r.json() as {error?:string};
   if(!r.ok)throw Error(out.error||'Permintaan tidak diterima.');
   setReview(null);setMessage('Job Production Run masuk antrean. Jangan kirim ulang.');
   const refresh=await fetch('/api/settlement-actual',{cache:'no-store'});
   if(refresh.ok)setData(await refresh.json() as Actual);
  }catch(e){setMessage(e instanceof Error?e.message:'Koneksi terputus. Periksa antrean sebelum mengulang.');}
  finally{setBusy(false);}
 }
 if(!data)return null;
 const running=data.jobs.some(j=>['RUNNING','POSTING','UNVERIFIED','QUEUED'].includes(j.status));
 return <section className="space-y-3 rounded-xl border border-red-200 bg-white p-3" aria-label="Production Run">
  <h3 className="font-semibold">Production Run</h3>
  <p className="text-sm text-slate-700">KO8G akan menjalankan posting SAP. Hasil yang belum pasti ditahan untuk diperiksa, tidak otomatis diulang.</p>
  <div className="flex flex-wrap items-end gap-2">
    <label className="text-sm">Company code<select className="ml-2 rounded border px-2 py-1" value={company} onChange={e=>setCompany(e.target.value)}>{data.companies.map(c=><option key={c}>{c}</option>)}</select></label>
    <span className="text-sm">Periode {period.padStart(2,'0')}/{year}</span>
    <button type="button" className="rounded-lg border border-red-600 px-3 py-2 text-sm font-semibold text-red-800 disabled:opacity-50" disabled={busy||running||!company||!/^20\d{2}$/.test(year)||!Number.isInteger(Number(period))||Number(period)<1||Number(period)>16}
      onClick={()=>setReview({company,year:Number(year),period:Number(period)})}>Siapkan Production Run</button>
  </div>
  {review && <div className="rounded-lg bg-amber-50 p-3 text-sm">
    <p>Posting SAP untuk company {review.company} periode {String(review.period).padStart(2,'0')}/{review.year}?</p>
    <button type="button" className="mt-2 rounded bg-red-700 px-3 py-2 font-semibold text-white" disabled={busy} onClick={()=>void post(review)}>Konfirmasi posting</button>
    <button type="button" className="ml-2 px-3 py-2" disabled={busy} onClick={()=>setReview(null)}>Batal</button>
  </div>}
  {message&&<p role="status" className="text-sm">{message}</p>}
  {running&&<p className="text-sm text-slate-700">Selesaikan atau verifikasi job yang masih terbuka lebih dulu.</p>}
  <ul className="divide-y text-sm">{data.jobs.map(j=><li key={j.id} className="py-2">
    <div><strong>{j.company} · {String(j.period).padStart(2,'0')}/{j.year}</strong> · {label[j.status]||j.status}</div>
    {j.result && <div>{label[j.result.status]||j.result.status}{j.result.orders!==null?' · '+j.result.orders+' order':''}</div>}
    {!!j.result?.exceptionOrders?.length&&<div>Order perlu diperiksa: {j.result.exceptionOrders.join(', ')}</div>}
    {j.result?.status==='ACTUAL_EXCEPTION'&&!j.result.exceptionOrders?.length&&<div>Nomor order belum teridentifikasi. Periksa log SAP.</div>}
  </li>)}</ul>
 </section>;
}
