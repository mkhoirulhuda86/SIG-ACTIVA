import type { Prisma } from '@prisma/client';
import type { DesktopMaster } from './desktop-workbook';
import type { TbJobScope } from './tb-protocol';
import { isTb2000JanuaryStageArmed } from './tb-staging-database';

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
  const directory=coas.map(x=>({id:x.id,code:x.coaCode}));
  if(scope.companyCode==='2000'&&scope.fiscalYear===2026&&scope.fiscalPeriod===1&&
     isTb2000JanuaryStageArmed(process.env)){
    // Keep July–December and existing review hashes stable. New code-only
    // reference records are inactive; only this isolated January snapshot
    // can include them, and only when the Stage role may read them.
    const existing=new Set(directory.map(c=>c.id));
    const snapshot=mappings.filter(m=>m.note==='Stage TB2000 January approved mapping snapshot');
    if(snapshot.length!==195||snapshot.length!==mappings.length)return null;
    const missing=[...new Set(snapshot.filter(m=>!existing.has(m.coaId)).map(m=>m.coaId))];
    if(missing.length!==9||directory.length+missing.length>20_000)return null;
    const scoped=await db.costCoa.findMany({where:{id:{in:missing},active:false,accountGroup:null},
      select:{id:true,coaCode:true,coaDescription:true},orderBy:{id:'asc'}});
    if(scoped.length!==missing.length||scoped.some(c=>c.coaCode!==c.coaDescription))return null;
    directory.push(...scoped.map(c=>({id:c.id,code:c.coaCode})));
    directory.sort((a,b)=>a.id-b.id);
  }
  return {scope,revision:p.id,coaDirectory:directory,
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
