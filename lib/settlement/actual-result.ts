export type ActualCompany = '2000' | '7000';
export type ActualScope = {company: ActualCompany; year:number; period:number};
export type ActualStatus = 'NO_ORDERS' | 'HELD' | 'TEST_ALL_SKIPPED' | 'ACTUAL_COMPLETED' | 'ACTUAL_EXCEPTION' | 'ACTUAL_UNVERIFIED';

const prePosting = new Set<unknown>(['NO_ORDERS','HELD','TEST_ALL_SKIPPED']);
const postPosting = new Set<unknown>(['ACTUAL_COMPLETED','ACTUAL_EXCEPTION','ACTUAL_UNVERIFIED']);
const isId = (value:unknown): value is string => typeof value==='string' && /^[0-9]{1,12}$/.test(value) && /[1-9]/.test(value);
const isCount = (value:unknown): value is number => typeof value==='number' && Number.isSafeInteger(value) && value>=0;
export type SettlementErrorAccounts = {order:string;phase:'TEST_RUN'|'POSTING';glAccounts:string[]};
export type SettlementOrderSummary = {
  candidateCount:number; successfulCount:number|null;
  skippedTestOrders:string[]; failedPostingOrders:string[]; unresolvedCount:number|null;
  errorAccounts?:SettlementErrorAccounts[];
};
export type SuccessfulCountInput = {status:unknown;orders?:unknown;processedOrders?:unknown;executed?:unknown;orderSummary?:SettlementOrderSummary};

// Business success counts orders processed without reported error, not FI documents.
// Historical selective results with an explicit clean actual completion, exact permit
// and no known errors may use that same count even if their old parser returned null.
export function settlementSuccessCount(result:SuccessfulCountInput, prepared?:number|null):number|null {
  if(result.orderSummary!==undefined){
    const summary=result.orderSummary;
    if(summary.successfulCount!==null)return summary.successfulCount;
    if(result.status==='ACTUAL_COMPLETED'&&result.executed===true&&isCount(prepared)&&prepared>0&&
       result.orders===prepared&&summary.candidateCount===prepared+summary.skippedTestOrders.length&&
       summary.failedPostingOrders.length===0&&summary.unresolvedCount===null)return prepared;
    return null;
  }
  if(result.status==='NO_ORDERS')return 0;
  if(result.status!=='ACTUAL_COMPLETED'&&result.status!=='ACTUAL_EXCEPTION')return null;
  if(result.processedOrders!==undefined&&result.processedOrders!==null)
    return isCount(result.processedOrders)&&(!isCount(prepared)||result.processedOrders<=prepared)?result.processedOrders:null;
  if(result.status==='ACTUAL_COMPLETED'&&result.executed===true&&isCount(prepared)&&prepared>0&&result.orders===prepared)return prepared;
  return null;
}
export type SettlementFiDocument =
  | {number:string;fiscalYear:number;company:ActualCompany;source?:'FB03'}
  | {number:string;fiscalYear:null;company:null;source:'ACCOUNTING_DOCUMENTS'};
export type SettlementFiOrder = {order:string;status:'FI_LINKED'|'CO_ONLY'|'UNVERIFIED';documents:SettlementFiDocument[]};
export type SettlementFiEvidence = {rows:SettlementFiOrder[]};

export function mergeFiEvidence(previous:SettlementFiEvidence|undefined, next:SettlementFiEvidence, prepared:number) {
  const rows=new Map((previous?.rows??[]).map(row=>[row.order,row]));
  for(const row of next.rows){
    const existing=rows.get(row.order);
    if(!existing||existing.status==='UNVERIFIED')rows.set(row.order,row);
  }
  if(rows.size>prepared) throw Error('FI evidence exceeds posting scope');
  const evidence={rows:[...rows.values()]};
  return {evidence,pending:rows.size<prepared||evidence.rows.some(row=>row.status==='UNVERIFIED')};
}

function record(value:unknown): Record<string,unknown> | null {
  return value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
}

export function normalizeFiEvidence(scope:ActualScope,value:unknown,prepared:number): SettlementFiEvidence | undefined {
  const rows=record(value)?.rows;
  if(!Array.isArray(rows)||rows.length>prepared)return undefined;
  const seen=new Set<string>();
  const clean:SettlementFiOrder[]=[];
  for(const row of rows){
    const item=record(row);
    if(!item||!isId(item.order)||!Array.isArray(item.documents))return undefined;
    const order=item.order.padStart(12,'0');
    if(seen.has(order))return undefined;
    seen.add(order);
    if(item.status!=='FI_LINKED'&&item.status!=='CO_ONLY'&&item.status!=='UNVERIFIED')return undefined;
    if((item.status==='FI_LINKED')!==(item.documents.length>0))return undefined;
    const documents=new Map<string,SettlementFiDocument>();
    for(const rawDoc of item.documents){
      const doc=record(rawDoc);
      if(!doc||typeof doc.number!=='string'||!/^\d{10}$/.test(doc.number)||!/[1-9]/.test(doc.number))return undefined;
      if(doc.source==='ACCOUNTING_DOCUMENTS'){
        if(doc.fiscalYear!==null||doc.company!==null)return undefined;
        if(!documents.has(doc.number)){
          documents.set(doc.number,{number:doc.number,fiscalYear:null,company:null,source:'ACCOUNTING_DOCUMENTS'});
        }
      }else{
        if((doc.source!==undefined&&doc.source!=='FB03')||doc.fiscalYear!==scope.year||doc.company!==scope.company)return undefined;
        documents.set(doc.number,{number:doc.number,fiscalYear:scope.year,company:scope.company,
          ...(doc.source==='FB03'?{source:'FB03' as const}:{})});
      }
    }
    clean.push({order,status:item.status,documents:[...documents.values()]});
  }
  return {rows:clean};
}
// The authenticated leased runner attests classification. The server validates
// shape and partition arithmetic; it cannot reconstruct SAP membership from a digest.
const maxSelectiveExceptions=500;
const maxSelectiveCount=2147483647;
const isSelectiveCount=(value:unknown):value is number=>isCount(value)&&value<=maxSelectiveCount;

function normalizeErrorAccounts(value:unknown, skipped:string[], failed:string[]):SettlementErrorAccounts[]|undefined {
  if(value===undefined)return undefined;
  const bad=()=>{throw Error('Invalid Settlement GL evidence');};
  if(!Array.isArray(value)||value.length>skipped.length+failed.length)return bad();
  const phaseByOrder=new Map<string,SettlementErrorAccounts['phase']>();
  for(const id of skipped)phaseByOrder.set(id,'TEST_RUN');
  for(const id of failed)phaseByOrder.set(id,'POSTING');
  const seen=new Set<string>();
  return value.map(raw=>{
    const row=record(raw);
    if(!row||!isId(row.order)||(row.phase!=='TEST_RUN'&&row.phase!=='POSTING')||
       !Array.isArray(row.glAccounts)||row.glAccounts.length>8)return bad();
    const order=row.order.padStart(12,'0'), phase=row.phase;
    if(seen.has(order)||phaseByOrder.get(order)!==phase)return bad();
    seen.add(order);
    const codes=new Set<string>();
    const glAccounts=row.glAccounts.map(account=>{
      if(typeof account!=='string'||!/^\d{1,10}$/.test(account)||!/[1-9]/.test(account))return bad();
      const id=account.padStart(10,'0');
      if(codes.has(id))return bad();
      codes.add(id);
      return account;
    });
    return {order,phase,glAccounts};
  });
}

function normalizeOrderSummary(value:unknown, status:unknown, orders:unknown, prepared:number|null):SettlementOrderSummary {
  const raw=record(value);
  const bad=()=>{throw Error('Invalid selective Settlement summary');};
  if(!raw||!isSelectiveCount(raw.candidateCount)||!isSelectiveCount(orders))return bad();
  const {candidateCount,successfulCount,unresolvedCount}=raw;
  if((successfulCount!==null&&!isSelectiveCount(successfulCount))||
     (unresolvedCount!==null&&!isSelectiveCount(unresolvedCount)))return bad();
  if(!Array.isArray(raw.skippedTestOrders)||!Array.isArray(raw.failedPostingOrders)||
     raw.skippedTestOrders.length+raw.failedPostingOrders.length>maxSelectiveExceptions)return bad();
  const seen=new Set<string>();
  const normalize=(values:unknown[])=>values.map(value=>{
    if(!isId(value))return bad();
    const id=value.padStart(12,'0');
    if(seen.has(id))return bad();
    seen.add(id);
    return id;
  });
  const skippedTestOrders=normalize(raw.skippedTestOrders);
  const failedPostingOrders=normalize(raw.failedPostingOrders);
  const skipped=skippedTestOrders.length, failed=failedPostingOrders.length;
  if(prepared===null){
    // No permit means not posted; an unresolved order was never admitted to posting.
    if(orders!==0||successfulCount!==0||failed!==0||skipped>candidateCount)return bad();
    if(status==='NO_ORDERS'){
      if(candidateCount!==0||unresolvedCount!==0)return bad();
    }else if(status==='TEST_ALL_SKIPPED'){
      if(candidateCount===0||skipped!==candidateCount||unresolvedCount!==0)return bad();
    }else if(status==='HELD'){
      if(candidateCount===0||skipped>=candidateCount||unresolvedCount!==candidateCount-skipped)return bad();
    }else return bad();
  }else{
    if((status!=='ACTUAL_COMPLETED'&&status!=='ACTUAL_EXCEPTION')||prepared!==orders||orders===0||
       candidateCount!==orders+skipped||failed>orders||(status==='ACTUAL_COMPLETED'&&failed>0))return bad();
    if(successfulCount===null){
      if(unresolvedCount!==null)return bad();
    }else if(successfulCount+failed>orders||unresolvedCount!==orders-successfulCount-failed)return bad();
  }
  const errorAccounts=normalizeErrorAccounts(raw.errorAccounts,skippedTestOrders,failedPostingOrders);
  return {candidateCount,successfulCount,skippedTestOrders,failedPostingOrders,unresolvedCount,
    ...(errorAccounts===undefined?{}:{errorAccounts})};
}

export function actualSummary(scope:ActualScope, raw:unknown, prepared:number|null) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw)) throw Error('Invalid actual result');
  const r=raw as Record<string,unknown>;
  if (r.mode!=='ACTUAL_RUN'||r.company!==scope.company||r.year!==scope.year||r.period!==scope.period) throw Error('Settlement scope mismatch');
  if (!(prepared===null ? prePosting : postPosting).has(r.status)) throw Error('Actual state mismatch');
  if (!(r.orders===null || isCount(r.orders)) || (prepared!==null && r.orders!==prepared) ||
      (r.status==='NO_ORDERS' && r.orders!==0)) throw Error('Invalid order count');
  if(r.status==='TEST_ALL_SKIPPED'&&r.orderSummary===undefined) throw Error('Missing selective Settlement summary');
  let orderSummary=r.orderSummary===undefined?undefined:normalizeOrderSummary(r.orderSummary,r.status,r.orders,prepared);
  if(orderSummary&&r.processedOrders!==undefined&&r.processedOrders!==orderSummary.successfulCount)
    throw Error('Conflicting Settlement success count');
  const processedOrders=settlementSuccessCount({
    status:r.status,orders:r.orders,processedOrders:r.processedOrders,executed:prepared!==null,orderSummary,
  },prepared);
  if(orderSummary&&orderSummary.successfulCount===null&&processedOrders!==null){
    orderSummary={...orderSummary,successfulCount:processedOrders,unresolvedCount:0};
  }
  const reason=typeof r.reason==='string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(r.reason)?r.reason:undefined;
  // orders is the prepared count; processedOrders follows the no-error result rule above.
  return {...scope,status:r.status as ActualStatus,orders:r.orders,processedOrders,reason,
    ...(orderSummary?{orderSummary}:{}),
    executed:prepared!==null ? (r.status==='ACTUAL_UNVERIFIED'?null:true) : false};
}
