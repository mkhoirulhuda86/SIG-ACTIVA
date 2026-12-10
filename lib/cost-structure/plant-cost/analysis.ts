import type { PlantReport } from './report';

export type CostDimension='group'|'account'|'plant';
export type CostDetail=PlantReport['rows'][number];
type Amounts={monthly:Record<string,number>;total:number};
export type CostSeries=Amounts & {id:string;label:string};

export function costSeries(rows:CostDetail[], dimension:CostDimension):CostSeries[] {
  const result=new Map<string,CostSeries>();
  for(const row of rows) {
    const id=dimension==='group'?JSON.stringify([row.costType,row.group]):row[dimension];
    const label=dimension==='group'?row.group:dimension==='account'?row.account+' · '+row.accountName:row.plant+' · '+row.plantName;
    if(!result.has(id)) result.set(id,{id,label,monthly:{},total:0});
    const item=result.get(id)!;
    item.total+=row.total;
    for(const [period,cents] of Object.entries(row.monthly)) item.monthly[period]=(item.monthly[period]??0)+cents;
  }
  return [...result.values()].sort((a,b)=>Math.abs(b.total)-Math.abs(a.total)||a.label.localeCompare(b.label,'id'));
}
export function compareAmounts(base?:number,current?:number) {
  if(base===undefined||current===undefined) return {base,current,delta:undefined,pct:undefined};
  const delta=current-base;
  return {base,current,delta,pct:base>0?delta/base:undefined};
}
export function compareRows(a:CostSeries[], b:CostSeries[], from?:string,to?:string) {
  const left=new Map(a.map(item=>[item.id,item])), right=new Map(b.map(item=>[item.id,item]));
  return [...new Set([...left.keys(),...right.keys()])].map(id=>{
    const l=left.get(id), r=right.get(id);
    return {id,label:(r??l)!.label,...compareAmounts(from?l?.monthly[from]:l?.total,to?r?.monthly[to]:r?.total)};
  }).sort((x,y)=>Math.abs(y.delta??0)-Math.abs(x.delta??0)||x.label.localeCompare(y.label,'id'));
}
export function commonPlantWindow(a:CostSeries|undefined,b:CostSeries|undefined,months:string[]) {
  if(!a||!b)return [];
  return months.filter(m=>a.monthly[m]!==undefined&&b.monthly[m]!==undefined);
}
export function limitCostWindow(rows:CostDetail[],months:string[]) {
  return rows.flatMap(r=>{
    const monthly=Object.fromEntries(months.filter(m=>r.monthly[m]!==undefined).map(m=>[m,r.monthly[m]]));
    if(!Object.keys(monthly).length) return [];
    return [{...r,monthly,total:Object.values(monthly).reduce((x,y)=>x+y,0)}];
  });
}