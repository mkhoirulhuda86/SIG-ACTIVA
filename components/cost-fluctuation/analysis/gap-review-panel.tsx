import type { AnalysisResponse } from './types';
import { formatIdr, formatPercent } from './formatting';

const labels:Record<string,string>={ACCRUAL:'Petunjuk akrual',INVOICE:'Petunjuk tagihan',VEHICLE_TAX:'Pajak kendaraan',
 WATER_BILL:'Tagihan air',SOCIAL_PROGRAM:'Kegiatan sosial',FREIGHT:'Angkutan',CORRECTION:'Petunjuk koreksi',OTHER:'Belum terklasifikasi'};
const statuses:Record<string,string>={VERIFIED_ITEMS:'Target item jurnal tercapai',PARTIAL_ITEMS:'Bukti jurnal masih parsial',
 NO_EXPORT:'Ekspor jurnal belum tersedia',SCOPE_MISMATCH:'Cakupan SAP belum cocok dengan TB',
 QUEUED:'Bukti jurnal dalam antrean',RUNNING:'Bukti jurnal sedang ditarik',FAILED:'Penarikan jurnal gagal',SKIPPED:'Cakupan GL belum dapat ditelusuri otomatis'};
function billions(value:string) {
 const m=/^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value);
 if(!m)return '—';
 const whole=m[2].padStart(10,'0');
 if(Number(value)!==0&&Math.abs(Number(value))<5_000_000)return (m[1]==='-'?'−':'')+'< Rp 0,01 miliar';
 return formatIdr(m[1]+whole.slice(0,-9)+'.'+whole.slice(-9)+(m[3]??''))+' miliar';
}
const pct=(n:number|null)=>n===null?'Tidak berlaku':formatPercent((n/100).toFixed(2));
export function GapReviewPanel({review,proof,basis}:{review:AnalysisResponse['gapReview'];proof:AnalysisResponse['journalProof'];basis:string}){
 const shown=(review??[]).filter(x=>basis==='COMBINED'||x.basis===basis);
 if(!shown.some(x=>x.groups.length))return null;
 return <details className="rounded-lg border bg-card p-4" data-testid="pareto-gap-review">
   <summary className="cursor-pointer font-semibold">Pembentuk selisih · Pareto 70%</summary>
   <p className="mt-2 text-xs text-muted-foreground">Cakupan dihitung dari sisa selisih neto. Angka TB dan bukti jurnal ditampilkan terpisah.</p>
   {shown.map(b=><section className="mt-4 space-y-2" key={b.basis}>
    <h4 className="text-sm font-semibold">{b.label}</h4>
    {b.groups.map(g=><details className="rounded-md border p-2" key={g.key}>
     <summary className="cursor-pointer text-sm font-medium">{g.label} · {billions(g.amount)} · TB {pct(g.coverage)}</summary>
     <p className="mt-2 text-xs text-muted-foreground">Sisa gap: {billions(g.residual)}{g.coverage!==null&&!g.targetMet?' · belum mencapai 70%':''}</p>
     {g.natures.map(n=><section className="mt-2 border-t pt-2 text-sm" key={n.key}>
      <div className="font-medium">{n.label} · {billions(n.amount)} · Pembentuk {pct(n.coverage)}</div>
      {n.journalRequired&&<p className="text-xs text-muted-foreground">Perlu penelusuran jurnal. {n.picked.some(x=>x.isAccount)?null:'Belum ada GL dengan cakupan yang dapat dicocokkan.'}</p>}
      <ul className="ml-4 mt-1 space-y-1">
       {n.picked.map(x=>{
        // The current artifact is pinned to a unique company-wide GL in the
        // accounting TB. Never reuse it for DERIV or a different group slice.
        const journal=n.journalRequired&&x.isAccount&&b.basis!=='DERIV'?proof?.accounts.find(a=>a.gl===x.code&&a.group===g.group&&a.delta===x.amount):undefined;
        return <li key={x.key}>
         <p>{x.isAccount?'GL '+x.code+' · ':''}{x.label} · {billions(x.amount)}</p>
         {n.journalRequired&&x.isAccount&&<p className="text-xs text-muted-foreground">{journal?statuses[journal.status]:statuses[proof?.status??'']??'Bukti jurnal belum terverifikasi.'}{journal?.coverage!=null?' · '+pct(journal.coverage)+' · sisa '+billions(journal.remainder):''}</p>}
         {journal?.matched&&journal.items.map((i,k)=><p key={k} className="ml-3 text-xs">{labels[i.kind]??'Item jurnal'} · tipe {i.type} · {billions(i.delta)}</p>)}
        </li>;
       })}
      </ul>
     </section>)}
    </details>)}
   </section>)}
 </details>;
}
