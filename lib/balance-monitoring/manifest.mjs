import {RAW_SHEETS} from './import-model.mjs';
import {exactDecimal} from './decimal-import.mjs';
const dec=v=>{if(typeof v!=='string')throw Error('Expected decimal string');return exactDecimal(v,{maxInteger:36,maxScale:12});};
function units(v){const s=dec(v),[a,b='']=s.replace(/^-/,'').split('.');return (s.startsWith('-')?-1n:1n)*(BigInt(a)*10n**12n+BigInt(b.padEnd(12,'0')));}
export function validateManifest(expected,expectedTotals){
 if(!expected||typeof expected!=='object'||Array.isArray(expected)||!Array.isArray(expectedTotals)||expectedTotals.length>1000)throw Error('Manifest tidak valid');
 const entries=Object.entries(expected),counts={};let total=0;
 if(!entries.length)throw Error('Manifest kosong');
 for(const [sheet,n] of entries){if(!RAW_SHEETS.includes(sheet)||!Number.isSafeInteger(n)||n<0||n>1048574)throw Error('Jumlah sheet tidak valid');counts[sheet]=n;total+=n;}
 if(total<1||total>1000000)throw Error('Jumlah transaksi tidak valid');
 const sum={},seen=new Set(),totals=[];
 for(const r of expectedTotals){if(!r||typeof r!=='object'||!Object.hasOwn(counts,r.sheet)||typeof r.currency!=='string'||!/^[A-Z0-9]{1,10}$/.test(r.currency)||!Number.isSafeInteger(r.count)||r.count<1||r.count>counts[r.sheet])throw Error('Total manifest tidak valid');
  const key=JSON.stringify([r.sheet,r.currency]);if(seen.has(key))throw Error('Duplikasi total manifest');seen.add(key);
  const signed=dec(r.signed),gross=dec(r.gross),s=units(signed),g=units(gross);if(g<0n||g<(s<0n?-s:s))throw Error('Gross total tidak valid');sum[r.sheet]=(sum[r.sheet]??0)+r.count;totals.push({sheet:r.sheet,currency:r.currency,count:r.count,signed,gross});
 }
 for(const [s,n] of entries)if((sum[s]??0)!==n)throw Error('Jumlah total manifest tidak sesuai');
 totals.sort((a,b)=>a.sheet<b.sheet?-1:a.sheet>b.sheet?1:a.currency<b.currency?-1:a.currency>b.currency?1:0);
 return {counts:Object.fromEntries(entries.sort(([a],[b])=>a<b?-1:a>b?1:0)),totals,total};
}
export function reconcile(expected,totals,actual){try{return JSON.stringify(validateManifest(expected,totals).totals)===JSON.stringify(validateManifest(expected,actual).totals);}catch{return false;}}
