import {openXlsx,streamRaw} from '../../lib/balance-monitoring/stream-import.mjs';
import {scanHybridRows,hybridParts} from '../../lib/balance-monitoring/hybrid-browser.mjs';
let started=false,ack=null;
const wait=message=>new Promise(resolve=>{ack=resolve;self.postMessage(message);});
self.onmessage=async({data})=>{if(data?.type==='ack'&&ack){const fn=ack;ack=null;fn();return;}if(started||data?.type!=='start')return;started=true;try{
 if(!(data.file instanceof File)||!data.file.name.toLowerCase().endsWith('.xlsx'))throw Error('Pilih XLSX');self.postMessage({type:'progress',message:'Membaca workbook...'});
 const wb=await openXlsx(data.file),manifest=await scanHybridRows(streamRaw(wb),data.companies,wb.names,n=>self.postMessage({type:'progress',message:'Validasi '+n.toLocaleString('id-ID')+' baris'}));
 await wait({type:'manifest',manifest});for await(const part of hybridParts(streamRaw(wb)))await wait({type:'part',...part});self.postMessage({type:'done'});
}catch(e){self.postMessage({type:'error',message:e instanceof Error?e.message:'Gagal membaca workbook'});}};
