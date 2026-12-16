import type { ParsedSourceRow } from './types';
import { toMinor, fromMinor } from '../reconciliation/money';
import { reconcileCcGroup } from '../reconciliation/reconcile-cc-group';

type Amounts = Map<string, bigint>;
type Source = 'CC_PROD' | 'CC_WHRPG';
export type Mature7000Evidence = {
  source: Source;
  controlMode: 'RINCIAN_CC_PROD_GL6' | 'WHRPG_GHOPO_PRIMARY';
  primaryAmount: string;
  expectedAmount: string;
  rawDebitAmount: string;
  rawDebitDifference: string;
  omittedInternalRows: number;
  matchedGlCount: number;
};

const gl6 = (v: string | null | undefined): v is string => /^6\d{7}$/.test(v ?? '');
const internal = (v: string | null | undefined) => /^97\d{6}$/.test(v ?? '');
const zero = BigInt(0);

function add(map: Amounts, gl: string, amount: string | null) {
  map.set(gl, (map.get(gl) ?? zero) + toMinor(amount));
}

function sameAmounts(a: Amounts, b: Amounts) {
  return [...new Set([...a.keys(), ...b.keys()])].every(gl => (a.get(gl) ?? zero) === (b.get(gl) ?? zero));
}

export function rincian7000Primary(rows: ParsedSourceRow[], group: 'prod' | 'by umum'): Amounts | null {
  const details = rows.filter(row => row.logicalSourceCode === 'AUDIT_RINCIAN');
  const norm = (v: string | null) => (v ?? '').trim().toLowerCase();
  const headers = details.flatMap(row => {
    const keys = Object.keys(row.rawDataJson);
    const gl = keys.filter(k => norm(row.rawDataJson[k]) === 'g/l acc');
    const amount = keys.filter(k => norm(row.rawDataJson[k]) === group);
    return gl.length === 1 && amount.length === 1 ? [{row, gl: gl[0], amount: amount[0]}] : [];
  });
  if (headers.length !== 1) return null;
  const {row:header,gl,amount} = headers[0];
  const out: Amounts = new Map();
  try {
    for (const row of details) {
      if (row.sourceRowNumber <= header.sourceRowNumber || row.originalSheetName !== header.originalSheetName) continue;
      const code = row.rawDataJson[gl]?.trim();
      if (!gl6(code)) continue;
      const value = row.rawDataJson[amount];
      // A blank support value cannot substantiate a nonzero source posting.
      if (value == null || value === '') continue;
      add(out, code, value);
    }
    return out.size ? out : null;
  } catch { return null; }
}

// Only a contiguous, unique GL detail tail immediately following the Debit/
// Over-Under footer may be recovered. Credit sections are never candidates.
// The true Debit is retained; a candidate has to close it exactly AND match
// the independent by-GL Rincian CC_ADUM allocation.
export function recoverMature7000AdumTail(base: ParsedSourceRow[], tail: ParsedSourceRow[], reference: Amounts | null) {
  if (!tail.length || !reference || reconcileCcGroup(base).status !== 'NOT_RECONCILED') return [];
  const seen = new Set(base.flatMap(row => row.coaCodeRaw ? [row.coaCodeRaw] : []));
  try {
    for (const row of tail) {
      const gl = row.coaCodeRaw;
      if (!gl6(gl) || seen.has(gl) || row.amount === null || !reference.has(gl) ||
          reference.get(gl) !== toMinor(row.amount)) return [];
      seen.add(gl);
    }
    return reconcileCcGroup([...base, ...tail]).status === 'RECONCILED' ? tail : [];
  } catch { return []; }
}

// The alternate comparison is for explicitly requested final TB workbooks
// only, never for SAP_RAW. It does not reinterpret or alter the raw Debit.
export function evaluateMature7000Control(
  rows: ParsedSourceRow[], source: Source, verifiedWhrpgAmount: string | null
): Mature7000Evidence | null {
  const cc = rows.filter(row => row.logicalSourceCode === source);
  const raw = reconcileCcGroup(cc);
  if (raw.status !== 'NOT_RECONCILED' || raw.reportedAmount === null || raw.difference === null) return null;
  const details = cc.filter(row => row.coaCodeRaw !== null);
  const missing = details.filter(row => row.amount === null);
  if (!missing.length || missing.some(row => !internal(row.coaCodeRaw))) return null;
  if (details.some(row => internal(row.coaCodeRaw) && row.amount !== null && toMinor(row.amount) !== zero)) return null;
  if (details.some(row => row.amount !== null && toMinor(row.amount) !== zero &&
      !(gl6(row.coaCodeRaw) || (source === 'CC_PROD' && /^5\d{7}$/.test(row.coaCodeRaw ?? ''))))) return null;
  const primary: Amounts = new Map();
  try {
    for (const row of details) if (gl6(row.coaCodeRaw)) add(primary,row.coaCodeRaw,row.amount);
    if (!primary.size) return null;
    const sum = [...primary.values()].reduce((a,b) => a+b,zero);
    if (sum === zero) return null;
    const expected = source === 'CC_PROD' ? rincian7000Primary(rows,'prod') : null;
    if (source === 'CC_PROD' ? (!expected || !sameAmounts(primary,expected))
      : (verifiedWhrpgAmount === null || toMinor(verifiedWhrpgAmount) !== sum)) return null;
    return {
      source, controlMode: source === 'CC_PROD' ? 'RINCIAN_CC_PROD_GL6' : 'WHRPG_GHOPO_PRIMARY',
      primaryAmount: fromMinor(sum), expectedAmount: fromMinor(sum),
      rawDebitAmount: raw.reportedAmount, rawDebitDifference: raw.difference,
      omittedInternalRows: missing.length, matchedGlCount: primary.size
    };
  } catch { return null; }
}
