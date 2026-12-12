import type { ComparisonType, MonthRef } from '../analysis/types';

export const comparisons = ['MOM', 'YOY', 'YTD'] as const;
export type WorkspaceBasis = 'COMBINED' | 'GHOPO' | 'DERIV' | 'SI';
export function resolveWorkspaceBasis(company:string, requested:unknown): WorkspaceBasis {
  return company==='2000'?'SI':company==='7000'&&(requested==='GHOPO'||requested==='DERIV')?requested:'COMBINED';
}
export const basisLabels:Record<WorkspaceBasis,string>={COMBINED:'Gabungan GHoPO + Derivatif',GHOPO:'GHoPO',DERIV:'Derivatif',SI:'SI'};
export type WorkspacePeriod = MonthRef & { id: number; companyCode: string };
export type WorkspaceQuery = { company?: string | string[]; periodId?: string | string[]; comparison?: string | string[]; tab?: string | string[]; view?: string | string[]; group?: string | string[]; followUp?: string | string[]; basis?: string | string[] };

export function readWorkspaceContext(query: WorkspaceQuery, periods: WorkspacePeriod[]) {
  const safeId = typeof query.periodId === 'string' && /^\d{1,10}$/.test(query.periodId) ? Number(query.periodId) : 0;
  const requested = periods.find(period => period.id === safeId && (!query.company || period.companyCode === query.company));
  const selected = requested ?? periods.find(period => period.companyCode === query.company) ?? periods[0];
  const company = selected?.companyCode ?? '';
  const comparison = comparisons.find(value => value === query.comparison) ?? 'MOM';
  return { company, periodId: selected?.id, period: selected, comparison, basis:resolveWorkspaceBasis(company,query.basis) };
}

export function workspaceHref(path: string, context: { company?: string; periodId?: number; comparison?: ComparisonType; basis?:WorkspaceBasis }, extra: Record<string, string> = {}) {
  const query = new URLSearchParams();
  if (context.company) query.set('company', context.company);
  if (context.periodId) query.set('periodId', String(context.periodId));
  if (context.comparison) query.set('comparison', context.comparison);
  if (context.company==='7000' && (context.basis==='GHOPO'||context.basis==='DERIV')) query.set('basis',context.basis);
  Object.entries(extra).forEach(([key, value]) => { if (value) query.set(key, value); });
  return query.size ? `${path}?${query}` : path;
}

export function trailingMonths(last: MonthRef, count = 12): MonthRef[] {
  return Array.from({ length: count }, (_, index) => {
    const month = last.fiscalYear * 12 + last.fiscalPeriod - count + index;
    return { fiscalYear: Math.floor(month / 12), fiscalPeriod: month % 12 + 1 };
  });
}

type Driver = { key: string; label: string; variance: string };
const zero = BigInt(0);
const magnitude = (value: bigint) => value < zero ? -value : value;
export function moneyCents(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error('Nilai biaya tidak valid.');
  return (BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? '').padEnd(2, '0'))) * BigInt(match[1] ? -1 : 1);
}
export function centsMoney(value: bigint): string {
  const n = magnitude(value);
  return `${value < zero ? '-' : ''}${n / BigInt(100)}.${String(n % BigInt(100)).padStart(2,'0')}`;
}

export function buildWaterfall(base: string, current: string, drivers: Driver[], limit = 5) {
  const from = moneyCents(base), to = moneyCents(current);
  const rows = drivers.map(driver => ({ ...driver, cents: moneyCents(driver.variance) }))
    .filter(item => item.cents !== zero)
    .sort((a,b) => magnitude(a.cents) === magnitude(b.cents) ? a.key.localeCompare(b.key) : magnitude(a.cents) > magnitude(b.cents) ? -1 : 1);
  if (rows.reduce((sum, item) => sum + item.cents, from) !== to) return null;
  const selected = rows.slice(0,limit);
  if (rows.length > limit) {
    const other = rows.slice(limit).reduce((sum,item) => sum + item.cents, zero);
    selected.push({ key:'',label:`Lainnya (${rows.length - limit})`,variance:centsMoney(other),cents:other });
  }
  let running = from;
  return [
    { key:'', label:'Pembanding', variance:base, start:'0.00', end:base, total:true },
    ...selected.map(({ cents, ...row }) => {
      const start = running;
      running += cents;
      return { ...row, start:centsMoney(start), end:centsMoney(running), total:false };
    }),
    { key:'', label:'Periode dipilih', variance:current, start:'0.00', end:current, total:true },
  ];
}

// Plot running changes relative to the comparison total, not from Rp0.
export function waterfallChangeScale(base: string, rows: { start: string; end: string }[]) {
  const baseline = moneyCents(base);
  const offsets = rows.map(row => ({ start: moneyCents(row.start) - baseline, end: moneyCents(row.end) - baseline }));
  const bounds = offsets.reduce(({ min, max }, { start, end }) => ({
    min: [min, start, end].reduce((a, b) => a < b ? a : b),
    max: [max, start, end].reduce((a, b) => a > b ? a : b),
  }), { min: zero, max: zero });
  const flat = bounds.max === bounds.min;
  const position = (value: bigint) => flat ? 50 : Number(value - bounds.min) * 100 / Number(bounds.max - bounds.min);
  return {
    baseline: position(zero),
    rows: offsets.map(({ start, end }) => ({
      left: position(start < end ? start : end),
      width: flat ? 0 : Number(magnitude(end - start)) * 100 / Number(bounds.max - bounds.min),
      runningChange: centsMoney(end),
    })),
  };
}

export function parseAccountEvidenceKey(key: string | null) {
  const match=/^basis:(SI|GHOPO):group:([1-9]\d{0,9}):nature:([1-9]\d{0,9}):coa:([1-9]\d{0,9})$/.exec(key??'');
  if(!match) return null;
  const [costGroupId,natureId,coaId]=match.slice(2).map(Number);
  if([costGroupId,natureId,coaId].some(id=>id>2147483647)) return null;
  return {companyCode:match[1]==='SI'?'2000':'7000',costGroupId,natureId,coaId};
}
