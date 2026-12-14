"use client";
import {useEffect,useState} from 'react';
import DesktopAgentDevicePicker from '@/components/DesktopAgentDevicePicker';
import { hasSelectedAgentDevice,type SelectableAgentDevice } from '@/lib/desktop-agent/device-picker';
import type {SettlementFiEvidence} from '@/lib/settlement/actual-result';
type Scope={company:string;year:number;period:number;deviceId:string};
type Job=Scope&{id:string;status:string;source?:string;createdAt?:string;result?:{status:string;orders:number|null;exceptionOrders:string[];reason?:string;fiEvidence?:SettlementFiEvidence}};
type Actual={postingEnabled:boolean;defaultDeviceId:string;companies:string[];devices:SelectableAgentDevice[];jobs:Job[]};
const label:Record<string,string>={QUEUED:'Antrean',RUNNING:'Berjalan',POSTING:'Izin posting diberikan',DONE:'Hasil diterima',EXPIRED:'Kedaluwarsa tanpa posting',UNVERIFIED:'Perlu verifikasi SAP',HELD:'Ditahan sebelum posting',NO_ORDERS:'Tidak ada order',ACTUAL_COMPLETED:'KO8G selesai',ACTUAL_EXCEPTION:'Ada exception',ACTUAL_UNVERIFIED:'Posting belum terverifikasi'};
function when(value?:string){
  const time=value?new Date(value):null;
  return time&&Number.isFinite(time.valueOf())?new Intl.DateTimeFormat('id-ID',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(time):'–';
}
export function FiDocumentDetails({result}:{result:NonNullable<Job['result']>}){
 const rows=result.fiEvidence?.rows??[];
 const checked=rows.filter(row=>row.status!=='UNVERIFIED').length;
 const total=result.orders??0;
 if(!rows.length)return <p className="text-slate-600">Nomor FI belum terverifikasi.</p>;
 return <details className="mt-1">
   <summary className="cursor-pointer rounded font-medium text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2">Dokumen FI · {checked}/{total} order diverifikasi</summary>
   <ul className="mt-2 space-y-2">
     {rows.map(row=><li key={row.order}>
       <span className="font-medium">Order {row.order.replace(/^0+/,'')}</span>{': '}
       {row.status==='FI_LINKED'?row.documents.map(doc=>doc.number).join(', ')
       :row.status==='CO_ONLY'?'Tidak ada FI tertaut pada dokumen CO':'Belum terverifikasi'}
       {row.documents.some(doc=>doc.source==='ACCOUNTING_DOCUMENTS')&&<span className="block text-slate-600">Tertaut di Accounting Documents</span>}
     </li>)}
   </ul>
   {rows.length<total&&<p className="mt-2 text-slate-600">{total-rows.length} order lainnya belum terverifikasi.</p>}
 </details>;
}
export default function SettlementActualPanel({open,year,period}:{open:boolean;year:string;period:string}){
 const [data,setData]=useState<Actual|null>(null);
 const [company,setCompany]=useState('');
 const [deviceId,setDeviceId]=useState<string|null>(null);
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
  if(!data?.postingEnabled||!hasSelectedAgentDevice(data.devices,scope.deviceId)){
   setMessage('Perangkat tidak tersedia atau preview tidak dapat posting.');
   return;
  }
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
 if(!data)return <section id="settlement-actual-queue" className="rounded-lg border border-slate-200 p-3" aria-label="Antrean dan histori Settlement"><h3 className="font-semibold">Antrean &amp; histori job</h3><p className="text-sm text-slate-600">{message||"Antrean Production Run belum tersedia."}</p></section>;
 const selectedId=deviceId??(hasSelectedAgentDevice(data.devices,data.defaultDeviceId)?data.defaultDeviceId:'');
 const selected=hasSelectedAgentDevice(data.devices,selectedId);
 const reviewDevice=data.devices.find(device=>device.id===review?.deviceId&&!device.revokedAt);
 const running=data.jobs.some(j=>['RUNNING','POSTING','UNVERIFIED','QUEUED'].includes(j.status));
 return <section className="space-y-3 rounded-xl border border-red-200 bg-white p-3" aria-label="Production Run">
  <h3 className="font-semibold">{data.postingEnabled?'Production Run':'Contoh pilihan perangkat Settlement'}</h3>
  <p className="text-sm text-slate-700">{data.postingEnabled?'KO8G akan menjalankan posting SAP. Hasil yang belum pasti ditahan dan tidak otomatis diulang.':'Ini data contoh. Preview ini tidak memasukkan job dan tidak dapat posting ke SAP.'}</p>
  <div className="flex flex-wrap items-end gap-2">
    <label className="text-sm">Company code<select className="ml-2 rounded border px-2 py-1" value={company} onChange={e=>setCompany(e.target.value)}>{data.companies.map(c=><option key={c}>{c}</option>)}</select></label>
    <label className="flex flex-col gap-1 text-sm">Perangkat SAP
      <DesktopAgentDevicePicker className="rounded border px-2 py-1" devices={data.devices} value={selectedId}
        onChange={id=>{setDeviceId(id);setReview(null);}} disabled={busy}/>
    </label>
    <span className="text-sm">Periode {period.padStart(2,'0')}/{year}</span>
    <button type="button" className="rounded-lg border border-red-600 px-3 py-2 text-sm font-semibold text-red-800 disabled:opacity-50" disabled={busy||running||!selected||!company||!/^20\d{2}$/.test(year)||!Number.isInteger(Number(period))||Number(period)<1||Number(period)>16}
      onClick={()=>setReview({company,year:Number(year),period:Number(period),deviceId:selectedId})}>{data.postingEnabled?'Siapkan Production Run':'Tinjau perangkat'}</button>
  </div>
  {review && <div className="rounded-lg bg-amber-50 p-3 text-sm">
    <p>{data.postingEnabled?'Posting SAP':'Simulasi'} untuk company {review.company} periode {String(review.period).padStart(2,'0')}/{review.year}, melalui <strong>{reviewDevice?.name??'perangkat tidak tersedia'}</strong>?</p>
    <button type="button" className="mt-2 rounded bg-red-700 px-3 py-2 font-semibold text-white" disabled={busy||!data.postingEnabled||!reviewDevice||running} onClick={()=>void post(review)}>Konfirmasi posting</button>
    <button type="button" className="ml-2 px-3 py-2" disabled={busy} onClick={()=>setReview(null)}>Batal</button>
  </div>}
  {message&&<p role="status" className="text-sm">{message}</p>}
  {running&&<p className="text-sm text-slate-700">Selesaikan atau verifikasi job yang masih terbuka lebih dulu.</p>}
  <section className="space-y-2 rounded-lg border border-slate-200" id="settlement-actual-queue" aria-label="Antrean dan histori Settlement">
    <header className="px-3 pt-3"><h4 className="font-semibold">Antrean &amp; histori job</h4>
      <p className="text-xs text-slate-600">Job Production Run terbaru, diperbarui otomatis setiap 10 detik.</p></header>
    <div className="max-h-64 overflow-auto">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 z-[1] bg-slate-100 text-slate-700"><tr>
          {['Periode','Company','Perangkat','Status','Sumber','Diminta (WIB)','Catatan'].map(h=><th scope="col" className="whitespace-nowrap px-3 py-2" key={h}>{h}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {data.jobs.map(j=><tr key={j.id}>
            <td className="whitespace-nowrap px-3 py-2 font-medium">{String(j.period).padStart(2,'0')}/{j.year}</td>
            <td className="px-3 py-2">{j.company}</td>
            <td className="px-3 py-2">{data.devices.find(device=>device.id===j.deviceId)?.name??"Tidak aktif"}</td>
            <td className="whitespace-nowrap px-3 py-2"><span className={'rounded-full px-2 py-1 font-medium '+(j.status==='UNVERIFIED'?'bg-amber-100 text-amber-900':j.status==='DONE'?'bg-emerald-50 text-emerald-900':'bg-slate-100 text-slate-800')}>{label[j.status]||j.status}</span></td>
            <td className="px-3 py-2">{j.source==='SCHEDULE'?'Jadwal':j.source==='MANUAL'?'Manual':'–'}</td>
            <td className="whitespace-nowrap px-3 py-2">{when(j.createdAt)}</td>
            <td className="min-w-40 px-3 py-2">
              {j.result ? <><p>{label[j.result.status]||j.result.status}{j.result.orders!==null?' · '+j.result.orders+' order':''}</p>
                {!!j.result.exceptionOrders?.length&&<p className="break-words">Order perlu diperiksa: {j.result.exceptionOrders.join(', ')}</p>}
                {j.result.status==='ACTUAL_EXCEPTION'&&!j.result.exceptionOrders?.length&&<p>Nomor order belum teridentifikasi. Periksa log SAP.</p>}
                {(j.result.status==='ACTUAL_COMPLETED'||j.result.status==='ACTUAL_EXCEPTION')&&<FiDocumentDetails result={j.result}/>}</> :
                j.status==='QUEUED'?'Menunggu Desktop Agent':j.status==='RUNNING'?'Menyiapkan order SAP':j.status==='POSTING'?'Menunggu hasil SAP':j.status==='UNVERIFIED'?'Cek log SAP sebelum melanjutkan':'–'}
            </td>
          </tr>)}
          {!data.jobs.length&&<tr><td className="px-3 py-4 text-center text-slate-600" colSpan={7}>Belum ada job Settlement.</td></tr>}
        </tbody>
      </table>
    </div>
  </section>
 </section>;
}
