"use client";
import {useEffect,useId,useRef,useState} from 'react';
import DesktopAgentDevicePicker from '@/components/DesktopAgentDevicePicker';
import { hasSelectedAgentDevice,type SelectableAgentDevice } from '@/lib/desktop-agent/device-picker';
import type {SettlementFiEvidence} from '@/lib/settlement/actual-result';
type Scope={company:string;year:number;period:number;deviceId:string};
type Job=Scope&{id:string;status:string;source?:string;createdAt?:string;fiRecheckAvailable?:boolean;result?:{status:string;orders:number|null;exceptionOrders:string[];reason?:string;fiEvidence?:SettlementFiEvidence}};
type Actual={postingEnabled:boolean;defaultDeviceId:string;companies:string[];devices:SelectableAgentDevice[];jobs:Job[]};
const label:Record<string,string>={QUEUED:'Antrean',RUNNING:'Berjalan',POSTING:'Izin posting diberikan',DONE:'Hasil diterima',EXPIRED:'Kedaluwarsa tanpa posting',UNVERIFIED:'Perlu verifikasi SAP',HELD:'Ditahan sebelum posting',NO_ORDERS:'Tidak ada order',ACTUAL_COMPLETED:'KO8G selesai',ACTUAL_EXCEPTION:'Ada exception',ACTUAL_UNVERIFIED:'Posting belum terverifikasi'};
function when(value?:string){
  const time=value?new Date(value):null;
  return time&&Number.isFinite(time.valueOf())?new Intl.DateTimeFormat('id-ID',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(time):'–';
}
export function FiDocumentDetails({result,company,year,period,jobId,canRecheck=false}:{result:NonNullable<Job['result']>;company?:string;year?:number;period?:number;jobId?:string;canRecheck?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null);
 const title=useId();
 const rows=result.fiEvidence?.rows??[];
 const linked=rows.filter(row=>row.status==='FI_LINKED').length;
 const total=result.orders;
 const needsFi=total!==null&&total>0&&(rows.length<total||rows.some(row=>row.status==='UNVERIFIED'));
 const [fiRequest,setFiRequest]=useState<'idle'|'sending'|'queued'|'error'>('idle');
 const [fiError,setFiError]=useState('');
 async function requestFi(){
   if(!jobId||!canRecheck||fiRequest==='sending'||fiRequest==='queued')return;
   setFiRequest('sending');
   try{
     const r=await fetch('/api/settlement-actual',{method:'POST',headers:{'Content-Type':'application/json'},
       body:JSON.stringify({action:'verifyFi',jobId})});
     if(!r.ok){
       const out=await r.json().catch(()=>null) as {error?:string}|null;
       setFiError(out?.error??'Permintaan verifikasi FI gagal. Coba lagi.');
       setFiRequest('error');return;
     }
     setFiRequest('queued');
   }catch{
     setFiError('Koneksi terputus. Coba lagi; permintaan tidak akan membuat job posting baru.');
     setFiRequest('error');
   }
 }
 return <>
   <button type="button" aria-haspopup="dialog" className="min-h-11 whitespace-nowrap rounded text-left font-semibold text-red-800 underline underline-offset-2"
     onClick={()=>dialog.current?.showModal()}>{total===null?'Lihat laporan':`${total} order dari KOC4`}</button>
   <dialog ref={dialog} aria-labelledby={title} onCancel={e=>e.stopPropagation()}
     className="m-auto max-h-[85dvh] w-[min(38rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-950 shadow-xl backdrop:bg-slate-900/40">
     <header className="flex flex-wrap items-start justify-between gap-2">
       <div><h4 id={title} className="text-base font-semibold">Laporan Settlement</h4>
         {company&&year&&period&&<p className="text-slate-600">Company {company} · {String(period).padStart(2,'0')}/{year}</p>}
       </div>
       <button type="button" className="min-h-11 rounded border border-slate-300 px-3 font-medium" onClick={()=>dialog.current?.close()}>Tutup</button>
     </header>
     <p className="my-3">{total===null?'Jumlah order tidak tersedia':`${total} order dari KOC4`}{rows.length>0&&` · ${linked} order dengan FI terverifikasi`}</p>
     <div className="overflow-x-auto rounded-lg border border-slate-200">
         <table className="w-full text-left">
           <thead className="bg-slate-100"><tr><th scope="col" className="px-3 py-2">No. order</th><th scope="col" className="px-3 py-2">No. dokumen FI</th></tr></thead>
           <tbody className="divide-y divide-slate-200">
             {rows.length===0&&<tr><td colSpan={2} className="px-3 py-3 text-slate-600">Daftar nomor order belum tersedia untuk job ini.</td></tr>}
             {rows.map(row=><tr key={row.order}>
             <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums">{row.order.replace(/^0+/,'')}</td>
             <td className="px-3 py-2 align-top tabular-nums">{row.status==='FI_LINKED'
               ? row.documents.map(doc=><span key={doc.number} className="block whitespace-nowrap">{doc.number}</span>)
               : row.status==='CO_ONLY'?'Tidak ada FI tertaut':'Belum terverifikasi'}</td>
           </tr>)}</tbody>
         </table>
       </div>
     {result.status==='ACTUAL_EXCEPTION'&&<p className="mt-3 break-words text-amber-900">
       {result.exceptionOrders?.length?`Order perlu diperiksa: ${result.exceptionOrders.join(', ')}`:'Nomor order exception belum teridentifikasi. Periksa log SAP.'}
     </p>}
     {rows.length>0&&total!==null&&rows.length<total&&<p className="mt-3 text-slate-600">{total-rows.length} order lainnya belum terverifikasi.</p>}
     {needsFi&&jobId&&<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
       <button type="button" className="min-h-11 rounded border border-red-700 px-3 font-semibold text-red-800 disabled:border-slate-300 disabled:text-slate-600"
         disabled={!canRecheck||fiRequest==='sending'||fiRequest==='queued'} onClick={()=>void requestFi()}>
         {fiRequest==='sending'?'Mengirim…':'Lengkapi dokumen FI'}
       </button>
       {fiRequest==='queued'?<p role="status" className="text-slate-700">Verifikasi dikirim ke Desktop Agent. Tidak ada posting ulang.</p>:
        fiRequest==='error'?<p role="alert" className="text-red-800">{fiError}</p>:
        <p className="text-slate-600">{canRecheck?'Hanya memeriksa FI dari order job ini.':'Verifikasi FI tidak tersedia untuk job ini.'}</p>}
     </div>}
   </dialog>
 </>;
}
export default function SettlementActualPanel({open,year,period,onFiscalChange}:{open:boolean;year:string;period:string;onFiscalChange?:(value:{year:string;period:string})=>void}){
 const [data,setData]=useState<Actual|null>(null);
 const [company,setCompany]=useState('');
 const [deviceId,setDeviceId]=useState<string|null>(null);
 const [review,setReview]=useState<Scope|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const reviewDialog=useRef<HTMLDialogElement>(null);
 const cancelReview=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  const el=reviewDialog.current;
  if(!el)return;
  if(open&&review&&!el.open){el.showModal();cancelReview.current?.focus();}
  else if((!open||!review)&&el.open)el.close();
 },[open,review]);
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
 return <section className="space-y-3" aria-label={onFiscalChange?'Minta settlement periode tertentu':'Contoh pilihan perangkat Settlement'}>
  <h3 className="font-semibold">{onFiscalChange?'Minta settlement periode tertentu':'Contoh pilihan perangkat Settlement'}</h3>
  {!data.postingEnabled&&<p className="text-sm text-slate-700">{onFiscalChange?'Posting SAP belum tersedia. Riwayat tetap dapat dilihat.':'Ini data contoh. Preview ini tidak memasukkan job dan tidak dapat posting ke SAP.'}</p>}
  <div className="flex flex-wrap items-end gap-2">
    <label className="flex flex-col gap-1 text-sm">Company code<select className="rounded border px-2 py-1" value={company} onChange={e=>setCompany(e.target.value)}>{data.companies.map(c=><option key={c}>{c}</option>)}</select></label>
    <label className="flex flex-col gap-1 text-sm">Perangkat SAP
      <DesktopAgentDevicePicker className="rounded border px-2 py-1" devices={data.devices} value={selectedId}
        onChange={id=>{setDeviceId(id);setReview(null);}} disabled={busy}/>
    </label>
    {onFiscalChange ? <>
      <label className="flex flex-col gap-1 text-sm">Periode fiskal<select className="rounded border px-2 py-1" value={Number(period)} onChange={e=>onFiscalChange({year,period:e.target.value})}>{Array.from({length:16},(_,i)=><option key={i+1} value={i+1}>{String(i+1).padStart(2,'0')}</option>)}</select></label>
      <label className="flex flex-col gap-1 text-sm">Tahun fiskal<input className="w-24 rounded border px-2 py-1" inputMode="numeric" maxLength={4} value={year} onChange={e=>onFiscalChange({year:e.target.value,period})}/></label>
    </> : <span className="text-sm">Periode {period.padStart(2,'0')}/{year}</span>}
    <button type="button" aria-haspopup="dialog" className="min-h-11 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy||running||!selected||!company||!/^20\d{2}$/.test(year)||!Number.isInteger(Number(period))||Number(period)<1||Number(period)>16}
      onClick={()=>{setMessage('');setReview({company,year:Number(year),period:Number(period),deviceId:selectedId});}}>{data.postingEnabled?'Run Settlement':'Tinjau perangkat'}</button>
  </div>
  <dialog ref={reviewDialog} aria-labelledby="settlement-posting-review-title" className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-5 text-sm shadow-xl backdrop:bg-slate-900/40"
    onCancel={e=>{e.preventDefault();e.stopPropagation();if(!busy)setReview(null);}}>
  {review && <>
    <h4 id="settlement-posting-review-title" className="mb-2 text-base font-semibold">{data.postingEnabled?'Konfirmasi posting SAP':'Tinjau simulasi'}</h4>
    <p>{data.postingEnabled?'Posting SAP':'Simulasi'} untuk company {review.company} periode {String(review.period).padStart(2,'0')}/{review.year}, melalui <strong>{reviewDevice?.name??'perangkat tidak tersedia'}</strong>?</p>
    {message&&<p role="alert" className="mt-2 text-red-800">{message}</p>}
    <div className="mt-4 flex justify-end gap-2">
      <button ref={cancelReview} type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>setReview(null)}>Batal</button>
      {data.postingEnabled&&<button type="button" className="rounded bg-red-700 px-3 py-2 font-semibold text-white disabled:opacity-50" disabled={busy||!reviewDevice||running} onClick={()=>void post(review)}>{busy?'Mengirim…':'Konfirmasi posting'}</button>}
    </div>
  </>}
  </dialog>
  {message&&!review&&<p role="status" className="text-sm">{message}</p>}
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
          {data.jobs.map(j=>{
            const reportable=j.result&&(j.result.status==='ACTUAL_COMPLETED'||j.result.status==='ACTUAL_EXCEPTION');
            const fiPending=!!reportable&&((j.result?.orders??0)>0)&&
              ((j.result?.fiEvidence?.rows.length??0)!==j.result?.orders||
              j.result?.fiEvidence?.rows.some(row=>row.status==='UNVERIFIED')===true);
            const device=data.devices.find(candidate=>candidate.id===j.deviceId);
            return <tr key={j.id}>
            <td className="whitespace-nowrap px-3 py-2 font-medium">{String(j.period).padStart(2,'0')}/{j.year}</td>
            <td className="px-3 py-2">{j.company}</td>
            <td className="px-3 py-2">{device?.name??"Tidak aktif"}</td>
            <td className="whitespace-nowrap px-3 py-2"><span className={'rounded-full px-2 py-1 font-medium '+(j.status==='UNVERIFIED'?'bg-amber-100 text-amber-900':j.status==='DONE'?'bg-emerald-50 text-emerald-900':'bg-slate-100 text-slate-800')}>{label[j.status]||j.status}</span></td>
            <td className="px-3 py-2">{j.source==='SCHEDULE'?'Jadwal':j.source==='MANUAL'?'Manual':'–'}</td>
            <td className="whitespace-nowrap px-3 py-2">{when(j.createdAt)}</td>
            <td className="px-3 py-0.5">
              {j.result ? <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span>{label[j.result.status]||j.result.status}</span>
                {fiPending&&<span className="text-amber-900">FI belum terverifikasi</span>}
                {reportable&&j.result?<><span aria-hidden="true">·</span><FiDocumentDetails result={j.result} company={j.company}
                  year={j.year} period={j.period} jobId={j.id} canRecheck={j.fiRecheckAvailable===true&&device?.revokedAt===null}/></>:
                  j.result.orders!==null&&<span>· {j.result.orders} order dari KOC4</span>}</div> :
                j.status==='QUEUED'?'Menunggu Desktop Agent':j.status==='RUNNING'?'Menyiapkan order SAP':j.status==='POSTING'?'Menunggu hasil SAP':j.status==='UNVERIFIED'?'Cek log SAP sebelum melanjutkan':'–'}
            </td>
          </tr>})}
          {!data.jobs.length&&<tr><td className="px-3 py-4 text-center text-slate-600" colSpan={7}>Belum ada job Settlement.</td></tr>}
        </tbody>
      </table>
    </div>
  </section>
 </section>;
}
