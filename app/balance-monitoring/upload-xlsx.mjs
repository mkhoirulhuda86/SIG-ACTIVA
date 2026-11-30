const makeWorker=()=>new Worker('/balance-workers/app/balance-monitoring/import.worker.mjs',{type:'module'});
async function retry(fn){let last;for(let i=0;i<3;i++){try{return await fn();}catch(e){last=e;if(!(e instanceof TypeError)&&![429,502,503,504].includes(e?.status))throw e;if(i<2)await new Promise(r=>setTimeout(r,500*(i+1)));}}throw last;}
export function uploadXlsx({file,baseline,movement,api,onProgress,onManifest=()=>{},signal,workerFactory=makeWorker}){
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(Error('Import dibatalkan'));return;}
  const worker=workerFactory();let id=null,total=0,accepted=0,ended=false;
  const requestId=crypto.randomUUID();
  const cleanup=()=>{worker.terminate();signal?.removeEventListener('abort',abort);};
  const fail=e=>{if(ended)return;ended=true;cleanup();reject(Error((e?.message??String(e))+(id?' · Staging '+id+' belum dipublikasikan.':'')));};
  const abort=()=>fail(Error('Import dibatalkan'));
  signal?.addEventListener('abort',abort,{once:true});
  worker.onerror=()=>fail(Error('Worker gagal membaca workbook'));worker.onmessageerror=()=>fail(Error('Pesan worker tidak valid'));
  worker.onmessage=async ({data})=>{if(ended)return;try{
   if(data.type==='progress'){onProgress(data.message);return;}
   if(data.type==='error')throw Error(data.message);
   if(data.type==='manifest'){
    if(id)throw Error('Manifest ganda');await onManifest(data);if(ended)return;total=data.total;
    const r=await retry(()=>api('/import',{action:'start',requestId,baseline,movement,sourceName:file.name,expected:data.counts,expectedTotals:data.totals}));id=r.id;if(ended)return;
    onProgress('0 / '+total.toLocaleString('id-ID')+' baris');worker.postMessage({type:'ack'});return;
   }
   if(data.type==='batch'){
    if(!id)throw Error('Manifest belum tersedia');const payload={action:'batch',id,batchNo:data.batchNo,rows:data.rows};
    const r=await retry(()=>api('/import',payload));if(ended)return;if(r.accepted!==data.rows.length)throw Error('Jumlah batch tidak sesuai');
    accepted+=r.accepted;onProgress(accepted.toLocaleString('id-ID')+' / '+total.toLocaleString('id-ID')+' baris');worker.postMessage({type:'ack'});return;
   }
   if(data.type==='done'){
    if(!id||accepted!==total)throw Error('Jumlah baris tidak sesuai manifest');const r=await retry(()=>api('/import',{action:'finish',id}));if(ended)return;ended=true;cleanup();resolve({id,...r});return;
   }
   throw Error('Pesan worker tidak dikenal');
  }catch(e){fail(e);}};
  worker.postMessage({type:'start',file,mode:'raw'});
 });
}
export function readMasterXlsx({file,kind,onProgress=()=>{},workerFactory=makeWorker}){
 return new Promise((resolve,reject)=>{const w=workerFactory(),fail=e=>{w.terminate();reject(Error(e?.message??String(e)));};w.onerror=()=>fail('Worker gagal membaca master');w.onmessageerror=()=>fail('Pesan master tidak valid');w.onmessage=({data})=>{if(data.type==='progress')onProgress(data.message);else if(data.type==='error')fail(data.message);else if(data.type==='master'){w.terminate();resolve({valid:data.valid,conflicts:data.conflicts,invalid:data.invalid});}else fail('Pesan worker tidak dikenal');};w.postMessage({type:'start',file,mode:kind});});
}
