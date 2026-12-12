import type { Prisma } from '@prisma/client';
import type { DesktopMaster } from './desktop-workbook';
import type { TbJobScope } from './tb-protocol';

type MasterDb = Pick<Prisma.TransactionClient,'costPeriod'|'costCoa'|'costCoaMapping'>;
export async function loadDesktopMaster(db: MasterDb, scope: TbJobScope):Promise<DesktopMaster | null>{
  const p=await db.costPeriod.findFirst({where:{
    fiscalYear:scope.fiscalYear,fiscalPeriod:scope.fiscalPeriod,company:{companyCode:scope.companyCode,active:true},
  },include:{company:{include:{groups:{where:{active:true},include:{natures:{where:{active:true},orderBy:{id:'asc'}}},orderBy:{id:'asc'}}}},
    uploads:{where:{isActiveVersion:true},select:{id:true},take:1},
    adjustments:{where:{status:'APPROVED'},include:{costGroup:true,nature:true},orderBy:{id:'asc'}}}});
  if(!p)return null; // A closed period may be compared, never replaced by this read.
  const mappings=await db.costCoaMapping.findMany({where:{companyId:p.companyId,active:true,validFrom:{lte:p.periodStart},OR:[{validTo:null},{validTo:{gte:p.periodStart}}]},
    include:{costGroup:true,nature:true},orderBy:{id:'asc'}});
  if(!mappings.length)return null;
  const adjustmentRows=p.adjustments.filter(x=>x.uploadId===null||x.uploadId===p.uploads[0]?.id);
  // Include the active code directory for source and independent support G/Ls, not source movements.
  const coas=await db.costCoa.findMany({where:{active:true},select:{id:true,coaCode:true},orderBy:{id:'asc'},take:20_001});
  if(!coas.length||coas.length>20_000)return null;
  return {scope,revision:p.id,coaDirectory:coas.map(x=>({id:x.id,code:x.coaCode})),
    mappings:mappings.map(x=>({id:x.id,sourceLogicalCode:x.sourceLogicalCode,coaId:x.coaId,mappingAction:x.mappingAction,
      costGroupId:x.costGroupId,natureId:x.natureId,groupCode:x.costGroup?.code??null,natureCode:x.nature?.code??null,
      targetActive:Boolean(x.costGroup?.active&&x.nature?.active&&x.costGroup.companyId===p.companyId&&x.nature.costGroupId===x.costGroupId),
      natureCalculationType:x.nature?.calculationType??null})),
    natures:p.company.groups.flatMap(g=>g.code==='HPP'||g.code==='ADUM'||g.code==='PASAR'?g.natures.map(n=>({
      costGroupId:g.id,natureId:n.id,groupCode:g.code as 'HPP'|'ADUM'|'PASAR',natureCode:n.code,natureLabel:n.name,groupLabel:g.name,calculationType:n.calculationType,ruleCode:n.ruleCode,active:n.active,
    })):[]),
    adjustments:adjustmentRows.map(a=>({adjustmentId:a.id,impactKind:a.impactKind as 'NATURE'|'HPP_BASIS_AND_NATURE',costGroupId:a.costGroupId,
      groupCode:a.costGroup.code,natureId:a.natureId,natureCode:a.nature.code,coaId:a.coaId,amount:a.amount.toString(),reason:a.reason,reference:a.reference,
      targetActive:a.costGroup.active&&a.nature.active&&a.costGroup.companyId===p.companyId&&a.nature.costGroupId===a.costGroupId,
      natureCalculationType:a.nature.calculationType})),
  };
}
