/**
 * Read-only OI/EXP parity model. Input is the signed IDR amount at face value,
 * not a SAP display string. Adapt report-specific number formatting upstream.
 */
const id = s => String(s ?? '').trim();
const periodPattern = /^\d{4}\.(0[1-9]|1[012])$/;
const glPattern = /^\d{5,10}$/;
const companyPattern = /^\d{4}$/;
const add = (a,b) => {
 const n=a+b;
 if(!Number.isSafeInteger(n))throw new Error('Aggregate exceeds exact integer range');
 return n;
};
export function postingPeriod(iso){
 const s=id(iso);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s))throw new Error('Posting Date not ISO');
 const t=new Date(s+'T00:00:00Z');
 if(!Number.isFinite(+t)||t.toISOString().slice(0,10)!==s)throw new Error('Invalid Posting Date');
 return s.slice(0,7).replace('-','.');
}
export function validateScope({periods,accounts,companies,currency}){
 const set=(x,pat)=>{
  if(!Array.isArray(x)||x.length===0||x.some(v=>typeof v!=='string'||!pat.test(v))||new Set(x).size!==x.length)throw new Error('Invalid or duplicate scope');
  return new Set(x);
 };
 if(currency!=='IDR')throw new Error('Only verified IDR scope supported');
 return {periods:set(periods,periodPattern),accounts:set(accounts,glPattern),companies:set(companies,companyPattern),currency};
}
function signedAmount(v){
 if(typeof v==='number'&&Number.isSafeInteger(v))return v;
 if(typeof v==='string'&&/^-?(0|[1-9]\d*)$/.test(v)&&Number.isSafeInteger(Number(v)))return Number(v);
 throw new Error('Invalid or non-canonical IDR amount');
}
const key=(a,p)=>JSON.stringify([a,p]);
export function aggregateOiExp(rows,scope){
 const s=validateScope(scope);
 if(!Array.isArray(rows)||!rows.length)throw new Error('Empty extract must not be interpreted as zero');
 const groups=new Map();
 for(const r of rows){
  const accountCode=id(r?.accountCode),companyCode=id(r?.companyCode);
  const periode=postingPeriod(r?.postingDate);
  if(!s.accounts.has(accountCode)||!s.companies.has(companyCode)||!s.periods.has(periode)||r?.currency!==s.currency)throw new Error('Posting outside selected scope');
  if(!/^\d{1,20}$/.test(id(r?.documentNumber)))throw new Error('Detail document number missing or invalid');
  const amount=signedAmount(r?.amount);
  const k=key(accountCode,periode);
  const group=groups.get(k)??{accountCode,periode,amount:0,rows:0};
  group.amount=add(group.amount,amount);
  group.rows++;
  groups.set(k,group);
 }
 return groups;
}
export function compareOiExp(extracted,reference,scope){
 const s=validateScope(scope);
 const ref=new Map();
 for(const r of reference){
  if(!s.accounts.has(r.accountCode)||!s.periods.has(r.periode))throw new Error('Reference outside selected scope');
  const k=key(r.accountCode,r.periode);
  if(ref.has(k))throw new Error('Ambiguous reference aggregate');
  ref.set(k,signedAmount(r.amount));
 }
 const count={same:0,changed:0,missing:0,new:0,absentBoth:0};
 for(const p of s.periods) for(const a of s.accounts){
  const k=key(a,p), l=extracted.get(k), hasRef=ref.has(k);
  if(l&&hasRef)count[l.amount===ref.get(k)?'same':'changed']++;
  else if(l) count.new++;
  else if(hasRef) count.missing++;
  else count.absentBoth++;
 }
 return count;
}
