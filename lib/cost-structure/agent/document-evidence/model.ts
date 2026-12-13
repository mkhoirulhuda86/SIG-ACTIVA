import { createHash } from 'node:crypto';
import { decimal, ZERO } from '../../../cost-fluctuation/analysis/math';
import { evaluateNode, resolveRule } from '../../../cost-fluctuation/materiality/evaluate';
import type { ComparedNode, MonthRef } from '../../../cost-fluctuation/analysis/types';
import type { MaterialityRuleValue } from '../../../cost-fluctuation/materiality/types';

export const EVIDENCE_JOB_KIND='COST_TB_DOCUMENT_EVIDENCE';
export const EVIDENCE_PLAN_VERSION=1;
export const MAX_EVIDENCE_ACCOUNTS=8;
export const MAX_DOCUMENT_REFERENCES=5;
const coaPattern=/^\d{6,10}$/;

export type EvidencePeriod=MonthRef & { periodId:number; runId:number; uploadId:number };
export type EvidenceGlBalance={gl:string;groupId:number;group:string;amount:string};
export type EvidenceAccount={gl:string;groupId:number;group:string;before:string;after:string;delta:string};
export type EvidencePlan={version:1;companyCode:'7000'|'2000';currency:'IDR';key:string;current:EvidencePeriod;previous:EvidencePeriod;accounts:EvidenceAccount[]};

export function evidencePlan(input:{
  companyId:number;companyCode:EvidencePlan['companyCode'];current:EvidencePeriod;previous:EvidencePeriod;at:Date;
  currentAmounts:EvidenceGlBalance[];previousAmounts:EvidenceGlBalance[];rules:MaterialityRuleValue[];
}):EvidencePlan|null{
  const {companyCode,current,previous}=input;
  const index=(p:EvidencePeriod)=>12*p.fiscalYear+p.fiscalPeriod;
  if(current.fiscalPeriod<1||current.fiscalPeriod>12||previous.fiscalPeriod<1||previous.fiscalPeriod>12
    ||index(current)-index(previous)!==1||current.periodId===previous.periodId||current.runId===previous.runId)return null;
  const byGl=new Map<string,{groups:Map<number,string>;before:ReturnType<typeof decimal>;after:ReturnType<typeof decimal>}>();
  for(const [side,lines] of [['after',input.currentAmounts],['before',input.previousAmounts]] as const){
    for(const row of lines){
      if(!coaPattern.test(row.gl))continue;
      const balance=byGl.get(row.gl)??{groups:new Map(),before:ZERO,after:ZERO};
      balance.groups.set(row.groupId,row.group);
      balance[side]=balance[side].add(row.amount);
      byGl.set(row.gl,balance);
    }
  }
  const candidates:EvidenceAccount[]=[];
  for(const [gl,balance] of byGl){
    // A company-wide FBL3N total cannot be assigned to a specific TB group if the GL is shared.
    if(balance.groups.size!==1)continue;
    const [groupId,group]=[...balance.groups][0];
    const delta=balance.after.sub(balance.before);
    if(delta.isZero())continue;
    const pct=balance.before.isZero()?null:delta.div(balance.before.abs()).mul(100).toFixed(6);
    const scope=resolveRule(input.rules,input.companyId,groupId,'MOM',input.at);
    const signal: Pick<ComparedNode,'nodeType'|'varianceAmount'|'variancePercent'|'variancePercentStatus'>={
      nodeType:'COA',varianceAmount:delta.toFixed(2),variancePercent:pct,variancePercentStatus:pct===null?'NM':'AVAILABLE',
    };
    if(!scope||(scope.amountThreshold===null&&scope.percentThreshold===null)
      ||evaluateNode(signal as ComparedNode,scope).materialityStatus!=='REQUIRES_EXPLANATION')continue;
    candidates.push({gl,groupId,group,before:balance.before.toFixed(2),after:balance.after.toFixed(2),delta:delta.toFixed(2)});
  }
  const accounts=candidates.sort((a,b)=>decimal(b.delta).abs().cmp(decimal(a.delta).abs())||a.gl.localeCompare(b.gl)).slice(0,MAX_EVIDENCE_ACCOUNTS);
  const key=createHash('sha256').update(JSON.stringify([EVIDENCE_PLAN_VERSION,companyCode,current.periodId,current.runId,current.uploadId,
    previous.periodId,previous.runId,previous.uploadId,'MOM'])).digest('hex');
  return {version:EVIDENCE_PLAN_VERSION,companyCode,currency:'IDR',key,current,previous,accounts};
}

export type EvidenceCategory='ACCRUAL'|'REVERSAL'|'CORRECTION'|'INVOICE'|'OTHER';
export const evidenceCategories: readonly EvidenceCategory[]=['ACCRUAL','REVERSAL','CORRECTION','INVOICE','OTHER'];
export type AgentEvidenceAccount={gl:string;before:string;after:string;classification:{kind:EvidenceCategory;delta:string}[];
  references:{year:number;document:string;kind:EvidenceCategory;month:'before'|'after'}[]};
export type EvidenceAccountResult=AgentEvidenceAccount & { matched:boolean;remainder:string;classificationMatched:boolean };

const exactMoney=/^-?(?:0|[1-9]\d{0,17})\.\d{2}$/;
export function reconcileAgentEvidence(plan:EvidencePlan,rows:AgentEvidenceAccount[]):EvidenceAccountResult[]{
  if(!Array.isArray(rows)||rows.length!==plan.accounts.length)throw new Error('RESULT_SCOPE');
  if(new Set(rows.map(row=>row?.gl)).size!==rows.length)throw new Error('DUPLICATE_GL');
  return plan.accounts.map(account=>{
    const row=rows.find(item=>item?.gl===account.gl);
    if(!row||!exactMoney.test(row.before)||!exactMoney.test(row.after)
      ||!Array.isArray(row.classification)||row.classification.length>evidenceCategories.length
      ||!Array.isArray(row.references)||row.references.length>MAX_DOCUMENT_REFERENCES)throw new Error('INVALID_EVIDENCE');
    const seen=new Set(), documents=new Set();
    const classification=row.classification.map(item=>{
      if(!evidenceCategories.includes(item.kind)||seen.has(item.kind)||!exactMoney.test(item.delta))throw new Error('INVALID_CLASSIFICATION');
      seen.add(item.kind);
      return {kind:item.kind,delta:item.delta};
    });
    const references=row.references.map(item=>{
      if(item.month!=='before'&&item.month!=='after')throw new Error('INVALID_DOCUMENT_PERIOD');
      const pinned=item.month==='before'?plan.previous:plan.current;
      const key=`${item.year}:${item.document}`;
      if(item.year!==pinned.fiscalYear||!/^\d{10}$/.test(item.document)||!evidenceCategories.includes(item.kind)||documents.has(key))throw new Error('INVALID_DOCUMENT');
      documents.add(key);
      return {year:item.year,document:item.document,kind:item.kind,month:item.month};
    });
    const observedDelta=decimal(row.after).sub(row.before), remainder=decimal(account.delta).sub(observedDelta);
    const matched=decimal(row.before).equals(account.before)&&decimal(row.after).equals(account.after);
    const classificationMatched=classification.reduce((sum,item)=>sum.add(item.delta),ZERO).equals(observedDelta);
    return {gl:account.gl,before:row.before,after:row.after,classification,references,matched,remainder:remainder.toFixed(2),classificationMatched};
  });
}
