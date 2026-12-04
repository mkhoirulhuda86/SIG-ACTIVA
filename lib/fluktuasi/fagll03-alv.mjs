import {aggregateOiExp,postingPeriod} from './sap-dry-run.mjs';

export function parseFagll03Idr(value){
 const s=String(value??'').trim();
 if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,0+)?-?$/.test(s))throw new Error('Format nominal lokal FAGLL03 tidak valid');
 const n=Number(s.split(',')[0].replace(/[.-]/g,''));
 if(!Number.isSafeInteger(n))throw new Error('Nominal di luar batas presisi');
 return s.endsWith('-')&&n!==0?-n:n;
}

export function decodeFagll03Alv(raw,scope){
 if(!Array.isArray(raw)||raw.length===0)throw new Error('Hasil tidak berisi transaksi');
 const rows=[];
 let control, tail=false, total=0;
 for(const r of raw){
  const field=k=>String(r?.[k]??'').trim();
  const bukrs=field('BUKRS'), hkont=field('HKONT'), belnr=field('BELNR'), budat=field('BUDAT'), curr=field('HWAER'), amt=field('DMSHB');
  if(!bukrs&&!hkont&&!belnr&&!budat){
   tail=true;
   if(!curr&&!amt)continue;
   if(curr!=='IDR'||control!==undefined)throw new Error('Baris total ALV tidak valid');
   control=parseFagll03Idr(amt);
   continue;
  }
  if(tail)throw new Error('Ada transaksi setelah baris total ALV');
  const date=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(budat);
  if(!date)throw new Error('Format tanggal posting FAGLL03 tidak valid');
  const iso=date[3]+'-'+date[2]+'-'+date[1];
  postingPeriod(iso);
  const amount=parseFagll03Idr(amt);
  total+=amount;
  if(!Number.isSafeInteger(total))throw new Error('Total di luar batas presisi');
  rows.push({accountCode:hkont.replace(/^0+(?=\d{8}$)/,''),companyCode:bukrs,documentNumber:belnr,postingDate:iso,currency:curr,amount});
 }
 if(control===undefined||total!==control)throw new Error('Total transaksi tidak sama dengan total kontrol ALV');
 return {rows,total,groups:aggregateOiExp(rows,scope)};
}
