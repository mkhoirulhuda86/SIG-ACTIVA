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
    const normalize = (value:unknown) => String(value??'').trim().replace(/\s+/g,' ').toUpperCase();
    const periodSpan = (value:unknown) => normalize(value).match(/^FY (\d{4}) 0?1\s*-\s*(\d{1,2})$/);
    const current=periodSpan(rows[0]?.[fs+1]);
    if(!current||Number(current[1])!==scope.fiscalYear||Number(current[2])!==scope.fiscalPeriod)return false;
    if(scope.fiscalPeriod!==1)return true;
    // The separately authorized January 2000 native export exposes the same January
    // window in D and E. It is not a YTD-minus-prior-window workbook.
    const comparison=periodSpan(rows[0]?.[fs+2]);
    return scope.companyCode==='2000'&&scope.fiscalYear===2026&&fs===2&&
      !!comparison&&Number(comparison[1])===scope.fiscalYear&&Number(comparison[2])===1&&
      (rows[1]??[]).slice(3,6).length===3&&rows[1].slice(3,6).every(cell=>normalize(cell)==='1 IDR');
  }catch{return false;}
}
