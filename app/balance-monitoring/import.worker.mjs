import {openXlsx,scanRaw,streamRaw,readMaster} from '../../lib/balance-monitoring/stream-import.mjs';
let started=false,ack=null;
const sendAndWait=message=>new Promise(resolve=>{ack=resolve;self.postMessage(message);});
self.onmessage=async ({data})=>{
 if(data?.type==='ack'&&ack){const done=ack;ack=null;done();return;}
 if(started||data?.type!=='start')return;started=true;
 try{
  const {file,mode='raw'}=data;if(!(file instanceof File)||!file.name.toLowerCase().endsWith('.xlsx'))throw Error('Pilih file XLSX');
  self.postMessage({type:'progress',message:'Membaca workbook...'});
  const wb=await openXlsx(file);
  if(mode==='party'||mode==='account'){const master=await readMaster(wb,mode);self.postMessage({type:'master',...master});return;}
  if(mode!=='raw')throw Error('Jenis import tidak valid');
  const manifest=await scanRaw(wb,n=>self.postMessage({type:'progress',message:'Validasi '+n.toLocaleString('id-ID')+' baris'}));
  await sendAndWait({type:'manifest',...manifest});
  let batchNo=0,rows=[],size=2;const encoder=new TextEncoder();
  const flush=async()=>{if(rows.length){await sendAndWait({type:'batch',batchNo:batchNo++,rows});rows=[];size=2;}};
  for await(const row of streamRaw(wb)){
   const n=encoder.encode(JSON.stringify(row)).length+1;if(n>1499000)throw Error('Satu baris melebihi batas batch');
   if(rows.length&&(rows.length>=500||size+n>1500000))await flush();rows.push(row);size+=n;
  }
  await flush();self.postMessage({type:'done'});
 }catch(e){self.postMessage({type:'error',message:e instanceof Error?e.message:'Import XLSX gagal'});}
};
