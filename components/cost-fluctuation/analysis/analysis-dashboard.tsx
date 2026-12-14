'use client';
import { Download, Info, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import { AnalysisSummary } from './analysis-summary';
import { AnalysisToolbar } from './analysis-toolbar';
import { AnalysisTreeTable } from './analysis-tree-table';
import { collectOptions, filterTree, selectAnalysisBasis } from './tree-utils';
import type { AnalysisResponse, Filters } from './types';
import type { AnalysisNode } from './types';
import { CommentaryEditor } from '../governance/commentary-editor';
import { governancePermissions } from '@/lib/cost-fluctuation/governance/presentation';
import { AccountEvidence } from './account-evidence';
import { basisLabels, parseAccountEvidenceKey, workspaceHref, type WorkspaceBasis } from '@/lib/cost-fluctuation/ui/workspace';
import type { ComparisonType } from '@/lib/cost-fluctuation/analysis/types';
import { formatIdr, formatPercent, periodLabel } from './formatting';

type Period={id:number;companyCode:string;fiscalYear:number;fiscalPeriod:number}; const empty:Filters={group:'',nature:'',materialOnly:false,needsCommentary:false};
export default function AnalysisDashboard({periodOptions,role,currentUserId,context,initialGroup='',followUp=false}:{periodOptions:Period[];role:string;currentUserId?:number;context?:{company:string;periodId:number;comparison:ComparisonType;basis:WorkspaceBasis};initialGroup?:string;followUp?:boolean}){
 const [company,setCompany]=useState(context?.company??'');const [periodId,setPeriodId]=useState(context?String(context.periodId):'');const [comparison,setComparison]=useState<string>(context?.comparison??'MOM');const [filters,setFilters]=useState<Filters>({...empty,group:initialGroup,materialOnly:followUp,unexplainedNatureOnly:followUp});const [data,setData]=useState<AnalysisResponse|null>(null);const [loading,setLoading]=useState(!!context);const [saving,setSaving]=useState(false);const [error,setError]=useState<'auth'|'integrity'|'missing'|'read'|null>(null);const request=useRef<AbortController|null>(null);const [selected,setSelected]=useState<AnalysisNode|null>(null);const [message,setMessage]=useState('');
 const companies=useMemo(()=>[...new Set(periodOptions.map(x=>x.companyCode))].sort(),[periodOptions]);const periods=periodOptions.filter(x=>x.companyCode===company);const basis=context?.basis??'COMBINED';const scoped=selectAnalysisBasis(data?.hierarchy??[],basis);const lineage=[...(data?.current?.periods??[]),...(data?.comparison?.periods??[])];const derivIds=new Set(lineage.filter(x=>x.basisCode==='DERIV').map(x=>x.periodId));const missingDeriv=basis==='DERIV'?lineage.filter(x=>x.basisCode==='GHOPO'&&!derivIds.has(x.periodId)):[];const options=collectOptions(scoped);const activeFilters=filters.group&&options.groups.length&&!options.groups.some(([key])=>key===filters.group)?{...filters,group:''}:filters;const visible=filterTree(scoped,activeFilters,data?.commentaries);
 const reset=()=>{request.current?.abort();setLoading(false);setData(null);setError(null);setSelected(null);setMessage('');setFilters(empty)};
 const load=useCallback(async()=>{
   if(!periodId)return false;
   request.current?.abort();
   const controller=new AbortController();
   request.current=controller;
   setLoading(true);setError(null);
   try {
     const response=await fetch(`/api/cost-fluctuation/commentary?periodId=${periodId}&comparison=${comparison}`,{cache:'no-store',signal:controller.signal});
     const body=await response.json().catch(()=>null) as AnalysisResponse|null;
     if(controller.signal.aborted)return false;
     if(response.status===401||response.status===403){
       setData(null);setSelected(null);setError('auth');return false;
     }
     if(response.status===409&&body?.code==='FLUCTUATION_INTEGRITY_ERROR'){
       setData(null);setSelected(null);setError('integrity');return false;
     }
     if(response.ok&&(body?.kind==='NOT_FOUND'||body?.kind==='INVALID_CURRENT')){
       setData(null);setSelected(null);setError('missing');return false;
     }
     if(!response.ok||!body||(body.status!=='AVAILABLE'&&body.status!=='UNAVAILABLE')||
       (body.status==='AVAILABLE'&&!Array.isArray(body.hierarchy))) {
       setError('read');return false;
     }
     setData(body);
     return true;
   } catch {
     if(!controller.signal.aborted)setError('read');
     return false;
   } finally {
     if(!controller.signal.aborted)setLoading(false);
   }
 },[comparison,periodId]);
 useEffect(()=>()=>request.current?.abort(),[]);
 const contextual=!!context;
 useEffect(()=>{if(contextual)void load();},[contextual,load]);

 const action=async(kind:'draft'|'submit'|'return'|'review',payload?:string)=>{
   if(saving||loading||error)return;
   const current=data?.commentaries?.find(item=>item.analysisKey===selected?.key);if(kind!=='draft'&&!current)return;
   setSaving(true);setMessage('');
   const path=kind==='draft'?'/api/cost-fluctuation/commentary/draft':`/api/cost-fluctuation/commentary/${current!.id}/${kind}`;
   const body=kind==='draft'?{periodId:Number(periodId),comparisonType:comparison,analysisKey:selected?.key,reason:payload}:{reviewerNote:payload};
   try{
     const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
     const result=await response.json();if(!response.ok)throw new Error(result.error??'Penjelasan gagal diperbarui.');
     const refreshed=await load();
     setMessage(refreshed?'Penjelasan berhasil diperbarui.':'Penjelasan tersimpan. Muat ulang analisis untuk melihat status terbaru.');
   }catch(e){setMessage(e instanceof Error?e.message:'Penjelasan gagal diperbarui.');}
   finally{setSaving(false);}
 };
 const current=data?.commentaries?.find(item=>item.analysisKey===selected?.key);const permissions=governancePermissions(role);
 return <section className="space-y-4"><AnalysisToolbar contextual={!!context} companies={companies} company={company} periods={periods} periodId={periodId} comparison={comparison} filters={activeFilters} groups={options.groups} natures={options.natures} loading={loading||saving} onCompany={value=>{setCompany(value);setPeriodId(String(periodOptions.find(x=>x.companyCode===value)?.id??''));reset()}} onPeriod={value=>{setPeriodId(value);reset()}} onComparison={value=>{setComparison(value);reset()}} onFilters={setFilters} onLoad={()=>void load()}/>
 {periodOptions.length===0&&<Notice icon="info" text="Belum ada periode Cost Structure berstatus FINALIZED."/>}
 {error==='auth'&&<WorkspaceFeedback kind="error" title="Akses analisis tidak tersedia" description="Sesi mungkin telah berakhir atau akun Anda tidak memiliki akses." action={{label:'Masuk kembali',href:'/login'}}/>}
 {error==='integrity'&&<WorkspaceFeedback kind="error" title="Data analisis belum dapat diverifikasi" description="Selisih tidak ditampilkan. Periksa versi dan status TB periode terpilih." action={{label:'Periksa Kelola TB',href:workspaceHref('/cost-structure/upload',context??{company,periodId:Number(periodId)})}}/>}
 {error==='missing'&&<WorkspaceFeedback kind="empty" title="TB final periode terpilih tidak tersedia" description="Periksa apakah TB final untuk periode ini masih tersedia." action={{label:'Periksa Kelola TB',href:workspaceHref('/cost-structure/upload',context??{company,periodId:Number(periodId)})}}/>}
 {error==='read'&&<WorkspaceFeedback kind="error" title="Analisis gagal dimuat" description={data?'Data terakhir masih terlihat. Muat ulang sebelum mengunduh atau memperbarui penjelasan.':'Coba lagi tanpa mengubah perusahaan, periode, atau filter.'} action={{label:'Coba lagi',onClick:()=>void load()}}/>}
 {data?.status==='UNAVAILABLE'&&<><Notice icon="info" text={`Pembanding ${data.comparisonLabel??comparison} belum lengkap.${data.missingPeriods?.length?` TB final belum tersedia: ${data.missingPeriods.map(month=>periodLabel(month.fiscalYear,month.fiscalPeriod)).join(', ')}.`:''} Data yang belum ada tidak dianggap nol.`}/><Link prefetch={false} href={workspaceHref('/cost-structure/upload',context??{})} className="inline-flex text-sm font-semibold text-primary hover:underline">Periksa Kelola TB</Link></>}
 {loading&&(data?<p className="text-sm text-muted-foreground" role="status">Memperbarui analisis…</p>:<WorkspaceFeedback kind="loading" title="Memuat rincian analisis…"/>)}
 {data?.status==='AVAILABLE'&&missingDeriv.length>0&&<Notice icon="info" text={`Sumber Derivatif belum tersedia: ${missingDeriv.map(month=>periodLabel(month.fiscalYear,month.fiscalPeriod)).join(', ')}. Selisih Derivatif tidak ditampilkan.`}/>}
 {data?.status==='AVAILABLE'&&scoped[0]&&!missingDeriv.length&&<><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-medium text-slate-700">{data.comparisonLabel}</p><p className="text-xs text-slate-500">Basis: {basisLabels[basis]} · versi aktif TB final</p></div>{!error&&!loading&&<a className="flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-primary" href={`/api/cost-fluctuation/export?periodId=${periodId}&comparison=${comparison}`}><Download aria-hidden="true" className="h-4 w-4"/>Unduh analisis Excel{basis==='GHOPO'||basis==='DERIV'?' (semua basis)':''}</a>}</div><AnalysisSummary root={scoped[0]} commentaries={data.commentaries}/><AnalysisTreeTable key={activeFilters.group+activeFilters.nature} nodes={visible} commentaries={data.commentaries} onCommentary={setSelected}/></>}
 {selected&&<AnalysisDetailsDialog onDismiss={()=>setSelected(null)}>{message&&<p className="mb-3 rounded border bg-white p-3 text-sm">{message}</p>}<CommentaryEditor key={`${selected.key}:${current?.id??'new'}:${current?.status??'OPEN'}`} analysisKey={selected.key} commentary={current} suggestedText={selected.suggestedCommentary?.text} permissions={permissions} currentUserId={currentUserId} busy={loading||saving||!!error} onAction={action} context={<div className="grid grid-cols-2 gap-2 rounded bg-slate-100 p-3 text-sm"><strong className="col-span-2">{selected.label}</strong><span>Periode dipilih: {formatIdr(selected.currentAmount)}</span><span>Pembanding: {formatIdr(selected.comparisonAmount)}</span><span>Selisih: {formatIdr(selected.varianceAmount)}</span><span>Selisih %: {formatPercent(selected.variancePercent,selected.variancePercentStatus)}</span></div>}/>{selected.nodeType==='COA'&&parseAccountEvidenceKey(selected.key)&&<AccountEvidence key={selected.key} accountKey={selected.key} periodId={periodId} comparison={comparison as ComparisonType}/>}</AnalysisDetailsDialog>}
 </section>
}
function Notice({text}:{icon:'info';text:string}){return <div role="status" className="flex items-start gap-3 rounded-xl border bg-card p-4 text-card-foreground"><Info aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground"/><p className="text-sm">{text}</p></div>}

function AnalysisDetailsDialog({children,onDismiss}:{children:ReactNode;onDismiss:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
   const node=dialog.current;
   if(!node)return;
   const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
   node.showModal();
   return ()=>{node.close();opener?.focus()};
 },[]);
 return <dialog ref={dialog} aria-labelledby="analysis-details-title"
   className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-dvh w-full max-w-none overflow-y-auto border-l bg-card p-4 text-card-foreground shadow-2xl backdrop:bg-slate-950/40 sm:max-w-xl"
   onCancel={event=>{event.preventDefault();onDismiss();}}
   onClick={event=>{
     if(event.target!==event.currentTarget)return;
     const box=event.currentTarget.getBoundingClientRect();
     if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)onDismiss();
   }}>
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id="analysis-details-title" className="font-semibold">Penjelasan dan rincian akun</h2>
      <button type="button" className="flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-sm focus-visible:outline-2 focus-visible:outline-primary" onClick={onDismiss}><X aria-hidden="true" className="h-4 w-4"/>Tutup</button>
    </div>
    {children}
 </dialog>
}
