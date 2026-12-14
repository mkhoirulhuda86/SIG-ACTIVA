const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'] as const;
export type ReviewPeriod = { year: number; month: number; label: string };
export type MonitoringReview = {
  period: ReviewPeriod;
  items: Array<{ key: string; label: string; count: number | null; href: string | null; description?: string }>;
};
export type ReviewScope = ReviewPeriod & { value: string; company: string | null };
export const accrualReviewKey = 'no-realization';

export function jakartaPeriod(now = new Date()): ReviewScope {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const year = Number(parts.find(x => x.type === 'year')?.value);
  const monthText = parts.find(x => x.type === 'month')?.value ?? '';
  const month = Number(monthText);
  return { year, month, value: String(year) + '-' + monthText, company: null, label: months[month - 1] + ' ' + year };
}

export function parseReviewScope(query: {get(name: string): string | null }, key: string, now = new Date()): ReviewScope | null {
  if (query.get('review') !== key) return null;
  const value = query.get('period') ?? '';
  const company = query.get('company');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(value) || value > jakartaPeriod(now).value || (company !== null && !/^\d{4}$/.test(company))) return null;
  const [year, month] = value.split('-').map(Number);
  return { year, month, value, company, label: months[month - 1] + ' ' + year };
}

type Period = { bulan: string; tahun?: number };
function calendar(value: string): { year: number; month: number } | null {
  const [label, str, extra] = value.trim().split(/\s+/);
  const month = months.indexOf(label as typeof months[number]) + 1;
  if (!month || extra || !/^20\d{2}$/.test(str ?? '')) return null;
  return { year: Number(str), month };
}

function isExactPeriod(row: Period, scope: ReviewPeriod): boolean {
  const period = calendar(row.bulan);
  return period?.year === scope.year && period.month === scope.month && (row.tahun === undefined || row.tahun === period.year);
}
function matchesCompany(row: { companyCode?: string | null }, scope: ReviewScope) {
  return scope.company === null || row.companyCode === scope.company;
}

type Realization = { amount: number; tanggalRealisasi?: string | Date | null };
type AccrualReviewRow = {
  companyCode?: string | null;
  periodes: Array<Period & { amountAccrual: number; realisasis?: Realization[] }>;
};

const jakartaDayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});
function jakartaDay(now: Date): string | null {
  if (!Number.isFinite(now.valueOf())) return null;
  const parts = jakartaDayFormatter.formatToParts(now);
  return ['year', 'month', 'day'].map(key => parts.find(p => p.type === key)?.value ?? '').join('-');
}

function realizationDay(date: Realization['tanggalRealisasi']): string | null {
  const source = date instanceof Date ? (Number.isFinite(date.valueOf()) ? date.toISOString() : '') : date ?? '';
  const match = /^(20\d{2})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(source);
  if (!match || (source.length > 10 && !Number.isFinite(Date.parse(source)))) return null;
  const [, year, month, day] = match;
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const storedDay = year + '-' + month + '-' + day;
  // Preserve the recorded calendar date used by existing accrual reports.
  return utc.toISOString().slice(0, 10) === storedDay ? storedDay : null;
}

export function classifyAccrualMovement(row: AccrualReviewRow, scope: ReviewScope, now = new Date()): 'not-due' | 'has-movement' | 'no-movement' | 'unknown' {
  if (!matchesCompany(row, scope)) return 'not-due';
  const due = row.periodes.filter(p => isExactPeriod(p, scope));
  const scheduled = due.filter(p => Number.isFinite(p.amountAccrual) && p.amountAccrual !== 0);
  const missingSchedule = due.some(p => !Number.isFinite(p.amountAccrual));
  if (!scheduled.length) return missingSchedule ? 'unknown' : 'not-due';

  const asOf = jakartaDay(now);
  if (!asOf || scope.value > asOf.slice(0, 7)) return 'unknown';
  const scheduledRows = new Set(scheduled);
  let incompleteEvidence = missingSchedule;
  for (const period of row.periodes) {
    if (!Array.isArray(period.realisasis)) {
      incompleteEvidence = true;
      continue;
    }
    for (const actual of period.realisasis) {
      if (!Number.isFinite(actual.amount)) {
        incompleteEvidence = true;
        continue;
      }
      if (actual.amount === 0) continue;
      const day = realizationDay(actual.tanggalRealisasi);
      if (day === null) {
        incompleteEvidence = true;
        continue;
      }
      // Any same-month movement on this parent is meaningful. A movement
      // already linked to a selected planned row is also meaningful if early.
      const month = day.slice(0, 7);
      if (day <= asOf && (month === scope.value || (month < scope.value && scheduledRows.has(period)))) return 'has-movement';
    }
  }
  return incompleteEvidence ? 'unknown' : 'no-movement';
}

export function accrualNeedsReview(row: AccrualReviewRow, scope: ReviewScope, now = new Date()) {
  return classifyAccrualMovement(row, scope, now) === 'no-movement';
}

// Mirrors monitor: automatic schedule through the current period; manual amounts already entered.
export function prepaidScheduledThrough(row: { pembagianType: string; periodes: Array<Period & { amountPrepaid: number }> }, scope: ReviewPeriod) {
  return row.periodes.reduce((sum, p) => {
    if (row.pembagianType !== 'otomatis') return sum + p.amountPrepaid;
    const month = calendar(p.bulan);
    return month && (month.year * 12 + month.month <= scope.year * 12 + scope.month) ? sum + p.amountPrepaid : sum;
  }, 0);
}

export function reviewQuery(key: string, scope: ReviewScope) {
  const q = new URLSearchParams({ review: key, period: scope.value });
  if (scope.company) q.set('company', scope.company);
  return q.toString();
}
