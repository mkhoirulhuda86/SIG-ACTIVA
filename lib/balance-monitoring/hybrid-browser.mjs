import {amountUnits,decimal,itemKey} from './snapshot-model.mjs';
export const HYBRID_SHEETS=['AR','OR','AP','Advance','OP ThirdPar','OP RelPar','GRIR','Accrual'];
export function normalizeCompanies(value){const list=(Array.isArray(value)?value:String(value??'').split(',')).map(x=>String(x).trim()).filter(Boolean);if(!list.length||list.length>100||list.some(x=>!/^\d{4}$/.test(x))||new Set(list).size!==list.length)throw Error('Masukkan daftar company code 4 digit tanpa duplikasi');return list.sort();}
export async function scanHybridRows(rows,companies,availableSheets,onProgress=()=>{}){
 const cc=normalizeCompanies(companies);if(!HYBRID_SHEETS.every(s=>availableSheets.includes(s)))throw Error('Semua 8 worksheet SAP wajib ada, termasuk worksheet kosong dengan header.');
 const scopes=HYBRID_SHEETS.flatMap(sheet=>cc.map(companyCode=>({sheet,companyCode,count:0}))),key=(...v)=>v.join('\u001f'),byScope=new Map(scopes.map(s=>[key(s.sheet,s.companyCode),s])),controls=new Map();let total=0;
 for await(const r of rows){itemKey(r);const s=byScope.get(key(r.sourceSheet,r.companyCode));if(!s)throw Error('Company/sheet di luar cakupan: '+r.sourceSheet+' '+r.companyCode);s.count++;const k=key(r.sourceSheet,r.companyCode,r.localCurrency);let c=controls.get(k);if(!c)controls.set(k,c={sheet:r.sourceSheet,companyCode:r.companyCode,currency:r.localCurrency,count:0,signed:0n,gross:0n});const a=amountUnits(r.amountLocal);c.count++;c.signed+=a;c.gross+=a<0n?-a:a;total++;if(total>1000000)throw Error('Maksimum satu juta baris');if(total%10000===0)onProgress(total);}
 return {complete:true,scopes,controls:[...controls.values()].map(c=>({...c,signed:decimal(c.signed),gross:decimal(c.gross)})),total};
}
// Bounded transient JSON transport; raw storage is generated on server as immutable CSV/gzip.
export async function* hybridParts(rows,{maxRows=4000,maxBytes=1300000,memoryBytes=5200000}={}){
 const buffers=new Map(),encoder=new TextEncoder();let pending=0,sheet='',partNo=0;
 function take(k){const a=buffers.get(k);buffers.delete(k);pending-=a.bytes;return {partNo:partNo++,rows:a.rows};}
 for await(const r of rows){if(sheet&&sheet!==r.sourceSheet)for(const k of [...buffers.keys()])yield take(k);sheet=r.sourceSheet;const k=r.companyCode,size=encoder.encode(JSON.stringify(r)).length+1;if(size>maxBytes-2)throw Error('Baris melebihi batas transport');let a=buffers.get(k);if(a&&(a.rows.length>=maxRows||a.bytes+size>maxBytes)){yield take(k);a=undefined;}while(pending+size>memoryBytes&&buffers.size){const first=buffers.keys().next().value;yield take(first);if(first===k)a=undefined;}if(!a){a={rows:[],bytes:2};buffers.set(k,a);pending+=2;}a.rows.push(r);a.bytes+=size;pending+=size;}
 for(const k of [...buffers.keys()])yield take(k);
}
