import { decimal, ZERO } from '../../../cost-fluctuation/analysis/math';

/** Only actual spreadsheet columns. Document currency is not local currency. */
export type MadExportLine={
  companyCode:string;gl:string;postingDate:string;postingPeriod:number;documentType:string;
  documentCurrency:string;localAmount:string;
  /** These values stay on the worker. Summaries never return either free-text column. */
  itemText?:string|null;headerText?:string|null;
  clearingDocument?:string|null;clearingFiscalYear?:number|null;
};
export type MadExportScope={
  companyCode:'7000'|'2000';gl:string;fiscalYear:number;fiscalPeriod:number;from:string;to:string;currency:'IDR';
};
export type MadExportReceipt={
  scope:MadExportScope;rowCount:number;verifiedFromSapResult:boolean;
  /** Independent approved fiscal-year/company currency control, not inferred from a posting date. */
  fiscalYearVerified:boolean;localCurrencyVerified:boolean;
};
const validDate=(stamp:string)=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(stamp))return false;
  const d=new Date(stamp+'T00:00:00Z');
  return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===stamp;
};
const money=/^-?(?:0|[1-9]\d{0,17})\.\d{2}$/;
const typeCode=/^[A-Z0-9]{2}$/;
function scopeKey(s:MadExportScope){return JSON.stringify([s.companyCode,s.gl,s.fiscalYear,s.fiscalPeriod,s.from,s.to,s.currency]);}

const textPatterns=[
  ['REVERSAL_MENTION',/\b(?:REVERSAL|REVERSE|REVERSED|STORNO|PEMBALIKAN)\b/],
  ['ACCRUAL_MENTION',/\b(?:ACCRUAL|AKRUAL|ACCRUED)\b/],
  ['FREIGHT_MENTION',/\b(?:FREIGHT|ANGKUT|ANGKUTAN|TRANSPORT|TRANSPORTASI)\b/],
  ['CORRECTION_MENTION',/\b(?:KOREKSI|CORRECTION|ADJUSTMENT|REKLASIFIKASI|REKLAS)\b/],
  ['INVOICE_MENTION',/\b(?:INVOICE|FAKTUR|TAGIHAN)\b/],
  ['FUEL_MENTION',/\b(?:FUEL|SOLAR|BATUBARA|BATU BARA|BAHAN BAKAR)\b/],
] as const;
type TextCue=(typeof textPatterns)[number][0];
function textCues(text:string|null|undefined):TextCue[]{
  if(typeof text!=='string')return [];
  const normalized=text.slice(0,500).normalize('NFKC').toUpperCase()
    .replace(/\b(?:NON|BUKAN|TANPA|TIDAK|NOT|NO)[\s-]+(?:REVERSAL|REVERSE|REVERSED|STORNO|PEMBALIKAN)\b/g,'');
  return textPatterns.filter(([,pattern])=>pattern.test(normalized)).map(([cue])=>cue);
}
const isPresent=(text:string|null|undefined)=>typeof text==='string'&&text.trim().length>0;
function clearingRef(row:MadExportLine){
  const reference=typeof row.clearingDocument==='string'?row.clearingDocument.trim():'';
  if(!/^\d{10}$/.test(reference)||/^0+$/.test(reference))return null;
  const year=row.clearingFiscalYear;
  // Clearing can be in another fiscal year. Only retain an explicit independent year if supplied.
  const fiscalYear=typeof year==='number'&&Number.isInteger(year)&&year>=2000&&year<=2100?year:null;
  return {reference,fiscalYear};
}

/** MAD aggregate only: no document-level dedup, reversal classification, or evidence job completion. */
export function normalizeMadSummary(scope:MadExportScope,receipt:MadExportReceipt,rows:MadExportLine[]){
  if((scope.companyCode!=='7000'&&scope.companyCode!=='2000')||!/^\d{6,10}$/.test(scope.gl)||
    !Number.isInteger(scope.fiscalYear)||scope.fiscalYear<2000||scope.fiscalYear>2100||
    !Number.isInteger(scope.fiscalPeriod)||scope.fiscalPeriod<1||scope.fiscalPeriod>12||
    !validDate(scope.from)||!validDate(scope.to)||scope.from>scope.to||scope.currency!=='IDR'||
    scopeKey(scope)!==scopeKey(receipt.scope)||receipt.verifiedFromSapResult!==true||
    !Array.isArray(rows)||receipt.rowCount!==rows.length||rows.length>100000)
    throw new Error('MAD_SCOPE_OR_RECEIPT_MISMATCH');
  let total=ZERO;
  type Summary={rows:number;total:ReturnType<typeof decimal>};
  const groups=new Map<string,Summary>();
  const explanations=new Map<string,Summary & {cues:TextCue[];itemRows:number;headerRows:number;bothRows:number}>();
  const clearing=new Map<string,Summary & {reference:string;fiscalYear:number|null}>();
  for(const row of rows){
    if(row.companyCode!==scope.companyCode||row.gl!==scope.gl||row.postingPeriod!==scope.fiscalPeriod||
      !validDate(row.postingDate)||row.postingDate<scope.from||row.postingDate>scope.to||
      !typeCode.test(row.documentType)||!/^[A-Z]{3,5}$/.test(row.documentCurrency)||!money.test(row.localAmount))
      throw new Error('MAD_SCOPE_OR_LAYOUT_MISMATCH');
    const value=decimal(row.localAmount);
    total=total.add(value);
    const g=groups.get(row.documentType)??{rows:0,total:ZERO};
    groups.set(row.documentType,{rows:g.rows+1,total:g.total.add(value)});
    // Both fields strengthen the same explanation. Aggregate each imported SAP row only once.
    const item=new Set(textCues(row.itemText)), header=new Set(textCues(row.headerText));
    const cues=textPatterns.map(([cue])=>cue).filter(cue=>item.has(cue)||header.has(cue));
    const key=cues.join(':');
    const note=explanations.get(key)??{cues,rows:0,total:ZERO,itemRows:0,headerRows:0,bothRows:0};
    explanations.set(key,{...note,rows:note.rows+1,total:note.total.add(value),itemRows:note.itemRows+Number(isPresent(row.itemText)),
      headerRows:note.headerRows+Number(isPresent(row.headerText)),bothRows:note.bothRows+Number(isPresent(row.itemText)&&isPresent(row.headerText))});
    const ref=clearingRef(row);
    if(ref){
      const refKey=`${ref.fiscalYear??'UNKNOWN'}:${ref.reference}`;
      const chunk=clearing.get(refKey)??{...ref,rows:0,total:ZERO};
      clearing.set(refKey,{...chunk,rows:chunk.rows+1,total:chunk.total.add(value)});
    }
  }
  const verified=receipt.fiscalYearVerified===true&&receipt.localCurrencyVerified===true;
  return {format:'FBL3N_MAD_SUMMARY_V2' as const,scope,rowCount:rows.length,
    status:verified?'VERIFIED_SCOPE' as const:'OBSERVED_ONLY' as const,
    localCurrency:receipt.localCurrencyVerified===true?scope.currency:null,
    localAmount:total.toFixed(2),
    documentTypes:[...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([code,item])=>({code,rows:item.rows,localAmount:item.total.toFixed(2)})),
    textExplanations:[...explanations.values()].sort((a,b)=>b.total.abs().cmp(a.total.abs())||a.cues.join(':').localeCompare(b.cues.join(':')))
      .map(({total,...note})=>({...note,localAmount:total.toFixed(2)})),
    clearingReferences:[...clearing.values()].sort((a,b)=>b.total.abs().cmp(a.total.abs())||a.reference.localeCompare(b.reference)).slice(0,5)
      .map(({total,...ref})=>({...ref,localAmount:total.toFixed(2),kind:'CLEARING_REFERENCE' as const})),
    documentLineIdentity:false as const,reversalLinkage:false as const};
}
