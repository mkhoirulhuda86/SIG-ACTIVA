'use client';
import {useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {Database,AlertCircle,RefreshCw,CheckCircle2} from 'lucide-react';
import RawXlsxImport from './RawXlsxImport';
import MasterXlsxImport from './MasterXlsxImport';
import {WorkspaceFeedback} from '@/app/components/ui/workspace-feedback';
import {useManagementRead} from './use-management-read';
const Header=dynamic(()=>import('../components/Header'),{ssr:false});
const Sidebar=dynamic(()=>import('../components/Sidebar'),{ssr:false});
const base='/api/balance-monitoring';
type Master={code?:string;gl?:string;name?:string;category?:string;group?:string;normalSide?:string;revision:number|null};
type Run={id:string;sourceName:string;state:string;asOf:string;revision:number;rowCount:number;uniqueItems:number;compressedBytes:number;monthly:boolean;rawAvailable:boolean;purgePending:boolean;owner:boolean;expected:Record<string,number>};
type Tab='import'|'party'|'account'|'unmapped';
type Missing={kind:'party'|'account';code:string;currency:string;count:number;exposure:string};
const input='min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 text-sm';
const button='min-h-11 rounded-md border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary';
const primary='min-h-11 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary';
async function api(path:string,body?:unknown){
 const response=await fetch(base+path,{cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error??'Request gagal'),{status:response.status});return data;
}
function ReadFeedback({read,title,context,empty,emptyAction}:{
 read:ReturnType<typeof useManagementRead>;title:string;context?:string;empty?:string;
 emptyAction?:{label:string;onClick:()=>void};
}){
 if(read.phase==='pending')return <WorkspaceFeedback kind="loading" title={`Memuat ${title}…`} description={context}/>;
 if(read.phase==='failed'){
  const stale=read.data?.rows.length?' Daftar terakhir tetap ditampilkan tetapi belum diperbarui.':'';
  if(read.failure==='session')return <WorkspaceFeedback kind="error" title="Sesi berakhir" description={`Masuk kembali untuk memuat ${title}.`} action={{label:'Masuk kembali',href:'/login'}}/>;
  if(read.failure==='forbidden')return <WorkspaceFeedback kind="error" title="Akses tidak tersedia" description={`Akun Anda tidak dapat memuat ${title}.`}/>;
  return <WorkspaceFeedback kind="error" title={`Gagal memuat ${title}`} description={`${context?context+'. ':''}Coba lagi untuk pilihan yang sama.${stale}`} action={{label:'Coba lagi',onClick:()=>void read.reload()}}/>;
 }
 if(read.phase==='ready'&&!read.data?.rows.length&&empty)return <WorkspaceFeedback kind="empty" title={empty} description={context} action={emptyAction}/>;
 return null;
}

export default function BalanceManagement(){
 const [open,setOpen]=useState(false),[tab,setTab]=useState<Tab>('import');
 const [run,setRun]=useState('');
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[message,setMessage]=useState(''),[failure,setFailure]=useState('');
 const [query,setQuery]=useState(''),[search,setSearch]=useState(''),[after,setAfter]=useState('');
 const [edit,setEdit]=useState<Master|null>(null);
 const history=useManagementRead<Run>(base+'/import');
 const masterTab=tab==='party'||tab==='account';
 const masters=useManagementRead<Master>(masterTab?base+'/masters?'+new URLSearchParams({kind:tab,q:search,after}):null);
 const canReadSnapshots=history.failure!=='session'&&history.failure!=='forbidden';
 const unmapped=useManagementRead<Missing>(tab==='unmapped'&&run&&canReadSnapshots?base+'/masters?'+new URLSearchParams({kind:'unmapped',id:run}):null);
 const runs=history.data?.rows??[], readyRuns=runs.filter(item=>item.state==='READY');
 const currentRun=readyRuns.find(item=>item.id===run);
 const masterScope=[search?`Pencarian “${search}”`:'Semua master',after?`Setelah kode ${after}`:''].filter(Boolean).join(' · ');
 const snapshotScope=currentRun?`${currentRun.sourceName} · ${currentRun.asOf} · revisi ${currentRun.revision}`:undefined;

 function chooseTab(selected:Tab){
  if(selected!==tab){setTab(selected);setAfter('');setSearch(query);}
  setEdit(null);setMessage('');setFailure('');
 }
 function searchMasters(){
  if(search===query&&!after){void masters.reload();return;}
  setAfter('');setSearch(query);
 }
 async function refreshMasterFirst(){
  if(after){setAfter('');return;}
  await masters.reload();
 }
 async function retryFinish(id:string){setBusy(true);setFailure('');setProgress('Validasi arsip dan agregasi server...');try{const r=await api('/import',{action:'finish',id});setMessage('Snapshot '+r.state);await history.reload();}catch(e){setFailure((e as Error).message);}finally{setBusy(false);setProgress('');}}
 async function save(){if(!edit||(tab!=='party'&&tab!=='account'))return;setBusy(true);setFailure('');try{await api('/masters',{kind:tab,rows:[edit]});setMessage('Master tersimpan. Raw SAP tidak diubah.');setEdit(null);await refreshMasterFirst();}catch(e){setFailure((e as Error).message);}finally{setBusy(false);}}
 return <div className="flex min-h-screen overflow-x-hidden bg-background">
 {open&&<button aria-label="Tutup menu" className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={()=>setOpen(false)}/>}
 <div className={'fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 motion-reduce:transition-none '+(open?'translate-x-0':'-translate-x-full lg:translate-x-0')}><Sidebar onClose={()=>setOpen(false)}/></div>
 <div className="min-w-0 flex-1 lg:ml-64"><Header title="Balance Monitoring | Data Management" subtitle="Import raw SAP dan maintenance master" onMenuClick={()=>setOpen(v=>!v)}/>
 <main className="space-y-4 p-4 sm:p-6 md:p-8" data-aos="fade-up">
 <div className="flex justify-end"><Link className={button+' inline-flex items-center'} href="/balance-monitoring/dashboard">Preview Executive Dashboard</Link></div>
 <div role="group" aria-label="Bagian Data Management" className="flex flex-wrap gap-2">{([['import','Data Import'],['party','Master Party'],['account','Master Account'],['unmapped','Unmapped']] as const).map(([k,label])=><button key={k} disabled={busy} onClick={()=>chooseTab(k)} aria-pressed={tab===k} className={tab===k?primary:button}>{label}</button>)}</div>
 {failure&&<div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertCircle aria-hidden="true" size={18}/>{failure}</div>}
 {message&&<div role="status" className="flex gap-2 rounded-lg border border-emerald-200 p-3 text-sm text-emerald-700"><CheckCircle2 aria-hidden="true" size={18}/>{message}</div>}
 {progress&&<p aria-live="polite" className="text-sm font-semibold">{progress}</p>}
 {tab==='import'?<>
 <RawXlsxImport api={api} disabled={busy} onBusy={setBusy} onProgress={setProgress} onError={setFailure} onReady={async(id,message)=>{setMessage(message);setRun(id);await history.reload();}}/>
 <section className="rounded-xl border border-border bg-card p-5"><h2 className="mb-3 flex items-center gap-2 font-semibold"><Database aria-hidden="true" size={18}/> Riwayat import</h2><ReadFeedback read={history} title="riwayat import" empty="Belum ada snapshot yang diimpor"/>{runs.length>0&&<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Sumber','Tanggal posisi','Revisi','Jumlah rencana','Status','Detail','Action'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{runs.map(r=><tr className="border-b border-border" key={r.id}><td className="p-3">{r.sourceName}</td><td className="p-3">{r.asOf}</td><td className="p-3">{r.revision}</td><td className="p-3 tabular-nums">{Object.values(r.expected).reduce((a,b)=>a+b,0).toLocaleString('id-ID')}</td><td className="p-3">{r.state}{r.monthly?' · Bulanan':''}</td><td className="p-3">{r.rawAvailable&&!r.purgePending?'Raw + agregat':r.state==='READY'?'Agregat'+(r.purgePending?' · cleanup pending':''):'—'}</td><td className="p-3">{r.state==='READY'&&<button className={button} disabled={busy||history.phase!=='ready'} onClick={()=>{setRun(r.id);chooseTab('unmapped');}}>Review mapping</button>}{(r.state==='STAGING'||r.state==='FINALIZING')&&r.owner&&<button className={button} disabled={busy||history.phase!=='ready'} onClick={()=>void retryFinish(r.id)}>Finalisasi ulang</button>}{(r.state==='STAGING'||r.state==='FINALIZING')&&r.owner&&<button className={button} disabled={busy||history.phase!=='ready'} onClick={()=>{if(window.confirm('Batalkan staging ini?'))void api('/import',{action:'cancel',id:r.id}).then(history.reload).catch(e=>setFailure(e.message));}}>Batalkan</button>}</td></tr>)}</tbody></table></div>}</section>
 </>:tab==='unmapped'?<section className="space-y-3 rounded-xl border border-border bg-card p-5"><h2 className="font-semibold">Unmapped — seluruh raw snapshot</h2>
 <label className="block text-sm font-medium">Snapshot READY
 <select className={input+' mt-1'} value={run} disabled={!readyRuns.length||busy} onChange={e=>setRun(e.target.value)}>
 <option value="">Pilih import READY</option>{run&&!currentRun&&<option value={run} disabled>Snapshot terpilih belum bisa diverifikasi</option>}{readyRuns.map(r=><option key={r.id} value={r.id}>{r.sourceName} · {r.asOf} · rev {r.revision}</option>)}</select></label>
 <p className="text-xs text-muted-foreground">Maksimal 200 kombinasi kode/currency, berdasarkan frekuensi. Exposure bruto raw, bukan LO/AB.</p>
 {(!run||!canReadSnapshots)&&<ReadFeedback read={history} title="daftar snapshot" empty="Belum ada snapshot yang diimpor" emptyAction={{label:'Buka Data Import',onClick:()=>chooseTab('import')}}/>}
 {!run&&history.phase==='ready'&&runs.length>0&&<WorkspaceFeedback kind="empty" title={readyRuns.length?'Pilih snapshot READY untuk melihat mapping':'Belum ada snapshot READY'} description={readyRuns.length?'Laporan mengikuti tanggal posisi dan revisi snapshot terpilih.':undefined} action={!readyRuns.length?{label:'Buka Data Import',onClick:()=>chooseTab('import')}:undefined}/>}
 <ReadFeedback read={unmapped} title="hasil mapping" context={snapshotScope} empty="Tidak ada kode unmapped pada snapshot ini"/>
 {!!unmapped.data?.rows.length&&<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Jenis','Kode','Currency','Baris','Exposure','Action'].map(x=><th scope="col" key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{unmapped.data.rows.map(r=><tr key={r.kind+r.code+r.currency} className="border-b border-border"><td className="p-3">{r.kind}</td><td className="p-3">{r.code}</td><td className="p-3">{r.currency}</td><td className="p-3">{r.count}</td><td className="p-3">{r.exposure}</td><td className="p-3"><button className={button} disabled={busy||unmapped.phase!=='ready'} onClick={()=>{chooseTab(r.kind);setQuery(r.code);setSearch(r.code);setEdit(r.kind==='party'?{code:r.code,name:'',category:'',revision:null}:{gl:r.code,group:'',normalSide:undefined,revision:null});}}>Lengkapi mapping</button></td></tr>)}</tbody></table></div>}</section>:<section className="space-y-4 rounded-xl border border-border bg-card p-5">
 <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();searchMasters();}}>
 <label className="w-full text-sm font-medium sm:max-w-xs">Cari master<input className={input+' mt-1'} value={query} maxLength={100} onChange={e=>setQuery(e.target.value)} placeholder="Kode, nama, atau grouping"/></label>
 <button type="submit" className={button+' inline-flex items-center gap-2'} disabled={busy}><RefreshCw aria-hidden="true" size={16}/>Tampilkan hasil</button>
 <button type="button" className={primary} disabled={busy} onClick={()=>setEdit({revision:null,...(tab==='party'?{code:'',name:'',category:''}:{gl:'',group:'',normalSide:undefined})})}>Tambah master</button></form>
 <MasterXlsxImport key={tab} kind={tab} api={api} disabled={busy} onBusy={setBusy} onProgress={setProgress} onError={setFailure} onSaved={refreshMasterFirst}/>
 {edit&&<div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-3">{(tab==='party'?['code','name','category']:['gl','group']).map(k=><label key={k} className="text-xs">{k}<input className={input} disabled={busy||edit.revision!==null&&['code','gl'].includes(k)} value={String(edit[k as keyof Master]??'')} onChange={e=>setEdit({...edit,[k]:e.target.value})}/></label>)}{tab==='account'&&<label className="text-xs">Normal balance<select className={input} value={edit.normalSide??''} onChange={e=>setEdit({...edit,normalSide:e.target.value})}><option value="">Pilih normal balance</option><option value="D">Debit</option><option value="C">Credit</option></select></label>}<div className="flex items-end gap-2"><button className={primary} disabled={busy} onClick={()=>void save()}>Simpan</button><button className={button} disabled={busy} onClick={()=>setEdit(null)}>Batal</button></div></div>}
 {masters.phase==='ready'&&!!masters.data?.rows.length&&<p role="status" className="text-xs text-muted-foreground">Hasil: {masterScope}</p>}
 <ReadFeedback read={masters} title={tab==='party'?'Master Party':'Master Account'} context={masterScope} empty={search?'Tidak ada master yang cocok dengan pencarian':'Belum ada data master'} emptyAction={search||after?{label:search?'Reset pencarian':'Kembali ke halaman pertama',onClick:()=>{setQuery('');setSearch('');setAfter('');}}:undefined}/>
 {!!masters.data?.rows.length&&<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Kode',tab==='party'?'Nama':'Grouping',tab==='party'?'Kategori':'Normal balance','Revisi','Action'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{masters.data.rows.map(r=><tr className="border-b border-border transition-colors hover:bg-muted/50" key={r.code??r.gl}><td className="p-3">{r.code??r.gl}</td><td className="p-3">{r.name??r.group}</td><td className="p-3">{r.category??r.normalSide}</td><td className="p-3">{r.revision}</td><td className="p-3"><button className={button} disabled={busy||masters.phase!=='ready'} onClick={()=>setEdit(r)}>Edit</button></td></tr>)}</tbody></table></div>}{after&&<button type="button" className={button} disabled={busy} onClick={()=>setAfter('')}>Halaman pertama</button>}{masters.data?.next&&<button type="button" className={button} disabled={busy||masters.phase!=='ready'} onClick={()=>setAfter(masters.data?.next??'')}>Halaman berikutnya</button>}
 </section>}
 </main></div></div>;
}
