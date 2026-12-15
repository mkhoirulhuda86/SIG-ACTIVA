"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, X } from "lucide-react";
import { exceptionDetails, fiscalDefault, isValidFiscal, previewReport } from "./settlementPreviewModel";
import type { CompanyReport, Fiscal, Outcome } from "./settlementPreviewModel";
import SettlementScheduleControl from "./SettlementScheduleControl";
import SettlementActualPanel from "./SettlementActualPanel";

const input = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const action = "rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-45";
const status: Record<Outcome, string> = {
  complete: "Selesai",
  "no-orders": "Tidak ada order",
  exception: "Ada exception",
  uncertain: "Hasil SAP belum pasti",
};
const examples: CompanyReport[] = [
  { company: "7000", outcome: "complete", selected: 7, exceptions: 0 },
  { company: "2000", outcome: "exception", selected: 4, exceptions: 2, orderExceptions: [{ order: "000000000123", reasons: ["Contoh: aturan settlement perlu diperiksa"] }] },
];
const periodLabel = ({ year, period }: Fiscal) => period.padStart(2, "0") + "/" + year;
type Job = { id: string; origin: string; fiscal: Fiscal; status: "Antrean" | "Berjalan" | "Selesai" };
type PilotJob = {
  id: string; company: string; year: number; period: number; status: "QUEUED" | "RUNNING" | "DONE" | "UNVERIFIED";
  result?: { status: string; orders: number | null; reason?: string } | null;
};
type Pilot = { company: string; jobs: PilotJob[] };
const pilotLabels = { QUEUED: "Antrean", RUNNING: "Berjalan", DONE: "Hasil diterima", UNVERIFIED: "Perlu verifikasi" };
const resultLabels: Record<string, string> = {
  NO_ORDERS: "Tidak ada order", TEST_PASSED: "Test Run tanpa error", TEST_EXCEPTION: "Ada exception",
  TEST_UNVERIFIED: "Hasil belum pasti", HELD: "Ditahan sebelum uji",
};

export default function SettlementPreview({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fiscal, setFiscal] = useState(() => fiscalDefault(new Date()));
  const [jobs, setJobs] = useState<Job[]>([]);
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [pilotStatus, setPilotStatus] = useState<"checking" | "demo" | "live" | "error">("checking");
  const [message, setMessage] = useState("");
  const [posting, setPosting] = useState(false);
  const pilotBusy = pilot?.jobs.some(item => item.status !== "DONE") ?? false;
  const isProduction = process.env.NEXT_PUBLIC_SETTLEMENT_PRODUCTION === "1";
  const devicePickerPreview = process.env.NEXT_PUBLIC_SETTLEMENT_DEVICE_PICKER_PREVIEW === "1";
  const scheduled = previewReport("scheduled", fiscalDefault(new Date()), examples, "daily-demo");
  const queue: Job[] = [
    ...jobs,
    { id: "auto-demo", origin: "Jadwal harian · contoh", fiscal: scheduled.fiscal, status: "Berjalan" },
    { id: "done-demo", origin: "Jadwal harian · contoh", fiscal: scheduled.fiscal, status: "Selesai" },
  ];
  const alreadyQueued = jobs.some(job => periodLabel(job.fiscal) === periodLabel(fiscal));

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  useEffect(() => {
    if (!open || isProduction) return;
    let closed = false;
    let busy = false;
    const controller = new AbortController();
    async function refresh() {
      if (closed || busy) return;
      busy = true;
      try {
        const response = await fetch("/api/settlement-pilot", { cache: "no-store", signal: controller.signal });
        if (closed) return;
        if (response.status === 404) {
          setPilotStatus("demo");
          setPilot(null);
          clearInterval(timer);
          return;
        }
        if (!response.ok) {
          setPilotStatus("error");
          setMessage(response.status === 403 ? "Pilot hanya tersedia untuk admin yang berwenang." : "Antrean pilot belum bisa dibaca.");
          return;
        }
        const data = await response.json() as Pilot;
        if (closed) return;
        setPilotStatus("live");
        setPilot(data);
      } catch {
        if (!closed) setPilotStatus("error");
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(() => { void refresh(); }, 10000);
    void refresh();
    return () => { closed = true; controller.abort(); clearInterval(timer); };
  }, [open, isProduction]);

  async function enqueuePilot() {
    setPosting(true);
    setMessage("");
    try {
      const response = await fetch("/api/settlement-pilot", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: Number(fiscal.year), period: Number(fiscal.period) }) });
      const out = await response.json() as { error?: string };
      setMessage(response.ok ? "Job Test Run masuk antrean. Status diperbarui otomatis." :
        (out.error ?? "Permintaan belum bisa dikirim."));
      if (response.ok) {
        const refresh = await fetch("/api/settlement-pilot", { cache: "no-store" });
        if (refresh.ok) setPilot(await refresh.json() as Pilot);
      }
    } catch {
      setMessage("Koneksi terputus. Cek antrean sebelum meminta ulang.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={onClose} aria-labelledby="settlement-preview-heading" className={`m-auto max-h-[94dvh] w-[min(58rem,calc(100vw-1rem))] max-w-none rounded-xl border border-slate-200 bg-white p-0 text-slate-950 shadow-2xl backdrop:bg-slate-950/50 ${isProduction ? "flex-col overflow-clip open:flex [@media(max-height:560px)]:max-h-[calc(100dvh-0.5rem)]" : "overflow-y-auto"}`}>
      <header className="flex shrink-0 items-start justify-between gap-3 bg-red-600 px-3 py-2.5 text-white [@media(max-height:560px)]:py-1 sm:px-4">
        <div>
          <h2 id="settlement-preview-heading" className="flex items-center gap-2 text-lg font-semibold"><Activity className="size-5" aria-hidden /> Settlement SAP</h2>
          <p className="mt-1 hidden text-sm text-red-50 sm:block">Jadwal hari kerja, permintaan periode, dan laporan agen</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-2 hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" aria-label="Tutup Settlement"><X className="size-5" aria-hidden /></button>
      </header>
      <div className={isProduction ? "flex min-h-0 flex-col gap-2 p-3 sm:px-4 [@media(max-height:560px)]:gap-1 [@media(max-height:560px)]:py-1.5" : "space-y-3 p-3 sm:px-4"}>
                {!isProduction && <p className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-900">
          {pilotStatus === "live" ? "Pilot Test Run · company " + pilot?.company + " · Jadwal dan posting SAP tidak aktif." :
            pilotStatus === "demo" ? "Preview · Data contoh. Jadwal belum aktif dan tidak ada posting SAP." :
            pilotStatus === "error" ? "Koneksi atau akses pilot belum tersedia. Tidak ada job yang dikirim." : "Memeriksa status antrean pilot…"}
        </p>}
        <div className="shrink-0"><SettlementScheduleControl open={open}/></div>
        {isProduction && <SettlementActualPanel open={open} year={fiscal.year} period={fiscal.period} onFiscalChange={setFiscal}/>}
        {!isProduction && <form className="space-y-3" onSubmit={event => {
          event.preventDefault();
          if (!isValidFiscal(fiscal) || posting) return;
          if (pilotStatus === "live" && !pilotBusy) { void enqueuePilot(); return; }
          if (pilotStatus !== "demo" || alreadyQueued) return;
          const next: Job = { id: crypto.randomUUID(), origin: "Permintaan manual · simulasi", fiscal: { ...fiscal }, status: "Antrean" };
          setJobs(previous => [next, ...previous]);
        }}>
          <h3 className="font-semibold">Settlement Manual</h3>
          <div className="grid items-end gap-3 sm:grid-cols-[minmax(7rem,10rem)_minmax(7rem,10rem)_auto]">
            <label className="text-sm font-medium">Periode fiskal
              <select className={input} value={fiscal.period} onChange={e => setFiscal({ ...fiscal, period: e.target.value })}>
                {Array.from({length:16}, (_, i) => <option key={i+1} value={i+1}>{String(i+1).padStart(2, "0")}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">Tahun fiskal
              <input className={input} inputMode="numeric" maxLength={4} value={fiscal.year} onChange={e => setFiscal({ ...fiscal, year:e.target.value })} />
            </label>
                        <div><button type="submit" className={action}
              disabled={!isValidFiscal(fiscal) || posting || (pilotStatus === "live" ? pilotBusy : pilotStatus !== "demo" || alreadyQueued)}>
              {pilotStatus === "live" ? "Minta Test Run" : "Minta Settlement · Simulasi"}
            </button></div>
          </div>
          {!isProduction && pilotStatus === "demo" && alreadyQueued && <p role="status" className="text-sm text-slate-600">Periode ini sudah masuk antrean simulasi.</p>}
          {pilotStatus === "live" && pilotBusy && <p className="text-sm text-slate-600">Selesaikan job aktif atau verifikasi hasil sebelumnya terlebih dahulu.</p>}
          {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
        </form>}
        {!isProduction && devicePickerPreview && <SettlementActualPanel open={open} year={fiscal.year} period={fiscal.period}/>}
        {!isProduction && pilotStatus === "live" && <div className="space-y-2" aria-live="polite">
          <h3 className="font-semibold">Antrean agen dan hasil Test Run</h3>
          {!pilot?.jobs.length && <p className="text-sm text-slate-600">Belum ada job pilot.</p>}
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
            {pilot?.jobs.map(job => <li key={job.id} className="space-y-1 py-2.5 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span>{periodLabel({ year: String(job.year), period: String(job.period) })} · Company {job.company}</span>
                <span className="rounded-full bg-slate-100 px-2 text-xs">{pilotLabels[job.status]}</span>
              </div>
              {job.result && <p className="text-slate-700">{resultLabels[job.result.status] ?? "Perlu diperiksa"}
                {job.result.orders === null ? "" : " · " + job.result.orders + " order"}
                {job.result.reason ? " · " + job.result.reason : ""}
              </p>}
            </li>)}
          </ul>
        </div>}
        {!isProduction && pilotStatus === "demo" && <>
        <div className="space-y-2" aria-live="polite">
          <h3 className="font-semibold">Antrean agen</h3>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3">
            {queue.map(job => <li key={job.id} className="flex flex-wrap justify-between gap-2 py-2.5 text-sm">
              <span>{periodLabel(job.fiscal)} · {job.origin}</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{job.status}</span>
            </li>)}
          </ul>
        </div>
        <div className="space-y-2">
          <h3 className="font-semibold">Laporan Settlement</h3>
          <details open className="rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-semibold">Contoh laporan harian · {periodLabel(scheduled.fiscal)}</summary>
            <ul className="mt-2 divide-y divide-slate-100">
              {scheduled.companies.map(item => {
                const { orders, unidentified } = exceptionDetails(item);
                return <li key={item.company} className="space-y-2 py-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                    <span>Company {item.company} · {item.selected} order</span>
                    <span className={item.outcome === "exception" || item.outcome === "uncertain" ? "font-medium text-amber-900" : ""}>
                      {status[item.outcome]}{item.exceptions > 0 ? " · " + item.exceptions + " order perlu diperiksa" : ""}
                    </span>
                  </div>
                  {(orders.length > 0 || unidentified > 0) && <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950">
                    <p className="font-semibold">Order yang perlu diperiksa</p>
                    {orders.length > 0 && <ul className="mt-2 space-y-1.5">
                      {orders.map(({ order, reasons }) => <li key={order}>
                        <strong className="select-all font-mono">{order}</strong>
                        {reasons.length > 0 && <span> · {reasons.join("; ")}</span>}
                      </li>)}
                    </ul>}
                    {unidentified > 0 && <p className="mt-2">{unidentified} order belum teridentifikasi. Cek rincian pesan KO8G.</p>}
                  </div>}
                </li>;
              })}
            </ul>
          </details>
        </div>
        </>}
      </div>
    </dialog>
  );
}
