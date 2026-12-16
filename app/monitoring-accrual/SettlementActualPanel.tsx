"use client";
import {useEffect,useRef,useState} from 'react';
import {settlementHistoryClearCutoff, settlementHistoryIsVisible} from '@/lib/settlement/history-display.mjs';
import {settlementSuccessCount} from '@/lib/settlement/actual-result';
import DesktopAgentDevicePicker from '@/components/DesktopAgentDevicePicker';
import { hasSelectedAgentDevice,type SelectableAgentDevice } from '@/lib/desktop-agent/device-picker';
const historyColumns=['Periode','Company','Perangkat','Status','Sumber','Diminta (WIB)','Catatan'] as const;
const columnMinimums=[80,88,96,96,81,112,96] as const;
const maximumColumnWidth=1024;
const boundWidth=(v:number,index:number)=>Math.min(maximumColumnWidth,Math.max(columnMinimums[index],v));

type Scope={company:string;year:number;period:number;deviceId:string};
type Outcome={status:string;processedOrders?:number|null;orders?:number|null;executed?:boolean|null};
type Job=Scope&{id:string;status:string;source?:string;createdAt?:string;updatedAt?:string;result?:Outcome;preparedOrderCount?:number|null};
type Actual={historyViewerId?:number;postingEnabled:boolean;defaultDeviceId:string;companies:string[];devices:SelectableAgentDevice[];jobs:Job[]};
const HISTORY_PAGE_SIZE=6;
const pageButton='min-h-11 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 disabled:opacity-50';
const label:Record<string,string>={QUEUED:'Antrean',RUNNING:'Berjalan',POSTING:'Izin posting diberikan',DONE:'Hasil diterima',EXPIRED:'Kedaluwarsa tanpa posting',UNVERIFIED:'Perlu verifikasi SAP',HELD:'Ditahan sebelum posting',NO_ORDERS:'Tidak ada order',ACTUAL_COMPLETED:'KO8G selesai',ACTUAL_EXCEPTION:'Ada exception',ACTUAL_UNVERIFIED:'Posting belum terverifikasi'};
function outcomeInStatus(result?:Outcome){
 return result?.status==='ACTUAL_COMPLETED'||result?.status==='ACTUAL_EXCEPTION'||result?.status==='NO_ORDERS';
}
function when(value?:string){
  const time=value?new Date(value):null;
  return time&&Number.isFinite(time.valueOf())?new Intl.DateTimeFormat('id-ID',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(time):'–';
}
const openPriority=['POSTING','RUNNING','QUEUED'] as const;
export function settlementScopeQueueStatus(jobs:Job[],scope:Pick<Scope,'company'|'year'|'period'>){
 return openPriority.find(status=>jobs.some(j=>j.status===status&&j.company===scope.company&&j.year===scope.year&&j.period===scope.period));
}
export function SettlementHistoryNote({result,preparedOrderCount}:{result:Outcome;preparedOrderCount?:number|null}){
 const count=settlementSuccessCount(result,preparedOrderCount);
 if(result.status==='NO_ORDERS')return <span>Tidak ada order · 0 order</span>;
 if(result.status==='ACTUAL_COMPLETED'||result.status==='ACTUAL_EXCEPTION'){
   const status=result.status==='ACTUAL_EXCEPTION'?'Ada exception':'KO8G selesai';
   return <span>{status} · {count===null?'Jumlah berhasil belum terbaca':`${count} order berhasil diproses`}</span>;
 }
 return <span>{label[result.status]||'Periksa status SAP'}</span>;
}
export default function SettlementActualPanel({open,year,period,onFiscalChange}:{open:boolean;year:string;period:string;onFiscalChange?:(value:{year:string;period:string})=>void}){
  const historyTable=useRef<HTMLTableElement>(null);
  const [columnWidths,setColumnWidths]=useState<number[]|null>(null);
  const columnDrag=useRef<{id:number;index:number;x:number;widths:number[]}|null>(null);
  const measureColumns=()=>columnWidths??Array.from(historyTable.current?.tHead?.rows[0]?.cells??[],
    (cell,index)=>boundWidth(Math.ceil(cell.getBoundingClientRect().width),index));
  const resizeColumn=(widths:number[],index:number,width:number)=>{
    if(widths.length!==historyColumns.length)return;
    setColumnWidths(widths.map((w,i)=>i===index?boundWidth(width,index):w));
  };
 const [data,setData]=useState<Actual|null>(null);
 const [company,setCompany]=useState('');
 const [deviceId,setDeviceId]=useState<string|null>(null);
 const [review,setReview]=useState<Scope|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [readFailed,setReadFailed]=useState(false);
 const [historyPage,setHistoryPage]=useState(0);
 const [historyDisplay,setHistoryDisplay]=useState<{key:string;before:number}|null>(null);
 const historyKey=data?.historyViewerId ? `sig-activa:settlement-history:v1:${data.historyViewerId}` : '';
 useEffect(()=>{
  if(!historyKey)return;
  let before=0;
  try{
   const saved=Number(window.localStorage.getItem(historyKey));
   if(Number.isSafeInteger(saved)&&saved>0)before=saved;
  }catch{/* History stays available when storage is blocked. */}
  setHistoryDisplay({key:historyKey,before});
 },[historyKey]);
 function restoreHistory(){
  if(!historyKey||historyDisplay?.key!==historyKey)return;
  try{window.localStorage.removeItem(historyKey);}
  catch{setMessage('Pengaturan riwayat tidak dapat disimpan oleh browser.');return;}
  setHistoryDisplay({key:historyKey,before:0});
  setHistoryPage(0);
  setMessage('Riwayat Settlement ditampilkan kembali.');
 }
 function clearHistory(){
  if(!historyKey||historyDisplay?.key!==historyKey||!data?.postingEnabled)return;
  const next=settlementHistoryClearCutoff(data.jobs,historyDisplay.before);
  if(next<=historyDisplay.before)return;
  if(!window.confirm('Sembunyikan riwayat job Settlement yang sudah selesai untuk akun ini di browser ini? Job aktif atau yang masih perlu verifikasi tetap ditampilkan. Data dan jadwal Settlement tidak dihapus.'))return;
  try{window.localStorage.setItem(historyKey,String(next));}
  catch{setMessage('Riwayat tidak diubah karena browser tidak dapat menyimpan pengaturan.');return;}
  setHistoryDisplay({key:historyKey,before:next});
  setHistoryPage(0);
  setMessage('Riwayat selesai disembunyikan. Job aktif dan yang perlu verifikasi tetap tampil.');
 }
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
    setReadFailed(false);
    setCompany(c=>value.companies.includes(c)?c:value.companies[0]||'');
   }catch{if(!ctrl.signal.aborted)setReadFailed(true);}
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
  if(settlementScopeQueueStatus(data.jobs,scope)){
   setMessage('Company dan periode ini sudah punya job terbuka.');
   return;
  }
  setBusy(true);setMessage('');
  try{
   const r=await fetch('/api/settlement-actual',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...scope,ack:'POST'})});
   const out=await r.json() as {error?:string};
   if(!r.ok)throw Error(out.error||'Permintaan tidak diterima.');
   setReview(null);setHistoryPage(0);setMessage('Job Production Run masuk antrean. Jangan kirim ulang.');
   const refresh=await fetch('/api/settlement-actual',{cache:'no-store'});
   if(refresh.ok){setData(await refresh.json() as Actual);setReadFailed(false);}
  }catch(e){setMessage(e instanceof Error?e.message:'Koneksi terputus. Periksa antrean sebelum mengulang.');}
  finally{setBusy(false);}
 }
 if(!data)return <section id="settlement-actual-queue" className="rounded-lg border border-slate-200 p-3" aria-label="Antrean dan histori Settlement"><h3 className="font-semibold">Antrean &amp; histori job</h3><p className="text-sm text-slate-600">{message||(readFailed?'Antrean tidak dapat dimuat. Sistem akan mencoba lagi.':'Antrean Production Run belum tersedia.')}</p></section>;
 const historyBefore=historyDisplay?.key===historyKey ? historyDisplay.before : 0;
 const visibleJobs=data.jobs.filter(job=>settlementHistoryIsVisible(job,historyBefore));
 const canClearHistory=Boolean(historyKey&&historyDisplay?.key===historyKey&&data.postingEnabled&&settlementHistoryClearCutoff(data.jobs,historyBefore)>historyBefore);
 const pages=Math.max(1,Math.ceil(visibleJobs.length/HISTORY_PAGE_SIZE));
 const page=Math.min(historyPage,pages-1);
 const first=page*HISTORY_PAGE_SIZE;
 const pageJobs=visibleJobs.slice(first,first+HISTORY_PAGE_SIZE);
 const selectedId=deviceId??(hasSelectedAgentDevice(data.devices,data.defaultDeviceId)?data.defaultDeviceId:'');
 const selected=hasSelectedAgentDevice(data.devices,selectedId);
 const reviewDevice=data.devices.find(device=>device.id===review?.deviceId&&!device.revokedAt);
 const selectedStatus=settlementScopeQueueStatus(data.jobs,{company,year:Number(year),period:Number(period)});
 const selectedScopeBusy=Boolean(selectedStatus);
 const reviewScopeBusy=Boolean(review&&settlementScopeQueueStatus(data.jobs,review));
 return <section className="space-y-3" aria-label={onFiscalChange?'Settlement Manual':'Contoh pilihan perangkat Settlement'}>
  <h3 className="font-semibold">{onFiscalChange?'Settlement Manual':'Contoh pilihan perangkat Settlement'}</h3>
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
    <button type="button" aria-haspopup="dialog" className="min-h-11 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy||selectedScopeBusy||!selected||!company||!/^20\d{2}$/.test(year)||!Number.isInteger(Number(period))||Number(period)<1||Number(period)>16}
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
      {data.postingEnabled&&<button type="button" className="rounded bg-red-700 px-3 py-2 font-semibold text-white disabled:opacity-50" disabled={busy||!reviewDevice||reviewScopeBusy} onClick={()=>void post(review)}>{busy?'Mengirim…':'Konfirmasi posting'}</button>}
    </div>
  </>}
  </dialog>
  {message&&!review&&<p role="status" className="text-sm">{message}</p>}
  {!message&&!review&&selectedStatus&&<p role="status" className="text-sm text-slate-700">
    Job untuk company dan periode ini masih aktif. Tunggu sampai selesai untuk menjalankan lagi.
  </p>}
  {readFailed&&<p role="status" className="text-sm text-slate-600">Antrean belum bisa diperbarui. Sistem akan mencoba lagi.</p>}
  <section className="rounded-lg border border-slate-200" id="settlement-actual-queue" aria-label="Antrean dan histori Settlement">
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
      <div><h4 id="settlement-history-heading" className="text-sm font-semibold">Antrean &amp; histori job</h4>
        <p className="text-xs text-slate-600">Diperbarui otomatis setiap 10 detik.</p></div>
      <div className="flex flex-wrap gap-1.5">
        {historyKey&&data.postingEnabled&&<button type="button" className={pageButton} disabled={!canClearHistory||busy} onClick={clearHistory}>Bersihkan histori</button>}
        {historyBefore>0&&<button type="button" className={pageButton} disabled={busy} onClick={restoreHistory}>Tampilkan lagi</button>}
        <button type="button" className={pageButton} aria-disabled={!columnWidths} onClick={()=>setColumnWidths(null)}>Sesuaikan otomatis</button>
      </div>
      <span id="settlement-column-help" className="sr-only">Geser batas kolom atau tekan panah kiri dan kanan untuk mengatur lebar. Tekan Enter untuk kembali ke lebar otomatis.</span>
    </header>
    <div aria-labelledby="settlement-history-heading" role="region" tabIndex={0}
      className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-red-700">
      <table ref={historyTable} className={columnWidths?'table-fixed text-left text-xs':'w-full text-left text-xs'}
        style={columnWidths?{width:columnWidths.reduce((sum,w)=>sum+w,0)}:undefined}>
        <colgroup>{historyColumns.map((h,index)=><col key={h} style={columnWidths?{width:columnWidths[index]}:undefined}/>)}</colgroup>
        <thead className="bg-slate-100 text-slate-700"><tr>
          {historyColumns.map((h,index)=><th scope="col" className="relative whitespace-nowrap py-2 pl-3 pr-7" key={h}>{h}
            <span role="separator" tabIndex={0} aria-orientation="vertical" aria-label={`Lebar kolom ${h}`} aria-describedby="settlement-column-help"
              aria-valuemin={columnMinimums[index]} aria-valuemax={maximumColumnWidth}
              aria-valuenow={columnWidths?.[index]} aria-valuetext={columnWidths?`${columnWidths[index]} piksel`:'Otomatis'}
              className="absolute inset-y-0 right-0 flex w-6 cursor-col-resize touch-none select-none items-center justify-center rounded-sm hover:bg-slate-200 focus-visible:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-red-700"
              onPointerDown={e=>{
                if(e.button!==0||!e.isPrimary)return;
                columnDrag.current={id:e.pointerId,index,x:e.clientX,widths:measureColumns()};
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e=>{
                const d=columnDrag.current;
                if(d?.id===e.pointerId&&d.index===index&&e.clientX!==d.x)resizeColumn(d.widths,index,d.widths[index]+e.clientX-d.x);
                else if(d?.id===e.pointerId&&d.index===index&&d.widths.length===historyColumns.length&&columnWidths)resizeColumn(d.widths,index,d.widths[index]);
              }}
              onLostPointerCapture={()=>{columnDrag.current=null;}}
              onKeyDown={e=>{
                if(e.key==='Enter'){e.preventDefault();setColumnWidths(null);return;}
                const step=e.key==='ArrowRight'?16:e.key==='ArrowLeft'?-16:0;
                if(!step)return;
                e.preventDefault();
                const widths=measureColumns();
                resizeColumn(widths,index,widths[index]+step);
              }}><span aria-hidden="true" className="h-4 w-px bg-slate-500"/></span>
          </th>)}
        </tr></thead>
        <tbody className="divide-y divide-slate-100">
          {pageJobs.map(j=>{
            const device=data.devices.find(candidate=>candidate.id===j.deviceId);
            return <tr key={j.id}>
            <td className="whitespace-nowrap px-3 py-2 font-medium">{String(j.period).padStart(2,'0')}/{j.year}</td>
            <td className="px-3 py-2">{j.company}</td>
            <td className="break-words px-3 py-2">{device?.name??"Tidak aktif"}</td>
            <td className="break-words px-3 py-2">
              {j.result&&outcomeInStatus(j.result)
                ? <span className={'inline-block rounded-lg px-2 py-1 font-medium '+(j.result.status==='ACTUAL_EXCEPTION'?'bg-amber-100 text-amber-900':'bg-emerald-50 text-emerald-900')}><SettlementHistoryNote result={j.result} preparedOrderCount={j.preparedOrderCount}/></span>
                : <span className={'rounded-full px-2 py-1 font-medium '+(j.status==='UNVERIFIED'?'bg-amber-100 text-amber-900':j.status==='DONE'?'bg-emerald-50 text-emerald-900':'bg-slate-100 text-slate-800')}>{label[j.status]||j.status}</span>}
            </td>
            <td className="px-3 py-2">{j.source==='SCHEDULE'?'Jadwal':j.source==='MANUAL'?'Manual':'–'}</td>
            <td className="px-3 py-2">{when(j.createdAt)}</td>
            <td className="break-words px-3 py-2">
              {j.result ? (outcomeInStatus(j.result)?'–':<SettlementHistoryNote result={j.result}/>) :
                j.status==='QUEUED'?'Menunggu Desktop Agent':j.status==='RUNNING'?'Menyiapkan order SAP':j.status==='POSTING'?'Menunggu hasil SAP':j.status==='UNVERIFIED'?'Cek log SAP sebelum melanjutkan':'–'}
            </td>
          </tr>})}
          {!visibleJobs.length&&<tr><td className="px-3 py-4 text-center text-slate-600" colSpan={7}>{historyBefore?'Tidak ada job baru atau yang perlu ditindaklanjuti.':'Belum ada job Settlement.'}</td></tr>}
        </tbody>
      </table>
    </div>
    {pages>1&&<nav aria-label="Halaman histori Settlement" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-200 px-3 py-1">
      <p className="text-xs text-slate-600" aria-live="polite">{first+1}–{first+pageJobs.length} dari {visibleJobs.length} job</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={pageButton} disabled={page===0} onClick={()=>setHistoryPage(page-1)}>Sebelumnya</button>
        <button type="button" className={pageButton} disabled={page>=pages-1} onClick={()=>setHistoryPage(page+1)}>Berikutnya</button>
      </div>
    </nav>}
  </section>
 </section>;
}

