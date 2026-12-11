"use client";

import { useEffect, useState } from 'react';
import { CalendarClock, Pause, Play } from 'lucide-react';
import { nextScheduleWib, validateScheduleRequest, WORKDAYS } from '@/lib/settlement/schedule-control';
import type { SchedulePlan } from '@/lib/settlement/schedule-control';

type Response = {plan:SchedulePlan; environment:'preview'|'production'; dispatchReady:boolean};
const btn = "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50";
const fmt = (minutes:number) => String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0');

export default function SettlementScheduleControl({open}:{open:boolean}) {
  const [saved,setSaved]=useState<Response|null>(null);
  const [time,setTime]=useState('');
  const [days,setDays]=useState(31);
  const [dates,setDates]=useState('');
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [refresh,setRefresh]=useState(0);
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
      if(updateDraft)loadDraft(result.plan);
      setMsg(updateDraft?'Pengaturan tersimpan.':(result.plan.paused?'Jadwal otomatis dijeda.':'Jadwal simulasi dilanjutkan.'));
    } catch(e) {setMsg(e instanceof Error?e.message:'Pengaturan belum tersimpan.');}
    finally {setBusy(false);}
  }

  if(!saved) return <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
    <div className="flex items-center gap-2 font-semibold"><CalendarClock size={17}/> Jadwal harian</div>
    <p className="mt-1">{msg||'Jadwal otomatis belum diaktifkan.'}</p>
  </div>;

  const isPreview=saved.environment==='preview';
  const next=nextScheduleWib(saved.plan,new Date());
  return <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-label="Pengaturan jadwal Settlement">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="inline-flex items-center gap-2 font-semibold"><CalendarClock size={17}/> Jadwal harian</h3>
      <span className="rounded-full border bg-white px-3 py-1 text-xs font-semibold">{saved.plan.paused?'Dijeda':isPreview?'Simulasi aktif':'Aktif'}</span>
    </div>
    <p className="text-sm text-slate-700">Pause menahan jadwal otomatis berikutnya, tidak memutus job yang sedang berjalan. Permintaan manual terpisah.</p>
    {!saved.dispatchReady && <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">{isPreview?'Preview pengaturan. Jadwal tidak mengirim job SAP atau posting.':'Posting terjadwal masih nonaktif. Jam dan hari bisa disiapkan lebih dulu.'}</p>}
    {next && <p className="text-xs text-slate-700">Waktu berikutnya sesuai pengaturan: {new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'medium',timeStyle:'short'}).format(new Date(next))} WIB.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={btn} disabled={busy||saved.plan.paused} onClick={()=>void persist({...saved.plan,paused:true},false)}><Pause size={15}/> Pause jadwal</button>
      <button type="button" className={btn} disabled={busy||!saved.plan.paused||(!isPreview&&!saved.dispatchReady)} onClick={()=>void persist({...saved.plan,paused:false},false)}><Play size={15}/> Resume jadwal</button>
    </div>
    <form className="space-y-2" onSubmit={event=>{
      event.preventDefault();
      try {
        if(!/^\d{2}:\d{2}$/.test(time))throw Error('Jam belum valid.');
        const [h,m]=time.split(':').map(Number);
        void persist(validateScheduleRequest({...saved.plan,minuteOfDay:h*60+m,daysMask:days,excludedDates:dates.split(/[\n,\s]+/).filter(Boolean)}),true);
      } catch(e) {setMsg(e instanceof Error?e.message:'Periksa pengaturan jadwal.');}
    }}>
      <label className="block text-sm font-medium">Jam mulai (WIB)
        <input type="time" required value={time} onChange={e=>setTime(e.target.value)} className="ml-2 rounded border bg-white px-2 py-1"/>
      </label>
      <fieldset><legend className="text-sm font-medium">Hari kerja</legend>
        <div className="flex flex-wrap gap-3">{WORKDAYS.map((day,i)=><label className="text-sm" key={day}><input type="checkbox" className="mr-1" checked={(days&(1<<i))!==0} onChange={()=>setDays(v=>v^(1<<i))}/>{day}</label>)}</div>
      </fieldset>
      <label className="block text-sm font-medium">Tanggal libur (opsional)
        <textarea value={dates} onChange={e=>setDates(e.target.value)} rows={2} className="block w-full rounded border bg-white p-2 text-sm" placeholder="2026-12-25"/>
      </label>
      <div className="flex gap-2">
        <button className={btn} type="submit" disabled={busy||days===0}>Simpan jadwal</button>
        <button className={btn} type="button" disabled={busy} onClick={()=>setRefresh(v=>v+1)}>Muat ulang</button>
      </div>
    </form>
    {msg&&<p role="status" className="text-sm text-slate-700">{msg}</p>}
  </section>;
}
