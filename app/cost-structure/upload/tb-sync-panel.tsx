'use client';

import { useCallback,useEffect,useRef,useState,type FormEvent } from 'react';
import { CloudDownload, Download, RefreshCcw } from 'lucide-react';
import { formatIdr as rupiah, periodLabel } from '@/components/cost-fluctuation/analysis/formatting';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';

const api='/api/cost-structure/tb-sync';
type Scope={companyCode:string;fiscalYear:number;fiscalPeriod:number};
const scopeKey=(scope:Scope)=>`${scope.fiscalYear}-${String(scope.fiscalPeriod).padStart(2,'0')}`;
type Device={id:string;name:string;lastSeenAt:string|null;runtimeState:string|null};
type Job={id:string;companyCode:string;fiscalYear:number;fiscalPeriod:number;status:string;createdAt:string;summary?:{reason?:string;sourceMode?:string;simulationMode?:string;kind?:string;comparisonDecision?:'KEEP_CURRENT';comparison?:{disposition:'NEW'|'PASS_IDENTICAL'|'REPLACE_CONFIRMATION'|'UNVERIFIED';locked:boolean;runId:number|null;uploadId:number|null;changedKeys:number;sample:Array<{key:string;label?:string;before:string;after:string;sourceChanged?:boolean;adjustmentChanged?:boolean}>};detailCount?:number;companyTotal?:string;workbook?:{sourceWithSeparateAdjustments:boolean;revised?:boolean};groupTotals?:Array<{group:string;amount:string}>}};
const stateLabel:Record<string,string>={WAITING_FORM:'Menunggu input',QUEUED:'Dalam antrean',RUNNING:'Sedang diproses',REVIEW:'Siap diperiksa',FAILED:'Gagal'};
const reason:Record<string,string>={LEASE_EXPIRED:'Waktu proses habis',FISCAL_HEADER_INVALID:'Periode workbook tidak sesuai',WORKBOOK_NOT_READY:'Sumber workbook belum lengkap',WORKBOOK_ARCHIVE_FAILED:'Workbook belum berhasil disimpan',REVISION_SUPERSEDED:'Digantikan oleh penyesuaian yang lebih baru'};

type AdjustmentTarget={groupId:number;natureId:number;groupName:string;natureName:string};
export function Tb7000ResumeForm({jobId,onSent,companyCode='7000'}:{jobId:string;onSent:()=>void;companyCode?:string}){
 const adjustOnly=companyCode==='2000';
 const [source,setSource]=useState<{sourceSha256:string;approvedAdjustments:number;materials:string[];inactiveMaterials?:string[];noProductionGiMaterial?:string;simulatedDmo?:boolean;simulateAdjustment:boolean;adjustmentTargets:AdjustmentTarget[]}|null>(null);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [addingAdjustment,setAddingAdjustment]=useState(false);
 const [adjustmentGroup,setAdjustmentGroup]=useState('');
 const groups=Array.from(new Map((source?.adjustmentTargets??[]).map(x=>[x.groupId,x.groupName])));
 const path=`${api}/${jobId}/${adjustOnly?'form-resume-2000':'form-resume'}`;
 async function start(){
  setBusy(true);
  try{
    const r=await fetch(path,{cache:'no-store'}),data=await r.json();
    if(!r.ok)throw new Error(data.error);
    setSource(data);setMessage('');
  }catch(e){setMessage(e instanceof Error?e.message:'Form belum tersedia.');}
  finally{setBusy(false);}
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!source||busy)return;
  const data=new FormData(event.currentTarget);
  setBusy(true);
  try{
    const dmo=source.materials.map(material=>({material,priceIdrPerTon:data.get(material),
      reference:source.simulatedDmo?'SIMULASI: '+String(data.get('priceReference')??'').trim():data.get('priceReference'),
      sourceJobId:jobId,sourceSha256:source.sourceSha256}));
    const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      ...(!adjustOnly?{dmo,giRule:source.noProductionGiMaterial?'NO_GI_CORRECTION':data.get('giRule'),giReference:data.get('giReference'),simulateHppAdjustment:data.get('simulateHppAdjustment')==='on',adjustmentAmount:data.get('adjustmentAmount')}:{}),
      ...(addingAdjustment&&!source.simulateAdjustment?{jobAdjustment:{groupId:Number(data.get('adjustmentGroup')),
        natureId:Number(data.get('adjustmentNature')),amount:data.get('jobAdjustmentAmount'),
        reason:data.get('jobAdjustmentReason'),reference:data.get('jobAdjustmentReference')}}:{}),
    })});
    const result=await res.json();
    if(!res.ok||result.id!==jobId||result.phase!=='FORM_RESUME')throw new Error(result.error??'Job belum bisa dilanjutkan.');
    setMessage('Input diterima. Agent melanjutkan job yang sama tanpa menarik SAP lagi.');onSent();
  }catch(e){setMessage(e instanceof Error?e.message:'Input belum tersimpan.');}finally{setBusy(false);}
 }
 const inputClass='block w-full rounded border bg-background p-1';
 return <div className="space-y-2 text-xs">
  {!source?<button type="button" disabled={busy} className="text-primary hover:underline" onClick={()=>void start()}>{adjustOnly?'Isi penyesuaian':'Isi harga DMO dan koreksi GI'}</button>:
   <form onSubmit={save} className="space-y-2">
    {source.simulatedDmo&&<p className="font-medium">Simulasi harga DMO, bukan TB resmi. Kuantitas tetap harus berasal dari SAP.</p>}
    <p>Penyesuaian disetujui untuk periode ini: {source.approvedAdjustments} item.</p>
    {source.noProductionGiMaterial&&<p>{source.noProductionGiMaterial}: tidak ada GI produksi 261/262 pada lingkup SAP terverifikasi; harga DMO tidak diperlukan. Ini bukan berarti tidak ada pergerakan stok.</p>}
    {source.inactiveMaterials?.map(material=><p key={material}>{material}: tidak ada aktivitas SAP terverifikasi; harga DMO tidak diperlukan.</p>)}
    {!adjustOnly&&<>{source.materials.map(material=><label className="block" key={material}>Harga {material} (Rp/ton)<input required inputMode="decimal" name={material} className={inputClass}/></label>)}
    <label className="block">Referensi harga<input required={source.materials.length>0} disabled={source.materials.length===0} minLength={5} maxLength={160} name="priceReference" className={inputClass}/></label>
    <label className="block">Koreksi GI<select disabled={!!source.noProductionGiMaterial} required={!source.noProductionGiMaterial} name="giRule" className={inputClass} defaultValue={source.noProductionGiMaterial?"NO_GI_CORRECTION":""}>
     <option value="">Pilih aturan koreksi</option><option value="NO_GI_CORRECTION">Tidak ada koreksi GI</option>
     <option value="LOW_NET_OF_MEDIUM_GI">Kurangi tonase Medium dari Low</option></select></label>
    <label className="block">Referensi koreksi GI<input required minLength={5} maxLength={160} name="giReference" className={inputClass}/></label></>}
    {source.simulateAdjustment&&<>
    <label className="block">Penyesuaian simulasi HPP · Bahan Baku (Rp)<input required type="number" min="1" max="9999999" step="1" name="adjustmentAmount" className={inputClass}/></label>
    <label className="block"><input required type="checkbox" name="simulateHppAdjustment"/> Gunakan nilai ini hanya untuk simulasi (tidak diposting)</label>
    </>}
    {!source.simulateAdjustment&&groups.length>0&&<fieldset className="space-y-2 rounded border p-2">
     <legend>Penyesuaian khusus job ini</legend>
     <label className="block"><input type="checkbox" checked={addingAdjustment} onChange={e=>setAddingAdjustment(e.target.checked)}/> Tambahkan penyesuaian</label>
     {addingAdjustment&&<>
      <label className="block">Grup biaya<select required name="adjustmentGroup" value={adjustmentGroup}
       onChange={e=>setAdjustmentGroup(e.target.value)} className={inputClass}>
       <option value="">Pilih grup</option>{groups.map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <label className="block">Subgrup biaya<select key={adjustmentGroup} name="adjustmentNature" required className={inputClass} defaultValue="">
       <option value="">Pilih subgrup</option>{source.adjustmentTargets.filter(x=>String(x.groupId)===adjustmentGroup).map(x=><option key={x.natureId} value={x.natureId}>{x.natureName}</option>)}
      </select></label>
      <label className="block">Penyesuaian (Rp)<input required inputMode="decimal" maxLength={16} name="jobAdjustmentAmount" className={inputClass}/></label>
      <label className="block">Alasan<input required minLength={5} maxLength={160} name="jobAdjustmentReason" className={inputClass}/></label>
      <label className="block">Referensi penyesuaian<input required minLength={5} maxLength={160} name="jobAdjustmentReference" className={inputClass}/></label>
      <p>Tambahkan tanda minus untuk pengurangan. Perubahan hanya berlaku pada hasil job dan Excel unduhan ini.</p>
     </>}
    </fieldset>}
    <button type="submit" disabled={busy} className="rounded border p-1 disabled:opacity-50">Simpan dan hitung ulang</button>
   </form>}
   {message&&<p role="status">{message}</p>}
 </div>;
}

export default function TbSyncPanel({compact=false,initialCompany}: {compact?:boolean;initialCompany?:string}={}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [devices,setDevices]=useState<Device[]>([]);
 const [device,setDevice]=useState('');
 const [scopes,setScopes]=useState<Scope[]>([]);
 const [period,setPeriod]=useState('');
 const [simulationScopes,setSimulationScopes]=useState<Scope[]>([]);
 const [simulateDmo,setSimulateDmo]=useState(false);
 const [company,setCompany]=useState(initialCompany??'');
 const [items,setItems]=useState<Job[]>([]);
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [isOpen,setIsOpen]=useState(false);
 const companies=Array.from(new Set(scopes.map(scope=>scope.companyCode)));
 const available=scopes.filter(scope=>scope.companyCode===company).sort((a,b)=>scopeKey(b).localeCompare(scopeKey(a)));
 const selectedScope=available.find(scope=>scopeKey(scope)===period)??(available.length===1?available[0]:undefined);
 const offerSimulation=!!selectedScope&&simulationScopes.some(s=>s.companyCode===selectedScope.companyCode&&scopeKey(s)===scopeKey(selectedScope));
 const refresh=useCallback(async(id:string)=>{
  if(!id){setItems([]);return;}
  const response=await fetch(`${api}?deviceId=${encodeURIComponent(id)}`,{cache:'no-store'});
  if(!response.ok)throw new Error('Antrean belum bisa dibaca.');
  setItems((await response.json()).items??[]);
 },[]);
 useEffect(()=>{
  if(!isOpen||!device)return;
  const tick=()=>void refresh(device).catch(()=>setMessage('Antrean belum bisa dibaca.'));
  tick(); const timer=setInterval(tick,15000);return ()=>clearInterval(timer);
 },[device,isOpen,refresh]);
 async function open(){
  setMessage('');setScopes([]);setSimulationScopes([]);setSimulateDmo(false);dialog.current?.showModal();setIsOpen(true);
  try{
   const response=await fetch(api,{cache:'no-store'});if(!response.ok)throw new Error('Akses tarikan TB belum tersedia untuk akun ini.');
   const data=await response.json();
   const found:Device[]=data.devices??[];setDevices(found);
   const allowed:Scope[]=data.scopes??[];setScopes(allowed);setSimulationScopes(data.simulationScopes??[]);
   setCompany(current=>allowed.some(scope=>scope.companyCode===current)?current:allowed[0]?.companyCode??'');
   setDevice(current=>found.some(d=>d.id===current)?current:found[0]?.id??'');
  }catch(e){setMessage(e instanceof Error?e.message:'Koneksi gagal.');}
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault(); if(!device||!selectedScope||busy)return;
  const submittedDevice=device;
  setBusy(true);setMessage('');
  try{
   const response=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({deviceId:submittedDevice,scope:selectedScope,...(offerSimulation&&simulateDmo?{simulateDmo:true}:{})})});
   const result=await response.json();if(!response.ok)throw new Error(result.error??'Gagal menambahkan antrean.');
   await refresh(device);setMessage('Permintaan masuk antrean Desktop Agent.');
  }catch(e){setMessage(e instanceof Error?e.message:'Koneksi gagal.');}finally{setBusy(false);}
 }
 async function accept(job:Job,keep=false){
  const comparison=job.summary?.comparison;
  if(job.summary?.simulationMode||busy||(!keep&&comparison?.locked)||job.summary?.comparisonDecision==='KEEP_CURRENT'||comparison?.disposition==='PASS_IDENTICAL'||comparison?.disposition==='UNVERIFIED')return;
  const replace=comparison?.disposition==='REPLACE_CONFIRMATION'?{runId:comparison.runId,uploadId:comparison.uploadId}:undefined;
  if(replace&&(!replace.runId||!replace.uploadId))return;
  const question=keep?'Pertahankan data aktif dan tutup review ini?':replace
    ? `Ganti TB Company ${job.companyCode} dengan hasil baru (${comparison?.changedKeys} rincian berubah)? Versi lama tetap di arsip. Finalisasi dilakukan terpisah.`
    : `Gunakan hasil SAP sebagai TB awal Company ${job.companyCode}? Finalisasi dilakukan terpisah.`;
  if(!window.confirm(question))return;
  setBusy(true);setMessage('');
  try{
   const res=await fetch(`${api}/${job.id}/accept`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:true,...(replace?{replace}:{}),...(keep?{decision:'KEEP_CURRENT'}:{})})});
   const data=await res.json();
   if(!res.ok)throw new Error(data.error??'Hasil belum bisa digunakan.');
   if(keep){await refresh(device);setMessage('Data lama dipertahankan.');return;}
   window.location.assign(`/cost-structure/upload?view=period&periodId=${encodeURIComponent(data.periodId)}&company=${encodeURIComponent(job.companyCode)}`);
  }catch(e){setMessage(e instanceof Error?e.message:'Hasil belum bisa digunakan.');}
  finally{setBusy(false);}
 }
 const selected=devices.find(d=>d.id===device);
 return <>{!compact&&<Card data-cost-motion><CardHeader><CardTitle>Tarik Trial Balance dari SAP</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">Pilih perusahaan dan periode tarikan. Hasil identik tidak membuat versi baru.</p></CardContent></Card>}
  <button className="inline-flex min-h-10 items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm font-medium hover:bg-accent" type="button" onClick={()=>void open()}><CloudDownload aria-hidden="true" className="h-4 w-4"/>Tarik dari SAP</button>
  <dialog ref={dialog} onClose={()=>setIsOpen(false)} aria-labelledby="tb-sync-title" className="m-auto w-[min(95vw,44rem)] rounded-xl border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-black/50">
   <div className="mb-4 flex items-center justify-between gap-3"><h2 id="tb-sync-title" className="text-lg font-semibold">Antrean Trial Balance SAP</h2><button type="button" onClick={()=>dialog.current?.close()} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">Tutup</button></div>
   <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm">Desktop Agent<select className="mt-1 block w-full rounded-md border bg-background p-2" value={device} onChange={e=>{setItems([]);setDevice(e.target.value);}} required><option value="">Pilih perangkat</option>{devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>{selected&&<span className="mt-1 block text-xs text-muted-foreground">Kontak terakhir: {selected.lastSeenAt?new Date(selected.lastSeenAt).toLocaleString('id-ID'):'belum terhubung'}</span>}</label>
    <label className="text-sm">Company<select className="mt-1 block w-full rounded-md border bg-background p-2" value={company} onChange={e=>{setCompany(e.target.value);setPeriod('');setSimulateDmo(false);}} required><option value="">Pilih company</option>{companies.map(code=><option key={code} value={code}>{code}</option>)}</select></label>
    <label className="text-sm sm:col-span-2">Periode SAP<select disabled={busy||!available.length} className="mt-1 block w-full rounded-md border bg-background p-2 disabled:opacity-50" value={selectedScope?scopeKey(selectedScope):''} onChange={e=>{setPeriod(e.target.value);setSimulateDmo(false);}} required><option value="">Pilih periode</option>{available.map(scope=><option key={scopeKey(scope)} value={scopeKey(scope)}>{periodLabel(scope.fiscalYear,scope.fiscalPeriod)}</option>)}</select><span className="mt-1 block text-xs text-muted-foreground">Periode mengikuti dukungan Desktop Agent. Jika bulan yang dicari belum muncul, perbarui paket agent dan buka ulang dialog ini.</span></label>
    {offerSimulation&&<label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={simulateDmo} onChange={e=>setSimulateDmo(e.target.checked)}/> Uji dengan asumsi harga DMO. Hasil bukan TB resmi.</label>}
    <button type="submit" disabled={busy||!device||!selectedScope} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Masukkan antrean</button>
    <button type="button" disabled={!device} onClick={()=>void refresh(device).catch(()=>setMessage('Antrean belum bisa dibaca.'))} className="inline-flex justify-center gap-2 rounded-md border px-4 py-2 text-sm disabled:opacity-50"><RefreshCcw className="h-4 w-4"/>Perbarui</button>
   </form>
   <p className="my-3 min-h-5 text-sm" role="status">{message}</p>
   <div className="max-h-[36vh] overflow-auto rounded-md border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-muted"><tr><th className="p-2">Company / Periode</th><th className="p-2">Status</th><th className="p-2">File</th></tr></thead>
   <tbody>{items.map(j=><tr key={j.id} className="border-t"><td className="p-2">{j.companyCode} · {String(j.fiscalPeriod).padStart(2,'0')}/{j.fiscalYear}<div className="text-xs text-muted-foreground">{new Date(j.createdAt).toLocaleString('id-ID')}</div></td><td className="p-2">{j.status==='REVIEW'&&j.summary?.simulationMode?'Simulasi selesai · bukan TB resmi':j.summary?.comparisonDecision==='KEEP_CURRENT'?'Data lama dipertahankan':j.status==='REVIEW'&&j.summary?.comparison?.disposition==='PASS_IDENTICAL'?'Pass · data identik':stateLabel[j.status]??j.status}{j.summary?.sourceMode==='LOCAL_FIXTURE'?<div className="text-xs text-muted-foreground">File uji lokal, bukan tarikan SAP baru</div>:null}{j.summary?.kind==='compact'&&j.summary.companyTotal?<details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">{rupiah(j.summary.companyTotal)} · {j.summary.detailCount} ringkasan GL</summary><ul className="mt-1">{j.summary.groupTotals?.map(g=><li key={g.group}>{g.group}: {rupiah(g.amount)}</li>)}</ul></details>:null}{j.summary?.reason&&reason[j.summary.reason]?<div className="text-xs text-muted-foreground">{reason[j.summary.reason]}</div>:null}</td><td className="p-2">{j.status==='WAITING_FORM'&&<Tb7000ResumeForm companyCode={j.companyCode} jobId={j.id} onSent={()=>void refresh(device).catch(()=>setMessage('Antrean belum bisa dibaca.'))}/>}{j.status==='REVIEW'&&<div className="grid gap-1">
    {(j.summary?.kind!=='compact'||j.summary.workbook)&&<a className="inline-flex items-center gap-1 text-primary hover:underline" href={`${api}/${j.id}/workbook`}><Download className="h-4 w-4"/>{j.summary?.simulationMode?'Unduh Excel simulasi':j.summary?.workbook?.sourceWithSeparateAdjustments?'Unduh TB sebelum penyesuaian':j.summary?.workbook?.revised?'Unduh TB revisi':'Unduh TB'}</a>}
    {j.summary?.workbook?.sourceWithSeparateAdjustments&&<span className="text-xs text-muted-foreground">Excel revisi penyesuaian belum tersedia</span>}
    {j.summary?.comparison?.disposition==='REPLACE_CONFIRMATION'&&<details className="text-xs">
     <summary className="cursor-pointer">{j.summary.comparison.changedKeys} rincian berbeda</summary>
     <p className="py-1">{j.summary.comparison.locked?'Periode sudah final; versi aktif tidak dapat diganti.':'Perbandingan versi aktif → hasil baru:'}</p>
     <ul>{j.summary.comparison.sample.map(d=><li key={d.key}>{d.label??d.key}: {rupiah(d.before)} → {rupiah(d.after)}{d.before===d.after&&(d.sourceChanged||d.adjustmentChanged)?' (komponen berubah)':d.before!==d.after&&rupiah(d.before)===rupiah(d.after)?' (selisih tidak terlihat setelah pembulatan)':''}</li>)}</ul>
    </details>}
    {j.summary?.comparison?.disposition==='UNVERIFIED'&&<span className="text-xs">Versi aktif belum bisa dibandingkan dengan aman.</span>}
    {!j.summary?.simulationMode&&j.summary?.sourceMode==='SAP_LIVE'&&j.summary.workbook&&!j.summary.workbook.sourceWithSeparateAdjustments&&
      j.summary.comparisonDecision!=='KEEP_CURRENT'&&!j.summary.comparison?.locked&&j.summary.comparison?.disposition!=='PASS_IDENTICAL'&&j.summary.comparison?.disposition!=='UNVERIFIED'&&<button type="button" className="text-left text-xs text-primary hover:underline disabled:opacity-50" disabled={busy} onClick={()=>void accept(j)}>{j.summary?.comparison?.disposition==='REPLACE_CONFIRMATION'?'Konfirmasi ganti TB':'Gunakan untuk periode'}</button>}
    {j.summary?.comparison?.disposition==='REPLACE_CONFIRMATION'&&j.summary.comparisonDecision!=='KEEP_CURRENT'&&<button type="button" disabled={busy} className="text-left text-xs hover:underline" onClick={()=>void accept(j,true)}>Pertahankan data lama</button>}
    {!j.summary?.simulationMode&&j.summary?.kind==='compact'&&<a className="text-xs text-primary hover:underline" href={`${api}/${j.id}/compact`}>Unduh hasil olahan</a>}
   </div>}</td></tr>)}</tbody>
   </table>{!items.length&&<p className="p-3 text-sm text-muted-foreground">Belum ada permintaan untuk perangkat ini.</p>}</div>
  </dialog>
 </>;
}
