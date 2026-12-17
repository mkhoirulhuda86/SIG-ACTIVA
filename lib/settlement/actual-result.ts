export type ActualCompany = '2000' | '7000';
export type ActualScope = {company: ActualCompany; year:number; period:number};
export type ActualStatus = 'NO_ORDERS' | 'HELD' | 'PRE_EXECUTE_FAILED' | 'ACTUAL_COMPLETED' | 'ACTUAL_EXCEPTION' | 'ACTUAL_UNVERIFIED';

const prePosting = new Set<unknown>(['NO_ORDERS','HELD']);
const postPosting = new Set<unknown>(['ACTUAL_COMPLETED','ACTUAL_EXCEPTION','ACTUAL_UNVERIFIED']);
const isId = (value:unknown): value is string => typeof value==='string' && /^[0-9]{1,12}$/.test(value) && /[1-9]/.test(value);
const isCount = (value:unknown): value is number => typeof value==='number' && Number.isSafeInteger(value) && value>=0;
export type SuccessfulCountInput = {status:unknown;orders?:unknown;processedOrders?:unknown;executed?:unknown};

// Verified SAP count is preferred. When KO8G completed without errors,
// the operator's reporting rule counts the orders admitted by the posting permit.
export function settlementSuccessCount(result:SuccessfulCountInput, prepared?:number|null):number|null {
  if(result.status==='NO_ORDERS')return 0;
  if(result.status!=='ACTUAL_COMPLETED'&&result.status!=='ACTUAL_EXCEPTION')return null;
  if(isCount(result.processedOrders)&&(!isCount(prepared)||result.processedOrders<=prepared))return result.processedOrders;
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
export function actualSummary(scope:ActualScope, raw:unknown, prepared:number|null, grantedManifest:string|null=null) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw)) throw Error('Invalid actual result');
  const r=raw as Record<string,unknown>;
  if (r.mode!=='ACTUAL_RUN'||r.company!==scope.company||r.year!==scope.year||r.period!==scope.period) throw Error('Settlement scope mismatch');
  // An authenticated, leased agent may attest only this narrow failure before SAP Execute.
  if(r.status==='PRE_EXECUTE_FAILED'){
    if(!isCount(prepared)||prepared===0||r.orders!==prepared||grantedManifest===null||
      !/^[a-f0-9]{64}$/.test(grantedManifest)||r.permitManifest!==grantedManifest||
      r.reason!=='LOCAL_POSTING_PERMIT_READ_FAILED'||r.processedOrders!=null)
      throw Error('Invalid pre-execute failure evidence');
    return {...scope,status:'PRE_EXECUTE_FAILED' as const,orders:prepared,processedOrders:null,
      reason:'LOCAL_POSTING_PERMIT_READ_FAILED',executed:false};
  }
  if (!(prepared===null ? prePosting : postPosting).has(r.status)) throw Error('Actual state mismatch');
  if (!(r.orders===null || isCount(r.orders)) || (prepared!==null && r.orders!==prepared) ||
      (r.status==='NO_ORDERS' && r.orders!==0)) throw Error('Invalid order count');
  const processedOrders=settlementSuccessCount({
    status:r.status,orders:r.orders,processedOrders:r.processedOrders,executed:prepared!==null,
  },prepared);
  const reason=typeof r.reason==='string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(r.reason)?r.reason:undefined;
  // orders is the prepared count; processedOrders follows the no-error result rule above.
  return {...scope,status:r.status as ActualStatus,orders:r.orders,processedOrders,reason,
    executed:prepared!==null ? (r.status==='ACTUAL_UNVERIFIED'?null:true) : false};
}
