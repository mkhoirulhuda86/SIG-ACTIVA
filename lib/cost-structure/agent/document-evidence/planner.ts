import { createHash } from 'node:crypto';
import { decimal } from '../../../cost-fluctuation/analysis/math';
import { explainGapTree, type ReviewInput } from './review';
import { MAX_EVIDENCE_ACCOUNTS, type EvidencePlan } from './model';
import type { Prisma } from '@prisma/client';
import { resolveComparisonMonths } from '../../../cost-fluctuation/analysis/periods';
import { evidencePlan, type EvidencePeriod } from './model';

/** Read only the accepted active SAP TB and its immediately preceding finalized comparison. */
export async function prepareDocumentEvidence(tx:Pick<Prisma.TransactionClient,'costPeriod'|'costActualLine'|'costMaterialityRule'>,
  input:{periodId:number;runId:number}) {
  const select={id:true,companyId:true,fiscalYear:true,fiscalPeriod:true,periodEnd:true,status:true,
    company:{select:{companyCode:true}},
    activeCalculationRun:{select:{id:true,isActive:true,status:true,uploadId:true,sourceSnapshotJson:true,
      upload:{select:{isActiveVersion:true,storageProvider:true}}}},
  } as const;
  const current=await tx.costPeriod.findUnique({where:{id:input.periodId},select});
  if(!current||!['CALCULATED','COST_STRUCTURE_RECONCILED','FINALIZED'].includes(current.status))return null;
  const companyCode=current.company.companyCode, run=current.activeCalculationRun;
  const source=run?.sourceSnapshotJson;
  if((companyCode!=='7000'&&companyCode!=='2000')||!run||run.id!==input.runId||!run.isActive||run.status!=='SUCCESS'
    ||!run.upload.isActiveVersion||run.upload.storageProvider!=='TB_SAP_ARCHIVE'
    ||!source||typeof source!=='object'||Array.isArray(source)||source.sourceMode!=='SAP_LIVE')return null;
  const [previousMonth]=resolveComparisonMonths(current,'MOM').comparison;
  const previous=await tx.costPeriod.findUnique({where:{companyId_fiscalYear_fiscalPeriod:{companyId:current.companyId,...previousMonth}},select});
  const pastRun=previous?.activeCalculationRun;
  if(!previous||previous.status!=='FINALIZED'||!pastRun?.isActive||pastRun.status!=='SUCCESS'||!pastRun.upload.isActiveVersion)return null;
  const lines=(runId:number)=>tx.costActualLine.findMany({where:{calculationRunId:runId,coaId:{not:null}},select:{
    finalAmount:true,costGroupId:true,coa:{select:{coaCode:true}},costGroup:{select:{code:true}},
  }});
  const [after,before,rules]=await Promise.all([lines(run.id),lines(pastRun.id),tx.costMaterialityRule.findMany({
    where:{companyId:current.companyId,comparisonType:'MOM',active:true,validFrom:{lte:current.periodEnd},
      OR:[{validTo:null},{validTo:{gte:current.periodEnd}}]},
    select:{id:true,companyId:true,costGroupId:true,comparisonType:true,amountThreshold:true,percentThreshold:true,operator:true,validFrom:true,validTo:true},
  })]);
  const ref=(month:{id:number;fiscalYear:number;fiscalPeriod:number},active:{id:number;uploadId:number}):EvidencePeriod=>({
    periodId:month.id,fiscalYear:month.fiscalYear,fiscalPeriod:month.fiscalPeriod,runId:active.id,uploadId:active.uploadId,
  });
  const balances=(rows:typeof after)=>rows.flatMap(row=>row.coa?[{gl:row.coa.coaCode,groupId:row.costGroupId,group:row.costGroup.code,amount:row.finalAmount.toFixed(2)}]:[]);
  return evidencePlan({companyCode,companyId:current.companyId,at:current.periodEnd,current:ref(current,run),previous:ref(previous,pastRun),
    currentAmounts:balances(after),previousAmounts:balances(before),rules});
}

/** Queue only finalized snapshots. Current rollout matches the direct GL total for the
 * exact company. Shared GL/OA allocations need master-backed cost center scope and
 * must not inherit company-wide documents or be marked as verified. */
export async function prepareTieredDocumentEvidence(tx: Prisma.TransactionClient,input:{periodId:number;runId:number}) {
  const lineage=await prepareDocumentEvidence(tx,input);
  if(!lineage)return null;
  const exact=await tx.costPeriod.findFirst({where:{id:lineage.current.periodId,status:'FINALIZED',activeCalculationRunId:lineage.current.runId},select:{id:true}});
  if(!exact)return null;
  const lines=await tx.costActualLine.findMany({
    where:{calculationRunId:{in:[lineage.previous.runId,lineage.current.runId]}},
    select:{calculationRunId:true,costGroupId:true,natureId:true,finalAmount:true,lineType:true,ruleCode:true,
       costGroup:{select:{code:true,name:true}},nature:{select:{code:true,name:true}},coa:{select:{coaCode:true,coaDescription:true}}},
    take:12001,
  });
  if(lines.length>12000)throw new Error('DOCUMENT_EVIDENCE_TB_SCOPE_TOO_LARGE');
  return tieredPlan(lineage,lines);
}
export type PlanningLine={calculationRunId:number;costGroupId:number;natureId:number;finalAmount:{toString():string};lineType:string;ruleCode:string|null;
 costGroup:{code:string;name:string};nature:{code:string;name:string};coa:{coaCode:string;coaDescription:string|null}|null};
export function tieredPlan(lineage:EvidencePlan,lines:PlanningLine[]):EvidencePlan {
  const v=(s:string|number)=>decimal(s);
  const groups=new Map<number,{group:ReviewInput['group'];key:string;label:string;
    natures: Map<number,{key:string;code:string;label:string;nodes:Map<string,{key:string;gl:string|null;label:string;before:ReturnType<typeof decimal>;after:ReturnType<typeof decimal>}>}>}>();
  const glScopes=new Map<string,Set<string>>();
  for(const t of lines) {
    const g=t.costGroup.code,side=t.calculationRunId===lineage.current.runId?'after':t.calculationRunId===lineage.previous.runId?'before':null;
    if(!side||(g!=='HPP'&&g!=='ADUM'&&g!=='PASAR'))continue;
    const a=groups.get(t.costGroupId)??{group:g,key:String(t.costGroupId),label:t.costGroup.name,natures:new Map()};
    const b=a.natures.get(t.natureId)??{key:String(t.natureId),code:t.nature.code,label:t.nature.name,nodes:new Map()};
    const gl=t.lineType==='COA'&&/^\d{6,10}$/.test(t.coa?.coaCode??'')?t.coa!.coaCode:null;
    const key=gl??('FORMULA:'+t.lineType+':'+(t.ruleCode??'UNKNOWN'));
    const c=b.nodes.get(key)??{key,gl,label:t.coa?.coaDescription??t.ruleCode??key,before:v(0),after:v(0)};
    c[side]=c[side].add(t.finalAmount.toString());
    if(gl){const scopes=glScopes.get(gl)??new Set<string>();scopes.add(a.key+':'+b.key);glScopes.set(gl,scopes);}
    b.nodes.set(key,c);a.natures.set(t.natureId,b);groups.set(t.costGroupId,a);
  }
  const input:Array<ReviewInput>=[...groups.values()].map(g=>{
    const children=[...g.natures.values()].map(n=>{
     const children=[...n.nodes.values()].map(x=>({key:x.key,code:x.key,label:x.label,amount:x.after.sub(x.before).toFixed(2),isAccount:x.gl!==null}));
     return {key:n.key,code:n.code,label:n.label,amount:children.reduce((sum,x)=>sum.add(x.amount),v(0)).toFixed(2),children};
    });
    return {group:g.group,key:g.key,label:g.label,amount:children.reduce((sum,x)=>sum.add(x.amount),v(0)).toFixed(2),children};
  });
  const targets=explainGapTree(input).flatMap(g=>g.natures.filter(n=>n.journalRequired).flatMap(n=>n.picked.flatMap(c=>{
    if(!c.isAccount||glScopes.get(c.code)?.size!==1)return [];
    const cell=groups.get(Number(g.key))?.natures.get(Number(n.key))?.nodes.get(c.code);
    if(!cell)return [];
    return [{gl:c.code,group:g.group,groupId:Number(g.key),before:cell.before.toFixed(2),after:cell.after.toFixed(2),delta:c.amount}];
  })));
  const accounts=targets.sort((a,b)=>v(b.delta).abs().cmp(v(a.delta).abs())||a.gl.localeCompare(b.gl)).slice(0,MAX_EVIDENCE_ACCOUNTS);
  const key=createHash('sha256').update(JSON.stringify(['TIERED_70_V1',lineage.key])).digest('hex');
  return {...lineage,key,accounts};
}
