import {RAW_SHEETS,RAW_HEADERS,rawHeaderMap,rawRow,partyMaster,accountMaster,value} from './import-model.mjs';
import {openXlsx} from './xlsx-stream.mjs';
export async function* streamRaw(workbook){
 for(const name of RAW_SHEETS){if(!workbook.names.includes(name))continue;let map=null;
  for await(const {n,cells} of workbook.rows(name,28)){
   if(n<2)continue;if(n===2){map=rawHeaderMap(Array.from(cells));continue;}if(!map)throw Error(name+': header tidak ditemukan');
   try{const row=rawRow(cells,map,name,n);if(row)yield row;}catch(e){throw Error(name+' baris '+n+': '+e.message);}
  }if(!map)throw Error(name+': header tidak ditemukan');
 }
}
const unit=s=>{const [a,b='']=s.replace(/^-/,'').split('.');return (s.startsWith('-')?-1n:1n)*(BigInt(a)*10n**12n+BigInt(b.padEnd(12,'0')));};
export function decimalString(n){const s=(n<0n?-n:n).toString().padStart(13,'0'),f=s.slice(-12).replace(/0+$/,'');return (n<0n?'-':'')+s.slice(0,-12)+(f?'.'+f:'');}
export async function scanRaw(wb,onProgress=()=>{}){const counts=Object.fromEntries(RAW_SHEETS.filter(s=>wb.names.includes(s)).map(s=>[s,0])),totals=new Map();let total=0;
 for await(const row of streamRaw(wb)){counts[row.sourceSheet]++;total++;if(total>1_000_000)throw Error('Maksimal 1 juta baris');const key=JSON.stringify([row.sourceSheet,row.localCurrency]),v=unit(row.amountLocal),a=totals.get(key)??{count:0,signed:0n,gross:0n};a.count++;a.signed+=v;a.gross+=v<0n?-v:v;totals.set(key,a);if(total%10000===0)onProgress(total);}
 if(!total)throw Error('Tidak ada transaksi raw SAP');return {counts,total,missing:RAW_SHEETS.filter(s=>!(s in counts)),totals:[...totals].map(([key,a])=>({sheet:JSON.parse(key)[0],currency:JSON.parse(key)[1],count:a.count,signed:decimalString(a.signed),gross:decimalString(a.gross)}))};
}
export async function readMaster(wb,kind){const name=kind==='party'?'Kode Customer':kind==='account'?'Grouping Akun':null;if(!name||!wb.names.includes(name))throw Error('Sheet master tidak ditemukan');const expected=kind==='party'?['Kode','Customer/vendor Name','Category']:['Remark','GL Account'];const data=[];let invalid=0,header=false;
 for await(const {n,cells} of wb.rows(name,expected.length)){const row=expected.map((_,i)=>value(cells[i]));if(n===1){if(expected.some((h,i)=>String(row[i]??'').trim()!==h))throw Error('Header master tidak sesuai');header=true;continue;}if(!header)throw Error('Header master tidak ditemukan');if(row.every(v=>v==null||String(v).trim()===''))continue;if(kind==='party'&&row.some(v=>v==null||String(v).trim()==='')){invalid++;continue;}data.push(row);}
 if(!header)throw Error('Header master tidak ditemukan');const result=kind==='party'?partyMaster(data):accountMaster(data);return {...result,invalid};
}
export {openXlsx};
