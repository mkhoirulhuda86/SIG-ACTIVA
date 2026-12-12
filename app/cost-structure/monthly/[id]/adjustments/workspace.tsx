'use client';

import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {Card,CardContent,CardHeader,CardTitle} from '@/app/components/ui/card';

type Category={id:number;code:string;name:string;natures:{id:number;name:string;coal:boolean;disabled:boolean}[]};
type Row={id:number;category:string;nature:string;coaCode:string|null;amount:string;reason:string;reference:string|null;status:string;isCurrent:boolean;waitingForSource:boolean;createdById:number;viaHpp:boolean};
type Data={period:{companyCode:string;fiscalYear:number;fiscalPeriod:number;locked:boolean;hasUpload:boolean;activeUploadId:number|null;coalAlreadyIncluded:boolean};categories:Category[];rows:Row[];viewer:number;canPrepare:boolean;canReview:boolean};
const field='mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
const label='text-sm font-medium';
const badge:Record<string,string>={DRAFT:'Draft lama',APPROVED:'Tersimpan',CANCELLED:'Dibatalkan'};
function money(value:string){
  const [whole,fraction]=value.split('.');
  return `Rp ${whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')}${fraction&&fraction!=='00'?','+fraction:''}`;
}
function revisionNote(status?:string) {
  if(status==='QUEUED')return ' Excel revisi masuk antrean Desktop Agent. File lama tetap di histori.';
  if(status==='READY')return ' Excel revisi bisa diunduh dari histori TB.';
  if(status==='WAITING_SOURCE')return ' Excel revisi menunggu arsip workbook asli.';
  if(status==='WAITING_AGENT')return ' Excel revisi menunggu antrean Desktop Agent tersedia.';
  if(status==='RETRY_REQUIRED')return ' Antrean Excel revisi belum terbentuk; simpan ulang penyesuaian yang sama untuk mencoba lagi.';
  return '';
}

export default function AdjustmentWorkspace({periodId}:{periodId:string}){
  const url=`/api/cost-structure/periods/${periodId}/adjustments`;
  const [data,setData]=useState<Data|null>(null);
  const [groupId,setGroupId]=useState(''),[natureId,setNatureId]=useState('');
  const [busy,setBusy]=useState(false),[note,setNote]=useState(''),[error,setError]=useState('');
  const [unadjustedCoal,setUnadjustedCoal]=useState(false);
  const [confirm,setConfirm]=useState<{id:number;action:'approve'|'cancel'}|null>(null);
  const refresh=useCallback(async()=>{
    const res=await fetch(url,{cache:'no-store'});
    if(!res.ok)throw new Error((await res.json().catch(()=>null))?.error??'Form belum bisa dimuat.');
    setData(await res.json());
  },[url]);
  useEffect(()=>{void refresh().catch(e=>setError(e.message));},[refresh]);
  const group=data?.categories.find(g=>String(g.id)===groupId);
  const target=group?.natures.find(n=>String(n.id)===natureId);
  const permit=!!data&&!data.period.locked;
  async function post(payload:unknown){
    const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    const value=await res.json();
    if(!res.ok)throw new Error(value.error??'Gagal menyimpan penyesuaian.');
    await refresh();return value;
  }
  async function draft(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||!permit||!groupId||!target||target.disabled||(target.coal&&!unadjustedCoal))return;
    const form=event.currentTarget,f=new FormData(form);
    setBusy(true);setError('');setNote('');
    try{
      const amount=String(f.get('amount')??'').trim().replace(',','.');
      const resp=await post({action:'save',draft:{groupId:Number(groupId),natureId:Number(natureId),direction:f.get('direction'),
        amount,coalSourceUploadId:target.coal?data?.period.activeUploadId:undefined,coaCode:String(f.get('coaCode')??'').trim(),reason:f.get('reason'),reference:f.get('reference')}});
      form.reset();setUnadjustedCoal(false);setNote((resp.recalculation==='COMPLETED'?'Penyesuaian disimpan dan total sudah dihitung ulang.':resp.recalculation==='RETRY_REQUIRED'?'Penyesuaian disimpan, tetapi kalkulasi belum berhasil. Cek kelengkapan sumber dan jalankan ulang.':'Penyesuaian disimpan. Total akan menghitungnya saat sumber periode siap.')+revisionNote(resp.revision?.status));
    }catch(e){setError(e instanceof Error?e.message:'Penyesuaian belum tersimpan.');}finally{setBusy(false);}
  }
  async function review(){
    if(!confirm||busy)return;
    const {id,action}=confirm;setBusy(true);setError('');setNote('');
    try{
      const resp=await post({action,adjustmentId:id});setConfirm(null);
      setNote(action==='approve'?(resp.recalculation==='COMPLETED'?'Diterapkan dan total sudah dihitung ulang.':'Diterapkan, kalkulasi menunggu sumber periode siap.')+revisionNote(resp.revision?.status):'Draft dibatalkan.');
    }catch(e){setError(e instanceof Error?e.message:'Aksi gagal.');}finally{setBusy(false);}
  }
  return <div className="space-y-4">
    {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {note&&<p role="status" className="rounded-lg border p-3 text-sm">{note}</p>}
    {!data&&!error&&<p className="text-sm text-muted-foreground">Memuat periode…</p>}
    {data&&<>
      <p className="rounded-md border bg-muted/30 p-3 text-sm font-medium">Company {data.period.companyCode} · Periode {String(data.period.fiscalPeriod).padStart(2,'0')}/{data.period.fiscalYear}
        {data.period.locked?' · Periode final (hanya baca)':!data.period.hasUpload?' · Belum ada upload aktif':''}</p>
      {data.canPrepare&&permit&&<Card><CardHeader><CardTitle>Tambah penyesuaian</CardTitle></CardHeader><CardContent>
        <form onSubmit={draft} className="grid gap-4 sm:grid-cols-2">
          <label className={label}>Kategori<select className={field} value={groupId} onChange={e=>{setGroupId(e.target.value);setNatureId('');setUnadjustedCoal(false);}} required>
            <option value="">Pilih kategori</option>{data.categories.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <label className={label}>Subgrup<select className={field} value={natureId} onChange={e=>{setNatureId(e.target.value);setUnadjustedCoal(false);}} disabled={!group} required>
            <option value="">{group?'Pilih subgrup':'Pilih kategori terlebih dahulu'}</option>{group?.natures.map(n=><option key={n.id} value={n.id} disabled={n.disabled}>{n.name}</option>)}</select></label>
          {group?.code==='HPP'&&data.period.coalAlreadyIncluded&&<p className="text-xs text-muted-foreground sm:col-span-2">Workbook R1 sudah memuat koreksi Batubara dan Batubara Inbound. Jangan masukkan ulang.</p>}
          {target?.coal&&<label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-1" checked={unadjustedCoal} onChange={e=>setUnadjustedCoal(e.target.checked)} required/>
            Saya sudah memeriksa bahwa koreksi ini belum masuk pada sumber aktif. Jika memakai workbook yang sudah mengandung koreksi ini, jangan masukkan ulang.
          </label>}
          <label className={label}>Arah<select className={field} name="direction"><option value="ADD">Tambah biaya (+)</option><option value="SUBTRACT">Kurangi biaya (−)</option></select></label>
          <label className={label}>Nominal (Rp)<input className={field} name="amount" inputMode="decimal" placeholder="1000000 atau 1000000,50" maxLength={21} required/></label>
          <label className={label}>Akun GL (opsional)<input className={field} name="coaCode" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} placeholder="8 digit"/></label>
          <label className={label}>Referensi bukti<input className={field} name="reference" maxLength={200} required placeholder="Nomor jurnal / kertas kerja"/></label>
          <label className={`${label} sm:col-span-2`}>Alasan<textarea className={field} name="reason" minLength={5} maxLength={500} rows={3} required/></label>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
            <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50" disabled={busy||!target||target.disabled||!!target.coal&&!unadjustedCoal}>Simpan penyesuaian</button>
            <span className="text-xs text-muted-foreground">{group?.code==='HPP'?'Koreksi masuk ke subgrup HPP ini. Total HPP dihitung ulang oleh sistem.':'Koreksi masuk ke subgrup yang dipilih saat disimpan.'}</span>
          </div>
        </form>
      </CardContent></Card>}
      <Card><CardHeader><CardTitle>Riwayat penyesuaian</CardTitle></CardHeader><CardContent className="space-y-2">
        {!data.rows.length&&<p className="text-sm text-muted-foreground">Belum ada penyesuaian.</p>}
        {data.rows.map(row=><article key={row.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3 text-sm">
          <div className="min-w-0"><p className="font-medium">{row.category} › {row.nature}{row.coaCode?` · GL ${row.coaCode}`:''}</p>
            <p>{money(row.amount)} · {row.isCurrent?(row.waitingForSource?'Tersimpan · menunggu upload':(badge[row.status]??row.status)):'Versi upload lama'}</p>
            <p className="break-words text-muted-foreground">{row.reason}{row.reference?` · ${row.reference}`:''}</p></div>
          {permit&&row.status==='DRAFT'&&<div className="flex gap-2">
            {row.isCurrent&&data.period.hasUpload&&(data.canReview||(data.canPrepare&&row.createdById===data.viewer))&&<button type="button" disabled={busy} className="rounded-md border border-primary px-3 py-1.5 text-primary" onClick={()=>setConfirm({id:row.id,action:'approve'})}>Terapkan</button>}
            {(data.canReview||(data.canPrepare&&row.createdById===data.viewer))&&<button type="button" disabled={busy} className="rounded-md border px-3 py-1.5" onClick={()=>setConfirm({id:row.id,action:'cancel'})}>Batalkan draft</button>}
          </div>}
        </article>)}
      </CardContent></Card>
      {confirm&&<section role="alert" className="space-y-2 rounded-lg border border-primary bg-primary/5 p-4 text-sm">
        <p>{confirm.action==='approve'?'Terapkan draft lama ini? Total dihitung ulang jika sumber sudah siap.':'Batalkan draft ini? Riwayatnya tetap tercatat.'}</p>
        <button type="button" disabled={busy} className="mr-2 rounded-md bg-primary px-3 py-2 text-primary-foreground" onClick={()=>void review()}>Konfirmasi</button>
        <button type="button" disabled={busy} className="rounded-md border px-3 py-2" onClick={()=>setConfirm(null)}>Kembali</button>
      </section>}
    </>}
  </div>;
}
