import type { EvidencePlan } from './model';
import { gapCents, gapAmount } from './review';
import { selectGapDrivers } from './pareto-gap-policy';

export const journalKinds=['ACCRUAL','INVOICE','VEHICLE_TAX','WATER_BILL','SOCIAL_PROGRAM','FREIGHT','CORRECTION','OTHER'] as const;
type JournalKind=typeof journalKinds[number];
type JournalItem={kind:JournalKind;before:string;after:string;type:string};
export type CompactJournalResult={gl:string;group:string;delta:string;matched:boolean;status:'VERIFIED_ITEMS'|'PARTIAL_ITEMS'|'SCOPE_MISMATCH'|'NO_EXPORT';
 coverage:number|null;remainder:string;items:{kind:JournalKind;type:string;delta:string}[]};
const fixed=/^-?(?:0|[1-9]\d{0,17})\.\d{2}$/;
const isMoney=(s:unknown):s is string=>typeof s==='string'&&fixed.test(s);
function object(x:unknown):Record<string,unknown>{
 if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('JOURNAL_RESULT_SHAPE');
 return x as Record<string,unknown>;
}
function keys(value:Record<string,unknown>, allowed:string[]) {
 if(Object.keys(value).some(k=>!allowed.includes(k)))throw new Error('JOURNAL_EXTRA_FIELDS');
}
function item(raw:unknown):JournalItem{
 const x=object(raw);keys(x,['kind','before','after','type']);
 if(!journalKinds.includes(x.kind as JournalKind)||!isMoney(x.before)||!isMoney(x.after)||typeof x.type!=='string'||!/^[A-Z0-9]{2}$/.test(x.type))throw new Error('JOURNAL_ITEM_INVALID');
 return {kind:x.kind as JournalKind,before:x.before,after:x.after,type:x.type};
}
export function reconcileCompactJournal(plan:EvidencePlan,input:unknown):CompactJournalResult[]{
 const envelope=object(input);keys(envelope,['format','accounts']);
 if(envelope.format!=='SIG_FBL3N_JOURNAL_V1'||!Array.isArray(envelope.accounts)||envelope.accounts.length!==plan.accounts.length)throw new Error('JOURNAL_RESULT_SCOPE');
 const accounts=envelope.accounts.map(object);
 if(new Set(accounts.map(a=>a.gl)).size!==accounts.length)throw new Error('JOURNAL_DUPLICATE_GL');
 return plan.accounts.map(expected=>{
  const row=accounts.find(a=>a.gl===expected.gl);
  if(!row)throw new Error('JOURNAL_RESULT_SCOPE');
  keys(row,['gl','before','after','beforeCount','afterCount','status','items']);
  if(row.status==='NO_EXPORT'){
   if(Object.keys(row).length!==2)throw new Error('JOURNAL_NO_EXPORT_SHAPE');
   return {gl:expected.gl,group:expected.group,delta:expected.delta,matched:false,status:'NO_EXPORT',coverage:null,remainder:expected.delta,items:[]};
  }
  if(row.status!=='EXPORTED'||!isMoney(row.before)||!isMoney(row.after)||!Array.isArray(row.items)||row.items.length>160||
   ![row.beforeCount,row.afterCount].every(c=>Number.isSafeInteger(c)&&Number(c)>=0&&Number(c)<=50000))throw new Error('JOURNAL_RESULT_INVALID');
  const items=row.items.map(item);
  const sum=(side:'before'|'after')=>items.reduce((total,i)=>total+gapCents(i[side]),BigInt(0));
  const before=gapCents(row.before),after=gapCents(row.after),delta=gapCents(expected.delta);
  // The agent may return a "tail" as OTHER, but no amount may disappear.
  if(sum('before')!==before||sum('after')!==after)throw new Error('JOURNAL_TOTAL_MISMATCH');
  const matched=before===gapCents(expected.before)&&after===gapCents(expected.after);
  if(!matched)return {gl:expected.gl,group:expected.group,delta:expected.delta,matched,status:'SCOPE_MISMATCH',coverage:null,remainder:expected.delta,items:[]};
  const ranked=selectGapDrivers(delta,items.flatMap((i,n)=>i.kind==='OTHER'?[]:[{key:String(n),delta:gapCents(i.after)-gapCents(i.before)}]));
  return {gl:expected.gl,group:expected.group,delta:expected.delta,matched,status:ranked.meetsTarget?'VERIFIED_ITEMS':'PARTIAL_ITEMS',coverage:ranked.coverageBasisPoints,
    remainder:gapAmount(ranked.residual),items:ranked.picked.map(p=>({kind:items[Number(p.key)].kind,type:items[Number(p.key)].type,delta:gapAmount(p.delta)})).slice(0,12)};
 });
}
