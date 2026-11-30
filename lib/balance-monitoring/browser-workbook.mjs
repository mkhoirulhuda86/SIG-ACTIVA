// Local candidate: pure workbook adapter. Reads only allowed SAP sheets and fields.
import { RAW_SHEETS, RAW_FIELDS, rawHeaderMap, rawRow } from './import-model.mjs';
const rowAt=(sheet,index)=>Array.isArray(sheet)?(sheet[index]??[]):(sheet['!data']?.[index]??[]);
const validSheet=sheet=>Array.isArray(sheet)||Array.isArray(sheet?.['!data']);
export function* readRawRows(workbook) {
  if(workbook.Workbook?.WBProps?.date1904)throw Error('Excel 1904 date system is not supported');
  for(const name of RAW_SHEETS) {
    const sheet=workbook.Sheets[name];
    if(!sheet)continue;
    if(!validSheet(sheet))throw Error('Dense worksheet required: '+name);
    const map=rawHeaderMap(rowAt(sheet,1));
    const data=Array.isArray(sheet)?sheet:sheet['!data'];
    for(let i=2;i<data.length;i++){
      const cells=rowAt(sheet,i);
      if(!cells.length)continue;
      try{const row=rawRow(cells,map,name,i+1);if(row)yield row;}
      catch(e){throw Error(name+' baris '+(i+1)+': '+e.message);}
    }
  }
}
export function rawManifest(workbook){
  const counts=Object.fromEntries(RAW_SHEETS.filter(s=>workbook.Sheets[s]).map(s=>[s,0]));
  let total=0;
  for(const row of readRawRows(workbook)){counts[row.sourceSheet]++;total++;if(total>1000000)throw Error('Maksimal 1 juta baris per import');}
  if(total===0)throw Error('Tidak ada transaksi raw SAP');
  return {counts,total,missing:RAW_SHEETS.filter(s=>!(s in counts))};
}
export function* batches(rows,maxRows=250,maxBytes=1_500_000){
  let batch=[],size=2;const encoder=new TextEncoder();
  for(const row of rows){const n=encoder.encode(JSON.stringify(row)).length+1;if(n>maxBytes-2)throw Error('Satu baris SAP melebihi batas payload');
    if(batch.length&&(batch.length>=maxRows||size+n>maxBytes)){yield batch;batch=[];size=2;}
    batch.push(row);size+=n;
  }
  if(batch.length)yield batch;
}
