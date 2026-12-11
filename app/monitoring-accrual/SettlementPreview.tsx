"use client";

import { useState } from "react";
import { ChevronDown, ListChecks, ShieldCheck } from "lucide-react";
import { canPreviewProduction, companySequence, fiscalDefault, rangeValid } from "./settlementPreviewModel";
import type { Company, CompanyChoice, Range, Review } from "./settlementPreviewModel";

const initRanges = { "7000": { first: "PM01", last: "PM19" }, "2000": { first: "PM01", last: "PM19" } };
const selectClass = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const primaryClass = "rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-45";
const statusText: Record<Review, string> = {
  clean: "Test Run berhasil; rekonsiliasi simulasi lengkap",
  exception: "Ada exception; periksa order bermasalah",
  unverified: "Hasil SAP belum terverifikasi; periksa manual",
  unreconciled: "Cek histori posting sebelum melanjutkan",
};
const demoCounts: Record<Company, number> = { "7000": 7, "2000": 4 };

export default function SettlementPreview() {
  const [open, setOpen] = useState(false);
  const [fiscal, setFiscal] = useState(() => fiscalDefault(new Date()));
  const [choice, setChoice] = useState<CompanyChoice>("7000");
  const [ranges, setRanges] = useState<Record<Company, Range>>(initRanges);
  const [review, setReview] = useState<Review>("clean");
  const [phase, setPhase] = useState<"form" | "review" | "confirm" | "done">("form");
  const [index, setIndex] = useState(0);
  const companies = companySequence(choice);
  const company = companies[index] ?? companies[0];
  const valid = /^(?:20|21)\d{2}$/.test(fiscal.year) && companies.every((c) => rangeValid(ranges[c]));
  const eligible = canPreviewProduction(review, demoCounts[company]);
  const titlePeriod = fiscal.period.padStart(2, "0") + "/" + fiscal.year;
  const changeRange = (code: Company, side: keyof Range, value: string) =>
    setRanges((previous) => ({ ...previous, [code]: { ...previous[code], [side]: value.toUpperCase() } }));

  return (
    <section className="mb-5 rounded-xl border border-slate-200 bg-white shadow-sm" aria-labelledby="settlement-preview-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 id="settlement-preview-heading" className="flex items-center gap-2 font-semibold text-slate-950"><ListChecks className="size-5 text-red-700" aria-hidden /> Settlement SAP</h2>
          <p className="mt-1 text-sm text-slate-600">KOC4 → KO8G Test Run → Review → Production Run</p>
        </div>
        <button type="button" aria-expanded={open} aria-controls="settlement-preview-panel" onClick={() => setOpen(!open)} className="flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">
          {open ? "Tutup panel" : "Buka Settlement"} <ChevronDown className="size-4" aria-hidden />
        </button>
      </div>
      {open && <div id="settlement-preview-panel" className="space-y-4 border-t border-slate-200 p-4">
        <p className="rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-900">
          Mode preview · Data contoh. Tidak terhubung ke SAP atau antrean agen; tidak ada posting.
        </p>
        {phase === "form" ? <>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm font-medium">Periode fiskal
              <select className={selectClass} value={fiscal.period} onChange={e => setFiscal({ ...fiscal, period: e.target.value })}>
                {Array.from({ length: 16 }, (_, i) => <option key={i + 1} value={i + 1}>{String(i + 1).padStart(2, "0")}</option>)}
              </select></label>
            <label className="text-sm font-medium">Tahun fiskal<input className={selectClass} inputMode="numeric" maxLength={4} value={fiscal.year} onChange={e => setFiscal({ ...fiscal, year: e.target.value })} /></label>
            <label className="text-sm font-medium">Company code
              <select className={selectClass} value={choice} onChange={e => setChoice(e.target.value as CompanyChoice)}>
                <option value="7000">7000 saja</option><option value="2000">2000 saja</option><option value="7000-2000">7000 lalu 2000</option>
              </select></label>
          </div>
          {companies.map(code => <fieldset key={code} className="rounded-lg border border-slate-200 px-3 pb-3">
            <legend className="px-1 text-sm font-medium">Order type company {code}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["first","last"] as const).map(side => <label key={side} className="text-sm">{side === "first" ? "PM awal" : "PM akhir"}<input value={ranges[code][side]} onChange={e => changeRange(code, side, e.target.value)} className={selectClass} maxLength={4} /></label>)}
            </div>
            <p className="mt-2 text-xs text-slate-600">PM01–PM19 menggunakan sembilan batch; range lain memakai pilihan khusus.</p>
          </fieldset>)}
          {!valid && <p className="text-sm text-red-800" role="status">Periksa tahun fiskal dan urutan range PM01 sampai PM19.</p>}
          <button type="button" disabled={!valid} className={primaryClass} onClick={() => { setIndex(0); setPhase("review"); }}>Simulasikan Test Run</button>
        </> : <>
          <div className="rounded-lg border border-slate-200 p-4" aria-live="polite">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Review settlement · Company {company} · {titlePeriod}</p>
            <h3 className="mt-1 text-base font-semibold">{demoCounts[company]} order contoh · {ranges[company].first}–{ranges[company].last}</h3>
            <p className="mt-2 text-sm">{statusText[review]}</p>
          </div>
          {phase === "review" && <>
            <label className="text-sm font-medium">Skenario review preview
              <select className={selectClass} value={review} onChange={e => setReview(e.target.value as Review)}>
                <option value="clean">Lulus dan histori bersih</option><option value="exception">Ada exception</option><option value="unverified">Hasil SAP belum pasti</option><option value="unreconciled">Histori belum direkonsiliasi</option>
              </select></label>
            <button type="button" className={primaryClass} disabled={!eligible} onClick={() => setPhase("confirm")}>Production Run · Preview</button>
          </>}
          {phase === "confirm" && eligible && <div className="rounded-lg border border-red-200 bg-red-50 p-4">
            <h3 className="flex items-center gap-2 font-semibold"><ShieldCheck className="size-4" aria-hidden /> Konfirmasi Production Run</h3>
            <p className="my-2 text-sm">Company {company}, periode {titlePeriod}, {demoCounts[company]} order contoh. Konfirmasi ini hanya menguji tampilan.</p>
            <button type="button" onClick={() => setPhase("done")} className={primaryClass}>Konfirmasi simulasi</button>
            <button type="button" className="ml-3 px-2 py-2 text-sm underline" onClick={() => setPhase("review")}>Batal</button>
          </div>}
          {phase === "done" && <div className="space-y-2">
            <p role="status" className="text-sm font-medium text-emerald-800">Simulasi konfirmasi selesai. Tidak ada posting.</p>
            {index + 1 < companies.length && <button type="button" className={primaryClass} onClick={() => { setIndex(index + 1); setReview("clean"); setPhase("review"); }}>Lanjutkan review company 2000</button>}
          </div>}
          <div><button type="button" className="text-sm text-slate-700 underline" onClick={() => { setPhase("form"); setReview("clean"); }}>Kembali ke parameter</button></div>
        </>}
      </div>}
    </section>
  );
}
