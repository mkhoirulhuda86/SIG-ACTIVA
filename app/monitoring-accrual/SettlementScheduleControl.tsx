"use client";

import { useEffect, useRef, useState } from 'react';
import { CalendarClock, Pause, Play } from 'lucide-react';
import { nextScheduleWib, validateScheduleRequest, WORKDAYS } from '@/lib/settlement/schedule-control';
import type { SchedulePlan } from '@/lib/settlement/schedule-control';

type Response = {plan:SchedulePlan; environment:'preview'|'production'; dispatchReady:boolean};
const btn = "inline-flex items-center gap-2 min-h-11 [@media(max-height:560px)]:min-h-9 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const compactBtn = "inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-700 disabled:opacity-50";
const fmt = (minutes:number) => String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0');

export default function SettlementScheduleControl({open}:{open:boolean}) {
  const [saved,setSaved]=useState<Response|null>(null);
  const [time,setTime]=useState('');
  const [days,setDays]=useState(31);
  const [dates,setDates]=useState('');
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [refresh,setRefresh]=useState(0);
  const settings=useRef<HTMLDialogElement>(null);
  const settingsButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(!open&&settings.current?.open)settings.current.close();},[open]);
  function loadDraft(plan:SchedulePlan) {
    setTime(fmt(plan.minuteOfDay));setDays(plan.daysMask);setDates(plan.excludedDates.join('\n'));
  }
  useEffect(() => {
    if (!open) return;
    const ctrl=new AbortController();
    async function load(){
      try {
        const r=await fetch('/api/settlement-schedule',{cache:'no-store',signal:ctrl.signal});
        if (ctrl.signal.aborted) return;
        if(r.status===404){setSaved(null);return;}
        if(!r.ok)throw Error('Pengaturan jadwal belum tersedia.');
        const p=await r.json() as Response;
        if(ctrl.signal.aborted)return;
        setSaved(p);loadDraft(p.plan);setMsg('');
      } catch {if(!ctrl.signal.aborted)setMsg('Pengaturan jadwal belum tersedia.');}
    }
    void load();
    return () => ctrl.abort();
  },[open,refresh]);

  async function persist(value:SchedulePlan, updateDraft:boolean) {
    setBusy(true);setMsg('');
    try {
      const r=await fetch('/api/settlement-schedule',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
      const result=await r.json() as Response & {error?:string};
      if (!r.ok) throw Error(result.error||'Pengaturan belum tersimpan.');
      setSaved(result);
      if(updateDraft){loadDraft(result.plan);settings.current?.close();}
      setMsg(updateDraft?'Pengaturan tersimpan.':(result.plan.paused?'Jadwal otomatis dijeda.':result.environment==='preview'?'Jadwal simulasi dilanjutkan.':'Jadwal otomatis dilanjutkan.'));
    } catch(e) {setMsg(e instanceof Error?e.message:'Pengaturan belum tersimpan.');}
    finally {setBusy(false);}
  }

  if(!saved) return <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
    <div className="flex items-center gap-2 font-semibold"><CalendarClock size={17}/> Jadwal harian</div>
    <p className="mt-1">{msg||'Jadwal otomatis belum diaktifkan.'}</p>
  </div>;

  const isPreview=saved.environment==='preview';
  const next=nextScheduleWib(saved.plan,new Date());
  const configuredDays=saved.plan.daysMask===31?'Senin–Jumat':WORKDAYS.filter((_,i)=>(saved.plan.daysMask&(1<<i))!==0).join(', ');
  const nextLabel=next&&(isPreview||saved.dispatchReady)&&!saved.plan.paused
    ?new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'}).format(new Date(next))
    :null;
  const status=!isPreview&&!saved.dispatchReady?'Belum aktif':saved.plan.paused?'Dijeda':isPreview?'Simulasi aktif':'Aktif';
  return <section className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2" aria-label="Pengaturan jadwal Settlement">
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold"><CalendarClock size={16} aria-hidden/> Jadwal harian</h3>
          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700">{status}</span>
        </div>
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-700">
          <span>{fmt(saved.plan.minuteOfDay)} WIB · {configuredDays}</span>
          {nextLabel&&<span className="hidden sm:inline">Berikutnya: {nextLabel} WIB</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={compactBtn} disabled={busy||saved.plan.paused} onClick={()=>void persist({...saved.plan,paused:true},false)}><Pause size={14} aria-hidden/> Pause</button>
        <button type="button" className={compactBtn} disabled={busy||!saved.plan.paused||(!isPreview&&!saved.dispatchReady)} onClick={()=>void persist({...saved.plan,paused:false},false)}><Play size={14} aria-hidden/> Resume</button>
        <button ref={settingsButton} type="button" className={compactBtn} aria-haspopup="dialog" disabled={busy}
          onClick={()=>{loadDraft(saved.plan);setMsg('');settings.current?.showModal();}}>Atur Jadwal</button>
      </div>
    </div>
    {isPreview&&!saved.dispatchReady&&<p className="mt-1 text-xs text-amber-900">Preview pengaturan. Jadwal tidak mengirim job SAP atau posting.</p>}
    <dialog ref={settings} aria-labelledby="settlement-schedule-settings-heading"
      className="m-auto max-h-[85dvh] w-[min(30rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-900/40"
      onClose={()=>{if(open)settingsButton.current?.focus();}}
      onCancel={event=>{event.stopPropagation();if(busy)event.preventDefault();}}>
    <h4 id="settlement-schedule-settings-heading" className="mb-3 text-base font-semibold">Atur Jadwal Settlement</h4>
    <form className="space-y-3" onSubmit={event=>{
      event.preventDefault();
      try {
        if(!/^\d{2}:\d{2}$/.test(time))throw Error('Jam belum valid.');
        const [h,m]=time.split(':').map(Number);
        void persist(validateScheduleRequest({...saved.plan,minuteOfDay:h*60+m,daysMask:days,excludedDates:dates.split(/[\n,\s]+/).filter(Boolean)}),true);
      } catch(e) {setMsg(e instanceof Error?e.message:'Periksa pengaturan jadwal.');}
    }}>
      <label className="block text-sm font-medium">Jam mulai (WIB)
        <input type="time" required value={time} onChange={e=>setTime(e.target.value)} className="ml-2 min-h-11 rounded border bg-white px-2 py-1"/>
      </label>
      <fieldset><legend className="text-sm font-medium">Hari kerja</legend>
        <div className="flex flex-wrap gap-3">{WORKDAYS.map((day,i)=><label className="text-sm" key={day}><input type="checkbox" className="mr-1" checked={(days&(1<<i))!==0} onChange={()=>setDays(v=>v^(1<<i))}/>{day}</label>)}</div>
      </fieldset>
      <label className="block text-sm font-medium">Tanggal libur (opsional)
        <textarea value={dates} onChange={e=>setDates(e.target.value)} rows={2} className="block w-full rounded border bg-white p-2 text-sm" placeholder="2026-12-25"/>
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <button className={btn} type="button" disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Muat ulang</button>
        <button className={btn} type="button" disabled={busy} onClick={()=>settings.current?.close()}>Batal</button>
        <button className={btn+' border-red-700 bg-red-700 text-white'} type="submit" disabled={busy||days===0}>{busy?'Menyimpan…':'Simpan jadwal'}</button>
      </div>
      {msg&&<p role="status" className="text-sm text-slate-700">{msg}</p>}
    </form>
    </dialog>
    {msg&&<p role="status" className="mt-1 text-xs text-slate-700">{msg}</p>}
  </section>;
}
