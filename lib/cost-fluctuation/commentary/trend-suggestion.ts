import type { ComparedNode } from '../analysis/types';
import { decimal, ZERO } from '../analysis/math';
import { selectParetoDrivers } from './generator';
import { trendMetrics, type TrendNote, type TrendPoint } from '../ui/trend';
import type { MaterialityNode } from '../materiality/types';
import type { WorkspaceBasis } from '../ui/workspace';

const empty=():TrendPoint['notes']=>({TOTAL:[],HPP:[],ADUM:[],PASAR:[]});
const absoluteOrder=(a:TrendNote,b:TrendNote)=>decimal(b.change).abs().cmp(decimal(a.change).abs())||a.key.localeCompare(b.key);

export function explainTrendDrivers(nature:ComparedNode) {
  const net=decimal(nature.varianceAmount);
  const drivers=selectParetoDrivers(nature,true);
  const visible=[...drivers.filter(d=>d.direction==='PRIMARY').slice(0,2),...drivers.filter(d=>d.direction==='OFFSET').slice(0,1)];
  const sum=(direction:'PRIMARY'|'OFFSET')=>visible.filter(d=>d.direction===direction).reduce((s,d)=>s.add(d.varianceAmount),ZERO);
  const describe=(d:typeof visible[number])=>({code:d.nodeType==='COA'?d.code:null,label:d.label,amount:d.varianceAmount});
  return {
    primary:visible.filter(d=>d.direction==='PRIMARY').map(describe),
    offsets:visible.filter(d=>d.direction==='OFFSET').map(describe),
    remainder:net.sub(sum('PRIMARY')).sub(sum('OFFSET')).toFixed(2),
    hasDetails:visible.length>0,
    reconciled:(nature.children??[]).reduce((total,child)=>total.add(child.varianceAmount),ZERO).equals(net),
  };
}

export function trendHoverNotes(root:MaterialityNode,basis:WorkspaceBasis,saved:Map<string,string>):TrendPoint['notes'] {
  const result=empty();
  const bases=(root.children??[]).filter(item=>basis==='COMBINED'||item.code===basis);
  const candidates=bases.flatMap(item=>(item.children??[]).flatMap(group=>(group.children??[]).flatMap<TrendNote>(nature=>{
    if(nature.nodeType!=='NATURE'||decimal(nature.varianceAmount).isZero())return [];
    const reason=saved.get(nature.key)?.trim();
    const label=`${basis==='COMBINED'?`${item.label} · `:''}${group.label} · ${nature.label}`;
    const common={key:nature.key,group:group.code,label,change:nature.varianceAmount};
    if(reason)return [{...common,reason:reason.length>220?reason.slice(0,219).trimEnd()+'…':reason} satisfies TrendNote];
    if(!['REQUIRES_EXPLANATION','NOT_CONFIGURED','NOT_EVALUABLE'].includes(nature.materialityStatus))return [];
    const evidence=explainTrendDrivers(nature);
    return [{...common,reason:'',suggestion:{...evidence,material:nature.materialityStatus==='REQUIRES_EXPLANATION'}} satisfies TrendNote];
  })));
  for(const metric of trendMetrics)result[metric]=candidates.filter(row=>metric==='TOTAL'||row.group===metric)
    .sort((a,b)=>Number(!a.reason)-Number(!b.reason)||Number(!a.suggestion?.material)-Number(!b.suggestion?.material)||absoluteOrder(a,b)).slice(0,3);
  return result;
}
