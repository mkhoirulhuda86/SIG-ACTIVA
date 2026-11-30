'use client';
import {useEffect,useState} from 'react';
import dynamic from 'next/dynamic';
import {Database,AlertCircle,RefreshCw,CheckCircle2} from 'lucide-react';
import RawXlsxImport from './RawXlsxImport';
import MasterXlsxImport from './MasterXlsxImport';
const Header=dynamic(()=>import('../components/Header'),{ssr:false});
const Sidebar=dynamic(()=>import('../components/Sidebar'),{ssr:false});
const base='/api/balance-monitoring';
type Master={code?:string;gl?:string;name?:string;category?:string;group?:string;normalSide?:string;revision:number|null};
type Run={id:string;sourceName:string;state:string;baseline:string;movement:string;expected:Record<string,number>};
type Missing={kind:'party'|'account';code:string;currency:string;count:number;exposure:string};
const input='w-full rounded-md border border-border bg-background px-3 py-2 text-sm';
const button='rounded-md border border-border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50';
const primary='rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50';
async function api(path:string,body?:unknown){
 const response=await fetch(base+path,{cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
 const data=await response.json();if(!response.ok)throw Object.assign(Error(data.error??'Request gagal'),{status:response.status});return data;
}
export default function BalanceManagement(){
 const [open,setOpen]=useState(false),[tab,setTab]=useState<'import'|'party'|'account'|'unmapped'>('import');
 const [runs,setRuns]=useState<Run[]>([]),[run,setRun]=useState('');
 const [busy,setBusy]=useState(false),[progress,setProgress]=useState(''),[message,setMessage]=useState(''),[failure,setFailure]=useState('');
 const [query,setQuery]=useState(''),[rows,setRows]=useState<Master[]>([]),[next,setNext]=useState<string|null>(null),[missing,setMissing]=useState<Missing[]>([]);
 const [edit,setEdit]=useState<Master|null>(null);
 async function refreshRuns(){try{const d=await api('/import');setRuns(d.rows);}catch(e){setFailure((e as Error).message);}}
 async function refreshMasters(kind:'party'|'account',after=''){const d=await api('/masters?'+new URLSearchParams({kind,q:query,after}));setRows(d.rows);setNext(d.next);}
 useEffect(()=>{void refreshRuns();},[]);
 useEffect(()=>{setRows([]);setNext(null);setMissing([]);setFailure('');if(tab==='party'||tab==='account')void refreshMasters(tab).catch(e=>setFailure(e.message));else if(tab==='unmapped'&&run)void api('/masters?'+new URLSearchParams({kind:'unmapped',id:run})).then(d=>setMissing(d.rows)).catch(e=>setFailure(e.message));},[tab,run]); // eslint-disable-line react-hooks/exhaustive-deps
 async function save(){if(!edit||(tab!=='party'&&tab!=='account'))return;setBusy(true);setFailure('');try{await api('/masters',{kind:tab,rows:[edit]});setMessage('Master tersimpan. Raw SAP tidak diubah.');setEdit(null);await refreshMasters(tab);}catch(e){setFailure((e as Error).message);}finally{setBusy(false);}}
 return <div className="flex min-h-screen overflow-x-hidden bg-background">
 {open&&<button aria-label="Tutup menu" className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={()=>setOpen(false)}/>}
 <div className={'fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 motion-reduce:transition-none '+(open?'translate-x-0':'-translate-x-full lg:translate-x-0')}><Sidebar onClose={()=>setOpen(false)}/></div>
 <div className="min-w-0 flex-1 lg:ml-64"><Header title="Balance Monitoring | Data Management" subtitle="Import raw SAP dan maintenance master" onMenuClick={()=>setOpen(v=>!v)}/>
 <main className="space-y-4 p-4 sm:p-6 md:p-8" data-aos="fade-up">
 <div className="flex flex-wrap gap-2">{([['import','Data Import'],['party','Master Party'],['account','Master Account'],['unmapped','Unmapped']] as const).map(([k,label])=><button key={k} disabled={busy} onClick={()=>{setTab(k);setEdit(null);setMessage('');}} className={tab===k?primary:button}>{label}</button>)}</div>
 {failure&&<div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><AlertCircle size={18}/>{failure}</div>}
 {message&&<div role="status" className="flex gap-2 rounded-lg border border-emerald-200 p-3 text-sm text-emerald-700"><CheckCircle2 size={18}/>{message}</div>}
 {progress&&<p aria-live="polite" className="text-sm font-semibold">{progress}</p>}
 {tab==='import'?<>
 <RawXlsxImport api={api} disabled={busy} onBusy={setBusy} onProgress={setProgress} onError={setFailure} onReady={async(id,message)=>{setMessage(message);setRun(id);await refreshRuns();}}/>
 <section className="rounded-xl border border-border bg-card p-5"><h2 className="mb-3 flex items-center gap-2 font-semibold"><Database size={18}/> Riwayat import</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Sumber','Baseline','Movement','Jumlah rencana','Status','Action'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{runs.map(r=><tr className="border-b border-border" key={r.id}><td className="p-3">{r.sourceName}</td><td className="p-3">{r.baseline.slice(0,10)}</td><td className="p-3">{r.movement.slice(0,10)}</td><td className="p-3 tabular-nums">{Object.values(r.expected).reduce((a,b)=>a+b,0).toLocaleString('id-ID')}</td><td className="p-3">{r.state}</td><td className="p-3">{r.state==='READY'&&<button className={button} disabled={busy} onClick={()=>{setRun(r.id);setTab('unmapped');}}>Review mapping</button>}{r.state==='STAGING'&&<button className={button} disabled={busy} onClick={()=>{if(window.confirm('Batalkan staging ini?'))void api('/import',{action:'cancel',id:r.id}).then(refreshRuns).catch(e=>setFailure(e.message));}}>Batalkan</button>}</td></tr>)}</tbody></table></div></section>
 </>:tab==='unmapped'?<section className="space-y-3 rounded-xl border border-border bg-card p-5"><h2 className="font-semibold">Unmapped — seluruh raw snapshot</h2><select className={input} value={run} onChange={e=>setRun(e.target.value)}><option value="">Pilih import READY</option>{runs.filter(r=>r.state==='READY').map(r=><option key={r.id} value={r.id}>{r.sourceName} · {r.baseline.slice(0,10)}</option>)}</select><p className="text-xs text-muted-foreground">Maksimal 200 kombinasi kode/currency, berdasarkan frekuensi. Exposure bruto raw, bukan LO/AB.</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Jenis','Kode','Currency','Baris','Exposure','Action'].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{missing.map(r=><tr key={r.kind+r.code+r.currency} className="border-b border-border"><td className="p-3">{r.kind}</td><td className="p-3">{r.code}</td><td className="p-3">{r.currency}</td><td className="p-3">{r.count}</td><td className="p-3">{r.exposure}</td><td className="p-3"><button className={button} onClick={()=>{setTab(r.kind);setQuery(r.code);setEdit(r.kind==='party'?{code:r.code,name:'',category:'',revision:null}:{gl:r.code,group:'',normalSide:undefined,revision:null});}}>Lengkapi mapping</button></td></tr>)}</tbody></table></div></section>:<section className="space-y-4 rounded-xl border border-border bg-card p-5">
 <div className="flex flex-wrap gap-2"><input className={input+' max-w-xs'} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Cari kode, nama, grouping"/><button className={button} disabled={busy} onClick={()=>void refreshMasters(tab).catch(e=>setFailure(e.message))}><RefreshCw size={16}/></button><button className={primary} disabled={busy} onClick={()=>setEdit({revision:null,...(tab==='party'?{code:'',name:'',category:''}:{gl:'',group:'',normalSide:undefined})})}>Tambah master</button></div>
 <MasterXlsxImport key={tab} kind={tab} api={api} disabled={busy} onBusy={setBusy} onProgress={setProgress} onError={setFailure} onSaved={()=>refreshMasters(tab)}/>
 {edit&&<div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-3">{(tab==='party'?['code','name','category']:['gl','group']).map(k=><label key={k} className="text-xs">{k}<input className={input} disabled={busy||edit.revision!==null&&['code','gl'].includes(k)} value={String(edit[k as keyof Master]??'')} onChange={e=>setEdit({...edit,[k]:e.target.value})}/></label>)}{tab==='account'&&<label className="text-xs">Normal balance<select className={input} value={edit.normalSide??''} onChange={e=>setEdit({...edit,normalSide:e.target.value})}><option value="">Pilih normal balance</option><option value="D">Debit</option><option value="C">Credit</option></select></label>}<div className="flex items-end gap-2"><button className={primary} disabled={busy} onClick={()=>void save()}>Simpan</button><button className={button} disabled={busy} onClick={()=>setEdit(null)}>Batal</button></div></div>}
 <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr>{['Kode',tab==='party'?'Nama':'Grouping',tab==='party'?'Kategori':'Normal balance','Revisi','Action'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{rows.map(r=><tr className="border-b border-border transition-colors hover:bg-muted/50" key={r.code??r.gl}><td className="p-3">{r.code??r.gl}</td><td className="p-3">{r.name??r.group}</td><td className="p-3">{r.category??r.normalSide}</td><td className="p-3">{r.revision}</td><td className="p-3"><button className={button} disabled={busy} onClick={()=>setEdit(r)}>Edit</button></td></tr>)}</tbody></table></div>{next&&<button className={button} onClick={()=>void refreshMasters(tab,next).catch(e=>setFailure(e.message))}>Halaman berikutnya</button>}
 </section>}
 </main></div></div>;
}
