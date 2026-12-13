import type { ComparedNode } from '../../../cost-fluctuation/analysis/types';
import { selectGapDrivers, wantsJournal, type GapDriver } from './pareto-gap-policy';

const money=/^(-?)(\d+)(?:\.(\d{1,2}))?$/;
export function gapCents(s:string) {
  const m=money.exec(s);
  if(!m)throw new Error('INVALID_GAP_AMOUNT');
  return (m[1] ? BigInt(-1):BigInt(1))*(BigInt(m[2])*BigInt(100)+BigInt((m[3]??'').padEnd(2,'0')));
}
export function gapAmount(cents:bigint) {
  const neg=cents<BigInt(0), s=(neg?-cents:cents).toString().padStart(3,'0');
  return (neg?'-':'')+s.slice(0,-2)+'.'+s.slice(-2);
}
export type ReviewInput={group:'HPP'|'ADUM'|'PASAR';key:string;label:string;amount:string; children:{
  key:string;code:string;label:string;amount:string;children:{key:string;code:string;label:string;amount:string;isAccount:boolean}[]
}[]};
type NamedDriver=GapDriver & {code:string;label:string};
function reduce(target:string,rows:NamedDriver[]) {
  const r=selectGapDrivers(gapCents(target),rows);
  const picked=r.picked.map(({key,delta})=>{
    const row=rows.find(x=>x.key===key)!;
    return {key,code:row.code,label:row.label,amount:gapAmount(delta)};
  });
  return {picked,coverage:r.coverageBasisPoints,residual:gapAmount(r.residual),targetMet:r.meetsTarget};
}
export function explainGapTree(groups:ReviewInput[]) {
 return groups.map(group=>{
  const groupsByNature=group.children.map(n=>({key:n.key,code:n.code,label:n.label,delta:gapCents(n.amount),mandatory:wantsJournal(group.group,n.code,false)}));
  const ranked=reduce(group.amount,groupsByNature);
  return {...ranked,key:group.key,group:group.group,label:group.label,amount:group.amount,natures:ranked.picked.map(row=>{
   const nature=group.children.find(x=>x.key===row.key)!;
   const r=reduce(nature.amount,nature.children.map(item=>({...item,delta:gapCents(item.amount)})));
   return {...r,code:nature.code,key:nature.key,label:nature.label,amount:nature.amount,journalRequired:wantsJournal(group.group,nature.code,true),
    picked:r.picked.map(p=>({...p,isAccount:nature.children.find(x=>x.key===p.key)!.isAccount}))};
  })};
 });
}
export function prepareAnalysisGapReview(hierarchy:ComparedNode[]) {
  const bases=hierarchy.flatMap(company=>company.children??[]);
  return bases.map(basis=>({basis:basis.code,label:basis.label,groups:explainGapTree((basis.children??[]).flatMap(g=>{
    if(g.code!=='HPP'&&g.code!=='ADUM'&&g.code!=='PASAR')return [];
    return [{group:g.code,key:g.key,label:g.label,amount:g.varianceAmount,
      children:(g.children??[]).filter(n=>n.nodeType==='NATURE').map(n=>({key:n.key,code:n.code,label:n.label,amount:n.varianceAmount,
       children:(n.children??[]).map(c=>({key:c.key,code:c.code,label:c.label,amount:c.varianceAmount,isAccount:c.nodeType==='COA'}))}))}];
  }))}));
}
