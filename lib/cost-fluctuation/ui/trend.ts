import { ZERO } from '../analysis/math';
import { lineageKey } from '../commentary/context';
import type { AnalyticalSnapshot, MonthRef } from '../analysis/types';
import { centsMoney, moneyCents, type WorkspaceBasis } from './workspace';

export const trendMetrics = ['TOTAL', 'HPP', 'ADUM', 'PASAR'] as const;
export type TrendMetric = (typeof trendMetrics)[number];
type TrendDriver = { code: string | null; label: string; amount: string };
export type TrendNote = { key: string; group: string; label: string; reason: string; change: string;
  suggestion?: { primary:TrendDriver[]; offsets:TrendDriver[]; remainder:string; hasDetails:boolean; reconciled:boolean; material:boolean }; };
/** Headings describe the sign of individual GL changes, not the direction of the net change. */
export function trendDriversByDirection(suggestion: NonNullable<TrendNote['suggestion']>) {
  const increases: TrendDriver[] = [];
  const decreases: TrendDriver[] = [];
  for (const entry of [...suggestion.primary, ...suggestion.offsets]) {
    const amount = moneyCents(entry.amount);
    if (amount > BigInt(0)) increases.push(entry);
    if (amount < BigInt(0)) decreases.push(entry);
  }
  return { increases, decreases };
}
export type TrendPoint = MonthRef & {
  id?: number;
  version?: number;
  amounts: Record<TrendMetric, string | null>;
  canCompare: boolean;
  comparisonKey?: string;
  notes: Record<TrendMetric, TrendNote[]>;
};

const basisAvailable = (snapshot: AnalyticalSnapshot, basis: WorkspaceBasis) =>
  basis==='COMBINED'||snapshot.lineage.some(entry=>entry.basisCode===basis);
const selectedBases = (snapshot: AnalyticalSnapshot, basis: WorkspaceBasis) => basis==='COMBINED'
  ? snapshot.bases
  : snapshot.bases.filter(item=>item.basisCode===basis);

export function trendAmounts(snapshot: AnalyticalSnapshot | null, basis: WorkspaceBasis): TrendPoint['amounts'] {
  const result:TrendPoint['amounts']={TOTAL:null,HPP:null,ADUM:null,PASAR:null};
  if(!snapshot||!basisAvailable(snapshot,basis))return result;
  const bases=selectedBases(snapshot,basis);
  result.TOTAL=(basis==='COMBINED'?snapshot.amount:bases[0]?.amount)?.toFixed(2)??null;
  for(const metric of trendMetrics.slice(1)) {
    const groups=bases.flatMap(item=>item.groups.filter(group=>group.code===metric));
    if(groups.length)result[metric]=groups.slice(1).reduce((total,group)=>total.add(group.amount),groups[0].amount).toFixed(2);
  }
  return result;
}

export function trendMomKey(current: AnalyticalSnapshot | null, previous: AnalyticalSnapshot | null, basis:WorkspaceBasis) {
  if(!current||!previous||!basisAvailable(current,basis)||!basisAvailable(previous,basis))return null;
  return lineageKey('MOM',current.lineage,previous.lineage);
}

export function trendNotes(current: AnalyticalSnapshot | null, previous: AnalyticalSnapshot | null, basis: WorkspaceBasis,
  saved: {analysisKey:string;reason:string}[]):TrendPoint['notes'] {
  const notes:TrendPoint['notes']={TOTAL:[],HPP:[],ADUM:[],PASAR:[]};
  if(!current||!previous||!saved.length||!basisAvailable(current,basis)||!basisAvailable(previous,basis))return notes;
  const identities=new Map(saved.filter(row=>row.reason.trim()).map(row=>[row.analysisKey,row.reason.trim()]));
  const leaves=(snapshot:AnalyticalSnapshot)=>selectedBases(snapshot,basis).flatMap(item=>
    item.groups.flatMap(group=>group.natures.map(nature=>({item,group,nature}))));
  const old=leaves(previous),latest=leaves(current);
  const previousValues=new Map(old.map(({nature})=>[nature.key,nature.amount]));
  const currentValues=new Map(latest.map(({nature})=>[nature.key,nature.amount]));
  const nodes=new Map([...old,...latest].map(leaf=>[leaf.nature.key,leaf]));
  const ranked=[...identities.entries()].flatMap(([key,text])=>{
    const leaf=nodes.get(key);if(!leaf)return [];
    const change=moneyCents((currentValues.get(key)??ZERO).sub(previousValues.get(key)??ZERO).toFixed(2));
    if(change===BigInt(0))return [];
    return [{key,group:leaf.group.code,label:`${basis==='COMBINED'?`${leaf.item.label} · `:''}${leaf.group.label} · ${leaf.nature.label}`,
      reason:text.length>220?text.slice(0,219).trimEnd()+'…':text,change:centsMoney(change),size:change<0?-change:change}];
  }).sort((a,b)=>a.size===b.size?a.key.localeCompare(b.key):a.size>b.size?-1:1);
  for(const metric of trendMetrics)
    notes[metric]=ranked.filter(row=>metric==='TOTAL'||row.group===metric).slice(0,3).map(({key,group,label,reason,change})=>({key,group,label,reason,change}));
  return notes;
}
