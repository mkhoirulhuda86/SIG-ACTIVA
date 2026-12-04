import {postingPeriod,validateScope} from './sap-dry-run.mjs';

// Pilot contract: one reporting month, explicit job scope, no live SAP/DB writes here.
const modes={all:'posting',open:'key-date',cleared:'clearing'};
export function fagll03Job(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Parameter FAGLL03 wajib diisi');
 const {period,accounts,companies,itemMode,from,to,keyDate}=input;
 const scope=validateScope({periods:[period],accounts,companies,currency:'IDR'});
 const [year,month]=period.split('.').map(Number);
 if(year<2000||year>2100)throw new Error('Tahun uji tidak valid');
 if(!Object.hasOwn(modes,itemMode))throw new Error('Pilih All, Open atau Cleared items secara eksplisit');
 const lastDay=new Date(Date.UTC(year,month,0)).getUTCDate();
 const prefix=period.replace('.','-');
 const first=prefix+'-01',last=prefix+'-'+String(lastDay).padStart(2,'0');
 const field=modes[itemMode];
 let dates;
 if(field==='key-date'){
  if(from!==undefined||to!==undefined||postingPeriod(keyDate)!==period)throw new Error('Open items memerlukan key date dalam periode terpilih');
  dates=Object.freeze({field,keyDate});
 }else{
  if(keyDate!==undefined)throw new Error('Key date tidak berlaku untuk pilihan ini');
  const start=field==='posting'?(from??first):from;
  const end=field==='posting'?(to??last):to;
  if(postingPeriod(start)!==period||postingPeriod(end)!==period||start>end)throw new Error('Tanggal harus urut dan dalam periode job');
  dates=Object.freeze({field,from:start,to:end});
 }
 return Object.freeze({kind:'OI_EXP_EXTRACT',transaction:'FAGLL03',period,itemMode,dates,currency:scope.currency,accounts:Object.freeze([...scope.accounts].sort()),companies:Object.freeze([...scope.companies].sort())});
}
