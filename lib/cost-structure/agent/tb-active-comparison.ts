import type { Prisma } from '@prisma/client';
import {compareExistingTb,type TbComparableLine} from './tb-existing-comparison';

type Comparable = Omit<TbComparableLine,'sourceAmount'> & {sourceAmount:string|null};
type Db = Pick<Prisma.TransactionClient,'costPeriod'|'costActualLine'>;
export async function compareTbToActive(db:Db,periodId:number,next:readonly Comparable[]){
 const period=await db.costPeriod.findUnique({where:{id:periodId},select:{status:true,activeCalculationRunId:true,
   activeCalculationRun:{select:{status:true,uploadId:true,isActive:true,periodId:true}},
   uploads:{where:{isActiveVersion:true},select:{id:true},take:2}}});
 const blocked={disposition:'UNVERIFIED' as const,changedKeys:0,sample:[]};
 if(!period)return {...blocked,runId:null,uploadId:null,locked:true};
 const runId=period.activeCalculationRunId,active=period.activeCalculationRun;
 const uploadId=period.uploads[0]?.id??null;
 const base={runId,uploadId,locked:period.status==='FINALIZED'};
 const candidate=next.map(x=>({...x,sourceAmount:x.sourceAmount??'0'}));
 if(!runId&&!uploadId&&period.status==='NOT_STARTED')return {...base,...compareExistingTb(null,candidate)};
 if(!runId||!active?.isActive||active.status!=='SUCCESS'||active.periodId!==periodId||
    period.uploads.length!==1||active.uploadId!==uploadId)return {...base,...blocked};
 const old=await db.costActualLine.findMany({where:{calculationRunId:runId,periodId},take:20_001,
   select:{costGroupId:true,natureId:true,coaId:true,sourceAmount:true,adjustmentAmount:true,finalAmount:true}});
 if(old.length>20_000)return {...base,...blocked};
 return {...base,...compareExistingTb(old.map(x=>({...x,sourceAmount:x.sourceAmount?.toString()??'0',
   adjustmentAmount:x.adjustmentAmount.toString(),finalAmount:x.finalAmount.toString()})),candidate)};
}
