'use client';

import { useMemo } from 'react';
import { compareAccountGroups } from '../../lib/balance-monitoring/balance-order.mjs';

export type BalanceHeatmapMode = 'both' | 'LO' | 'AB';
export type BalanceHeatmapCell = { companyCode: string; accountGroup: string; loOpen: number; abOpen: number };
type Props = {
  cells: BalanceHeatmapCell[];
  mode: BalanceHeatmapMode;
  onModeChange: (mode: BalanceHeatmapMode) => void;
  onSelect: (filter: { companyCode: string; accountGroup: string; status: 'LO' | 'AB' | null; movement: 'Open' }) => void;
};
const idr = new Intl.NumberFormat('id-ID', {maximumFractionDigits: 0});
function compact(value: number) {
  if (value === 0) return '0';
  const divisor = value >= 1e12 ? 1e12 : value >= 1e9 ? 1e9 : value >= 1e6 ? 1e6 : 1;
  const unit = divisor === 1e12 ? ' T' : divisor === 1e9 ? ' M' : divisor === 1e6 ? ' jt' : '';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(value / divisor) + unit;
}
export default function BalancePendingHeatmap({ cells, mode, onModeChange, onSelect }: Props) {
  const { companies, groups, matrix } = useMemo(() => ({
    companies: [...new Set(cells.map(c => c.companyCode))].sort(),
    groups: [...new Set(cells.map(c => c.accountGroup))].sort(compareAccountGroups),
    matrix: new Map(cells.map(c => [JSON.stringify([c.companyCode,c.accountGroup]), c]))
  }), [cells]);
  const exposure = (c: BalanceHeatmapCell) => mode === 'LO' ? c.loOpen : mode === 'AB' ? c.abOpen : c.loOpen+c.abOpen;
  const maximum = cells.reduce((max,c) => Math.max(max, exposure(c)), 1);
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Heatmap saldo pending">
      <h2 className="text-sm font-semibold text-slate-900">Heatmap company × akun</h2>
      <p className="mt-1 text-xs text-slate-500">Saldo Open saja • Rp miliar (M), triliun (T) • klik sel untuk cross-filter</p>
      <div className="my-4 flex flex-wrap items-center gap-2">
        {(['both','LO','AB'] as const).map(item => <button key={item} type="button" aria-pressed={mode===item} onClick={()=>onModeChange(item)} className={'rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-red-600 '+(mode===item?'border-red-300 bg-red-50 text-red-800':'border-slate-200 text-slate-700 hover:bg-slate-50')}>{item==='both'?'LO + AB':item}</button>)}
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">Rendah <span className="h-2 w-24 rounded bg-gradient-to-r from-red-50 to-red-700" aria-hidden="true" /> Tinggi</div>
      </div>
      {cells.length===0?<p className="py-8 text-center text-sm text-slate-500">Tidak ada data untuk filter aktif.</p>:<div className="overflow-x-auto">
        <table data-sig-no-column-filter className="w-full border-separate border-spacing-1 text-xs">
          <thead><tr><th scope="col" className="p-2 text-left text-slate-500">Kelompok akun</th>{companies.map(cc=><th scope="col" key={cc} className="p-2 text-slate-500">{cc}</th>)}</tr></thead>
          <tbody>{groups.map(group=><tr key={group}><th scope="row" className="min-w-36 p-2 text-left font-medium text-slate-700">{group}</th>{companies.map(cc=>{
            const cell=matrix.get(JSON.stringify([cc,group])) ?? {companyCode:cc,accountGroup:group,loOpen:0,abOpen:0};
            const value=exposure(cell), alpha=value>0?.09+.91*value/maximum:0;
            return <td key={cc}><button type="button" disabled={value<=0} title={group+' · '+cc+' · LO Rp '+idr.format(cell.loOpen)+' · AB Rp '+idr.format(cell.abOpen)} onClick={()=>onSelect({companyCode:cc,accountGroup:group,status:mode==='both'?null:mode,movement:'Open'})} style={{backgroundColor:value>0?'rgba(185,28,28,'+alpha+')':'#f8fafc',color:alpha>.75?'#fff':'#111827'}} className="w-full min-w-28 rounded-md p-2 text-left tabular-nums transition-transform enabled:hover:-translate-y-0.5 enabled:hover:shadow-sm focus-visible:outline-2 focus-visible:outline-red-600 disabled:cursor-default motion-reduce:transition-none motion-reduce:transform-none">
              {mode!=='AB'&&<span className="flex justify-between gap-2"><span>LO</span><strong>{compact(cell.loOpen)}</strong></span>}
              {mode!=='LO'&&<span className="flex justify-between gap-2"><span>AB</span><strong>{compact(cell.abOpen)}</strong></span>}
              {mode==='both'&&<span className="mt-1 flex justify-between gap-2 border-t border-current pt-1"><span>Total</span><strong>{compact(value)}</strong></span>}
            </button></td>;
          })}</tr>)}</tbody>
        </table>
      </div>}
    </section>
  );
}
