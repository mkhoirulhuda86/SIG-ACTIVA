// The SAP report for this existing accrual uses a named CO partner object,
// not a purchasing document. This is intentionally a narrowly scoped matcher.
const MONTHS = [
  ['JANUARI', 'JAN'], ['FEBRUARI', 'FEB'], ['MARET', 'MAR'], ['APRIL', 'APR'],
  ['MEI'], ['JUNI', 'JUN'], ['JULI', 'JUL'], ['AGUSTUS', 'AGU'], ['SEPTEMBER', 'SEP'],
  ['OKTOBER', 'OKT'], ['NOVEMBER', 'NOV'], ['DESEMBER', 'DES'],
];
const MONTH_LABELS = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
export type HandakPeriod = { year: number; month: number; label: string };

export function handakPartnerPeriod(value: string): HandakPeriod | null {
  const normalized = value.trim().toUpperCase().replace(/\s+/g, ' ');
  const match = /^BON HANDAK BULAN ([A-Z]+) (\d{4})$/.exec(normalized);
  if (!match) return null;
  const index = MONTHS.findIndex(names => names.includes(match[1]));
  const year = Number(match[2]);
  if (index < 0 || year < 2000 || year > 2100) return null;
  return { year, month: index + 1, label: `${MONTH_LABELS[index]} ${year}` };
}

export function handakPeriodLabel(value: string): HandakPeriod | null {
  const m = /^(\S+) (\d{4})$/.exec(value);
  if (!m) return null;
  const index = MONTH_LABELS.indexOf(m[1]);
  return index < 0 ? null : {year: Number(m[2]), month: index + 1, label: value};
}

// A real purchasing document takes priority. The exact named HANDAK object
// identifies the special transaction even if SAP supplies a technical partner order.
export function isHandakPartnerRow(row: { poNumber: string; partnerOrder: string; companyCode: string; costCenter: string; partnerObject: string }) {
  return !row.poNumber && row.companyCode === '7000' &&
    row.costCenter === '7203133901' && handakPartnerPeriod(row.partnerObject) !== null;
}

// A HANDAK source with an explicit period but no Posting Date uses the
// approved period closing date, never the import/download date.
export function handakPeriodEnd(period: HandakPeriod): string {
  return new Date(Date.UTC(period.year, period.month, 0)).toISOString().slice(0, 10);
}

function calendarDate(year: number, month: number, day: number): Date | null {
  if (year < 2000 || year > 2100) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day ? d : null;
}
export function parseHandakDate(value: string, period?: HandakPeriod | null): Date | null {
  const text = value.trim();
  const candidates: (Date | null)[] = [];
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/.exec(text);
  const localized = /^(\d{1,2})([.\/\-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(text);
  if (iso) candidates.push(calendarDate(+iso[1], +iso[2], +iso[3]));
  else if (localized) {
    const year = Number(localized[4]) + (localized[4].length === 2 ? 2000 : 0);
    candidates.push(calendarDate(year, +localized[3], +localized[1]));
    // Slash dates may be SAP day-first or Excel month-first. Accept only
    // a unique calendar date consistent with the explicit source period.
    if (localized[2] === '/') candidates.push(calendarDate(year, +localized[1], +localized[3]));
  }
  const unique = [...new Map(candidates.filter((d): d is Date => d !== null)
    .filter(d => !period || (d.getUTCFullYear() === period.year && d.getUTCMonth() + 1 === period.month))
    .map(d => [d.toISOString(), d])).values()];
  return unique.length === 1 ? unique[0] : null;
}

// IDR may be exported with Indonesian or international grouping separators.
// Reject malformed strings rather than partially parsing a formatted amount.
export function parseHandakAmount(value: string): number | null {
  let text = value.trim().replace(/\s+/g, '');
  let sign = 1;
  if (text.startsWith('(') && text.endsWith(')')) { sign = -1; text = text.slice(1, -1); }
  else if (text.startsWith('-')) { sign = -1; text = text.slice(1); }
  else if (text.startsWith('+')) text = text.slice(1);
  else if (text.endsWith('-')) { sign = -1; text = text.slice(0, -1); }
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) text = text.replace(/,/g, '');
  else if (/^\d+(,\d{1,2})?$/.test(text)) text = text.replace(',', '.');
  else if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const result = sign * Number(text);
  return Number.isFinite(result) && result !== 0 ? result : null;
}
