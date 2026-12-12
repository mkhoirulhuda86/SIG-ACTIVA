/** Compare meaningful accounting lines, not workbook bytes/cached formula metadata. */
export type TbComparableLine = {
  costGroupId:number; natureId:number; coaId:number|null;
  sourceAmount:string; adjustmentAmount:string; finalAmount:string;
};
type Values = readonly [bigint,bigint,bigint];
type Difference = {key:string;before:string;after:string;sourceChanged:boolean;adjustmentChanged:boolean};
function cents(value:string) {
  const m=/^(-?)([0-9]+)(?:\.([0-9]{1,2}))?$/.exec(value);
  if(!m)throw new Error('Cannot compare an invalid accounting amount.');
  return (m[1]? -BigInt(1):BigInt(1))*(BigInt(m[2])*BigInt(100)+BigInt((m[3]??'').padEnd(2,'0')));
}
function money(value:bigint){
  const neg=value<BigInt(0)?(value=-value,'-'):'';
  return neg+String(value/BigInt(100))+'.'+String(value%BigInt(100)).padStart(2,'0');
}
const isZero=(v:Values)=>v.every(x=>x===BigInt(0));
const zero=[BigInt(0),BigInt(0),BigInt(0)] as const;
function index(lines:readonly TbComparableLine[]){
  const map=new Map<string,Values>();
  for(const r of lines){
    if(!Number.isSafeInteger(r.costGroupId)||r.costGroupId<1||!Number.isSafeInteger(r.natureId)||r.natureId<1||
      (r.coaId!==null&&(!Number.isSafeInteger(r.coaId)||r.coaId<1)))throw new Error('Cannot compare an invalid accounting detail key.');
    const key=[r.costGroupId,r.natureId,r.coaId??'-'].join(':');
    const previous=map.get(key)??zero;
    map.set(key,[previous[0]+cents(r.sourceAmount),previous[1]+cents(r.adjustmentAmount),previous[2]+cents(r.finalAmount)]);
  }
  for(const [k,v] of map)if(isZero(v))map.delete(k);
  return map;
}
export function compareExistingTb(active:readonly TbComparableLine[]|null,candidate:readonly TbComparableLine[]){
  const next=index(candidate);
  if(!next.size)return {disposition:'UNVERIFIED' as const,changedKeys:0,sample:[] as Difference[]};
  if(active===null)return {disposition:'NEW' as const,changedKeys:0,sample:[] as Difference[]};
  const prev=index(active);
  if(!prev.size)return {disposition:'UNVERIFIED' as const,changedKeys:0,sample:[] as Difference[]};
  let changedKeys=0;
  const sample:Difference[]=[];
  for(const key of [...new Set([...prev.keys(),...next.keys()])].sort()){
    const a=prev.get(key)??zero,b=next.get(key)??zero;
    if(a.every((v,i)=>v===b[i]))continue;
    changedKeys++;
    if(sample.length<20)sample.push({key,before:money(a[2]),after:money(b[2]),sourceChanged:a[0]!==b[0],adjustmentChanged:a[1]!==b[1]});
  }
  return {disposition:changedKeys?'REPLACE_CONFIRMATION' as const:'PASS_IDENTICAL' as const,changedKeys,sample};
}
