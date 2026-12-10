import { createHash } from 'node:crypto';
import { demoSnapshots } from './demo';
import { ghopoWorkbook } from './snapshot';

export const maxGhopoBytes=3_500_000;
export const ghopoHash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

export function ghopoFilename(name:string) {
  const normalized=(name.split(/[\\/]/).at(-1)??'').replace(/[\u0000-\u001f\u007f]/g,'').trim().toWellFormed();
  return normalized.length<=180&&/\.xlsx$/i.test(normalized)?normalized:'GHOPO.xlsx';
}
export type OriginalGhopo={name:string;bytes:Uint8Array;hash:string};
export function originalGhopoResponse(file:OriginalGhopo) {
  if(!file.bytes.length||file.bytes.length>maxGhopoBytes||ghopoHash(file.bytes)!==file.hash) throw new Error('Invalid original GHOPO artifact');
  const name=ghopoFilename(file.name);
  const encoded=encodeURIComponent(name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return new Response(Uint8Array.from(file.bytes),{headers:{
    'cache-control':'private, no-store',
    'x-content-type-options':'nosniff',
    'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition':"attachment; filename=\"GHOPO.xlsx\"; filename*=UTF-8''"+encoded,
  }});
}

const demoFiles=new Map<string,Promise<OriginalGhopo>>();
export function previewGhopoFile(period:string) {
  const sample=demoSnapshots(period,period);
  if(!sample.length) return null;
  if(!demoFiles.has(period)) {
    // Preview fixture only. The production path never creates or rewrites a workbook.
    const promise=ghopoWorkbook(sample).then(value=>{
      const bytes=Uint8Array.from(new Uint8Array(value));
      return {name:'GHOPO_SIMULASI_'+period+'.xlsx',bytes,hash:ghopoHash(bytes)};
    }).catch(error=>{demoFiles.delete(period);throw error;});
    demoFiles.set(period,promise);
  }
  return demoFiles.get(period)!;
}