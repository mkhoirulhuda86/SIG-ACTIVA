import * as XLSX from 'xlsx';
import type { TbJobScope } from './tb-protocol';

export function matchesNativeTbFiscalScope(bytes:Uint8Array,scope:TbJobScope):boolean {
  try{
    const wb=XLSX.read(bytes,{type:'array',sheetRows:2,bookVBA:true});
    if(wb.vbaraw)return false;
    const matches=wb.SheetNames.filter(n=>n.trim().toUpperCase()==='TB');
    if(matches.length!==1)return false;
    const rows=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[matches[0]],{header:1,raw:true,defval:null});
    const fs=(rows[1]??[]).findIndex(a=>String(a??'').trim().toUpperCase()==='FS ITEM/ACCOUNT');
    if(fs<0||String(rows[0]?.[fs+3]??'').trim().toUpperCase()!=='VARIANCE')return false;
    const current=String(rows[0]?.[fs+1]??'').match(/^\s*FY\s+(\d{4})\s+0?1\s*-\s*(\d{1,2})\s*$/i);
    return !!current&&Number(current[1])===scope.fiscalYear&&Number(current[2])===scope.fiscalPeriod;
  }catch{return false;}
}
