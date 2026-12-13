import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { trailingMonths, buildWaterfall, readWorkspaceContext } from './workspace';
import type { WorkspaceBasis, WorkspacePeriod, WorkspaceQuery } from './workspace';
import type { AnalyticalSnapshot, ComparisonType } from '../analysis/types';
import { getMateriality } from '../materiality/service';
import { lineageKey } from '../commentary/context';
import { buildFinalizedMonthlyTrendSnapshot } from '../analysis/snapshot';
import { trendAmounts, trendMomKey, trendNotes, type TrendPoint } from './trend';
import type { MaterialityNode } from '../materiality/types';

export async function loadWorkspacePeriods():Promise<WorkspacePeriod[]> {
  const rows=await prisma.costPeriod.findMany({
    where:{status:'FINALIZED',activeCalculationRun:{isActive:true,status:'SUCCESS',upload:{isActiveVersion:true}}},
    select:{id:true,fiscalYear:true,fiscalPeriod:true,company:{select:{companyCode:true}}},
    orderBy:[{fiscalYear:'desc'},{fiscalPeriod:'desc'},{id:'desc'}],
  });
  return rows.map(({company,id,fiscalYear,fiscalPeriod})=>({id,fiscalYear,fiscalPeriod,companyCode:company.companyCode}));
}

export async function loadAnalysisWorkspace(query:WorkspaceQuery) {
  const finalized=await loadWorkspacePeriods();
  const id=typeof query.periodId==='string'&&/^\d{1,10}$/.test(query.periodId)?Number(query.periodId):0;
  let unavailable:WorkspacePeriod|undefined;
  if(id>0&&id<=2147483647&&!finalized.some(period=>period.id===id)) {
    const row=await prisma.costPeriod.findUnique({where:{id},select:{id:true,fiscalYear:true,fiscalPeriod:true,company:{select:{companyCode:true}}}});
    if(row&&(!query.company||query.company===row.company.companyCode)) {
      const {company,fiscalYear,fiscalPeriod}=row;
      unavailable={id,fiscalYear,fiscalPeriod,companyCode:company.companyCode};
    }
  }
  const options=unavailable?[...finalized,unavailable]:finalized;
  return {finalized,options,context:readWorkspaceContext(query,options),unavailable};
}

const loadTrendProjection=cache(async (period:WorkspacePeriod) => {
  const months=trailingMonths(period,13);
  const rows=await prisma.costPeriod.findMany({
    where:{company:{companyCode:period.companyCode},status:'FINALIZED',OR:months,activeCalculationRun:{isActive:true,status:'SUCCESS',upload:{isActiveVersion:true}}},
    select:{id:true,companyId:true,fiscalYear:true,fiscalPeriod:true,status:true,activeCalculationRunId:true,
      activeCalculationRun:{select:{id:true,periodId:true,uploadId:true,status:true,isActive:true,ruleSetVersion:true,
        upload:{select:{version:true,isActiveVersion:true,sourceRows:{where:{logicalSourceCode:{in:['AUDIT_SI','AUDIT_GHOPO','AUDIT_DERIV']}},
          select:{id:true,uploadId:true,logicalSourceCode:true,sourceRowNumber:true,rawDataJson:true},orderBy:{sourceRowNumber:'asc'}}}},
        results:{where:{resultType:{in:['TOTAL','NATURE']}},select:{costGroupId:true,natureId:true,resultCode:true,resultType:true,amount:true,
          costGroup:{select:{code:true,name:true,displayOrder:true}},nature:{select:{code:true,name:true,displayOrder:true}}}},
      }}},
  });
  return months.map(month=>{
    const row=rows.find(row=>row.fiscalYear===month.fiscalYear&&row.fiscalPeriod===month.fiscalPeriod);
    const run=row?.activeCalculationRun;
    let snapshot:AnalyticalSnapshot|null=null;
    if(row&&run) {
      try {
        snapshot=buildFinalizedMonthlyTrendSnapshot({...row,companyCode:period.companyCode,activeRun:{id:run.id,periodId:run.periodId,uploadId:run.uploadId,
          status:run.status,isActive:run.isActive,ruleSetVersion:run.ruleSetVersion,uploadIsActiveVersion:run.upload.isActiveVersion,
          actualLines:[],results:run.results,sourceRows:run.upload.sourceRows}});
      } catch {
        // Keep the gap visible instead of replacing a missing/inconsistent audited total with zero.
      }
    }
    return {...month,id:row?.id,version:run?.upload.version,snapshot};
  });
});

export async function loadTrend(period:WorkspacePeriod,basis:WorkspaceBasis,includeNotes=false):Promise<TrendPoint[]> {
  const months=await loadTrendProjection(period);
  const points=months.slice(1).map((current,index)=>{
    const previous=months[index];
    const key=trendMomKey(current.snapshot,previous.snapshot,basis);
    return {current,previous,key};
  });
  const where=includeNotes?points.flatMap(({current,key})=>current.id&&key?[{periodId:current.id,analysisLineageKey:key}]:[]):[];
  const rows=where.length?await prisma.costCommentary.findMany({
    where:{comparisonType:'MOM',analysisLevel:'NATURE',OR:where},
    select:{periodId:true,analysisLineageKey:true,analysisKey:true,reason:true},
  }):[];
  return points.map(({current:{snapshot,...month},previous,key})=>({
    ...month,amounts:trendAmounts(snapshot,basis),canCompare:!!key,comparisonKey:includeNotes?key??undefined:undefined,
    notes:trendNotes(snapshot,previous.snapshot,basis,rows.filter(row=>row.periodId===month.id&&row.analysisLineageKey===key)),
  }));
}

export async function loadManagementComparison(periodId:number,comparison:ComparisonType,basis:WorkspaceBasis) {
  const analysis=await getMateriality(periodId,comparison);
  if(analysis.kind!=='OK'||analysis.status!=='AVAILABLE') return {state:'unavailable' as const,missing:analysis.kind==='OK'?analysis.missingPeriods:[]};
  const companyRoot=analysis.hierarchy[0];
  const root=basis==='COMBINED'?companyRoot:companyRoot?.children?.find(node=>node.code===basis);
  if(!root) return {state:'unavailable' as const,missing:[]};
  if(basis==='DERIV') {
    const months=[...analysis.current.periods,...analysis.comparison.periods];
    const covered=new Set(months.filter(line=>line.basisCode==='DERIV').map(line=>line.periodId));
    const missing=months.filter(line=>line.basisCode==='GHOPO'&&!covered.has(line.periodId)).map(({fiscalYear,fiscalPeriod})=>({fiscalYear,fiscalPeriod}));
    if(missing.length)return {state:'basis-unavailable' as const,missing};
  }
  const key=lineageKey(comparison,analysis.current.periods,analysis.comparison.periods);
  const rows=await prisma.costCommentary.findMany({where:{periodId,comparisonType:comparison,analysisLineageKey:key},select:{analysisKey:true,reason:true}});
  const explainedKeys=new Set(rows.filter(row=>row.reason.trim()).map(row=>row.analysisKey));
  let unexplained=0,explained=0,unevaluated=0;
  const visit=(node:MaterialityNode)=>{
    if(node.nodeType==='NATURE') {
      if(node.materialityStatus==='NOT_CONFIGURED'||node.materialityStatus==='NOT_EVALUABLE')unevaluated++;
      if(node.materialityStatus==='REQUIRES_EXPLANATION') {
        if(explainedKeys.has(node.key))explained++;
        else unexplained++;
      }
    }
    node.children?.forEach(visit);
  };
  visit(root);
  const bases=root.nodeType==='ANALYSIS_BASIS'?[root]:(root.children??[]);
  const groups=bases.flatMap(basis=>(basis.children??[]).filter(group=>group.nodeType==='COST_GROUP').map(group=>({
    key:group.key,code:group.code,label:bases.length>1?`${basis.code} · ${group.label}`:group.label,variance:group.varianceAmount,
    current:group.currentAmount,previous:group.comparisonAmount,
    parts:(group.children??[]).filter(part=>part.nodeType==='NATURE').map(part=>({
      key:part.key,label:part.label,current:part.currentAmount,previous:part.comparisonAmount,variance:part.varianceAmount,
    })),
  })));
  return {state:'available' as const,label:analysis.comparisonLabel,current:root.currentAmount,previous:root.comparisonAmount,variance:root.varianceAmount,variancePercent:root.variancePercent,variancePercentStatus:root.variancePercentStatus,unexplained,explained,unevaluated,groups,waterfall:buildWaterfall(root.comparisonAmount,root.currentAmount,groups.map(({key,label,variance})=>({key,label,variance})),groups.length)};
}
