import * as XLSX from 'xlsx';
import { fromMinor } from '../reconciliation/money';

const formula = (sheet: XLSX.WorkSheet, addr: string) =>
  (sheet[addr]?.f ?? '').replace(/\$/g,'').replace(/\s+/g,'').toUpperCase();
const cents = (v: unknown, scale=1): bigint | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const n = Math.round(v * scale * 100);
  return Number.isSafeInteger(n) ? BigInt(n) : null;
};

/** Validate the authoritative final summary month separately from legacy CC covers. */
export function matchesFinal7000SummaryPeriod(summary: XLSX.WorkSheet, fiscalYear:number, fiscalPeriod:number) {
  const value=summary.B1?.v;
  if (typeof value !== 'number') return false;
  const date=XLSX.SSF.parse_date_code(value);
  return !!date && date.y===fiscalYear && date.m===fiscalPeriod;
}

/** Check the WHRPG primary helper total referenced by the final GHoPO
 * electricity formula. Compare cached rupiah and thousand-rupiah totals and
 * independently re-sum both local ranges. No spreadsheet formula execution. */
export function readMatureWhrpgPrimary(summary: XLSX.WorkSheet, whrpg: XLSX.WorkSheet): string | null {
  const matches = XLSX.utils.sheet_to_json<unknown[]>(summary,{header:1,range:'A1:B100',defval:null,blankrows:true})
    .flatMap((r,i)=>String(r[0]??'').trim().toUpperCase()==='LISTRIK'?[i+1]:[]);
  if (matches.length!==1) return null;
  const anchor = /\+(?:'WHRPG'|WHRPG)!J([1-9]\d{0,4})$/.exec(formula(summary,'B'+matches[0]));
  if (!anchor) return null;
  const row = Number(anchor[1]);
  const readRange = (col: 'I'|'J', scale:number) => {
    const totals = new RegExp('^SUM\\('+col+'([1-9]\\d{0,4}):'+col+'([1-9]\\d{0,4})\\)$')
      .exec(formula(whrpg,col+row));
    if (!totals) return null;
    const first=Number(totals[1]), last=Number(totals[2]);
    if (first>last || last>=row || last-first>500) return null;
    let sum=BigInt(0), numeric=0;
    for(let i=first;i<=last;i++){
      const value=whrpg[col+i]?.v;
      if (value===undefined || value===null || value==='') continue;
      const amount=cents(value,scale);
      if (amount===null) return null;
      sum+=amount; numeric++;
    }
    const cached=cents(whrpg[col+row]?.v,scale);
    return numeric>0 && cached===sum ? cached : null;
  };
  const rupiah=readRange('I',1), thousands=readRange('J',1000);
  return rupiah!==null && rupiah===thousands ? fromMinor(rupiah) : null;
}
