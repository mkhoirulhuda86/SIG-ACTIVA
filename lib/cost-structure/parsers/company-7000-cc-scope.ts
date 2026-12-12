type Scope = { fiscalYear:number; fiscalPeriod:number };
type Cover = { year:number; from:number; to:number };

/** ReportWriter cover rows, not the GHoPO or main TB period. Some reports
 * have the label and value in one cell; others have a dedicated value cell. */
export function inspectCompany7000CcPeriod(rows:unknown[][],scope:Scope){
 const fields = {year:new Set<number>(),from:new Set<number>(),to:new Set<number>()};
 const patterns = {year:/^fiscal year\b\s*:?\s*(\d{4})?\s*$/i,
   from:/^from period\b\s*:?\s*(\d{1,2})?\s*$/i,to:/^to period\b\s*:?\s*(\d{1,2})?\s*$/i};
 const keys=Object.keys(fields) as Array<keyof Cover>;
 let labelled=false;
 const formatted=rows.slice(0,220).map(row=>row.map(v=>typeof v==='number'||typeof v==='string'?String(v).trim().replace(/\s+/g,' '):''));
 const header=formatted.findIndex(row=>row.some(v=>/^cost elements?$/i.test(v))&&row.some(v=>/^act(?:ual)?\.?\s+costs$/i.test(v)));
 const head=header>=0?formatted[header]:[];
 const primary=head.findIndex(v=>/^cost elements?$/i.test(v));
 const actual=head.findIndex((v,i)=>i>primary&&/^act(?:ual)?\.?\s+costs$/i.test(v));
 // Copies of other reports can sit to the right. Only read the cover above
 // the leftmost native Cost Element/Actual columns, allowing split value cells.
 const maxColumn=actual>=0?actual+3:Math.max(0,...formatted.map(row=>row.length));
 for(const cols of header>=0?formatted.slice(0,header):formatted){
   const labels=cols.slice(0,maxColumn);
   for(const [idx,cell] of labels.entries())for(const key of keys){
     const match=patterns[key].exec(cell);
     if(!match)continue;
     labelled=true;
     const raw=match[1]??labels.slice(idx+1).find(Boolean);
     if(raw&&(key==='year'?/^\d{4}$/:/^(?:0?[1-9]|1[0-6])$/).test(raw))fields[key].add(Number(raw));
   }
 }
 if(!labelled)return {status:'ABSENT'} as const;
 if(keys.some(k=>fields[k].size!==1))return {status:'AMBIGUOUS'} as const;
 const cover={year:[...fields.year][0],from:[...fields.from][0],to:[...fields.to][0]};
 return {status:cover.year===scope.fiscalYear&&cover.from===scope.fiscalPeriod&&cover.to===scope.fiscalPeriod
   ?'MATCHED':'MISMATCH',cover} as const;
}
