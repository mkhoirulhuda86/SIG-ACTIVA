export type ActualCompany = '2000' | '7000';
export type ActualScope = {company: ActualCompany; year:number; period:number};
export type ActualStatus = 'NO_ORDERS' | 'HELD' | 'ACTUAL_COMPLETED' | 'ACTUAL_EXCEPTION' | 'ACTUAL_UNVERIFIED';

const prePosting = new Set<unknown>(['NO_ORDERS','HELD']);
const postPosting = new Set<unknown>(['ACTUAL_COMPLETED','ACTUAL_EXCEPTION','ACTUAL_UNVERIFIED']);
const isId = (value:unknown): value is string => typeof value==='string' && /^[0-9]{1,12}$/.test(value) && /[1-9]/.test(value);
const isCount = (value:unknown): value is number => typeof value==='number' && Number.isSafeInteger(value) && value>=0;
export function actualSummary(scope:ActualScope, raw:unknown, prepared:number|null) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw)) throw Error('Invalid actual result');
  const r=raw as Record<string,unknown>;
  if (r.mode!=='ACTUAL_RUN'||r.company!==scope.company||r.year!==scope.year||r.period!==scope.period) throw Error('Settlement scope mismatch');
  if (!(prepared===null ? prePosting : postPosting).has(r.status)) throw Error('Actual state mismatch');
  if (!(r.orders===null || isCount(r.orders)) || (prepared!==null && r.orders!==prepared) ||
      (r.status==='NO_ORDERS' && r.orders!==0)) throw Error('Invalid order count');
  if (r.exceptionOrders!==undefined && !Array.isArray(r.exceptionOrders)) throw Error('Invalid exception orders');
  const candidates=r.exceptionOrders??[];
  if(!Array.isArray(candidates) || !candidates.every(isId) || candidates.length>(prepared??0) ||
      (candidates.length>0 && r.status!=='ACTUAL_EXCEPTION')) throw Error('Invalid exception orders');
  const exceptionOrders=[...new Set<string>(candidates.map(v=>v.padStart(12,'0')))];
  const reason=typeof r.reason==='string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(r.reason)?r.reason:undefined;
  return {...scope,status:r.status as ActualStatus,orders:r.orders,exceptionOrders,reason,
    executed:prepared!==null ? (r.status==='ACTUAL_UNVERIFIED'?null:true) : false};
}
