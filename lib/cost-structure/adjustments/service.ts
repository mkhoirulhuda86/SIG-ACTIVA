import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { impactFromTarget, type AdjustmentDraft } from './input';
import { lockAdjustmentPeriod } from './period-lock';

export class AdjustmentError extends Error {
  constructor(message:string,readonly status=409){super(message);}
}

const periodSelect={id:true,companyId:true,fiscalYear:true,fiscalPeriod:true,status:true,activeCalculationRunId:true,
  company:{select:{companyCode:true}},uploads:{where:{isActiveVersion:true},select:{id:true},take:1}} as const;
const rowInclude={costGroup:{select:{id:true,code:true,name:true,companyId:true,active:true}},
  nature:{select:{name:true,costGroupId:true,calculationType:true,active:true}},coa:{select:{coaCode:true,active:true}}} as const;

export async function listPeriodAdjustments(periodId:number){
  const period=await prisma.costPeriod.findUnique({where:{id:periodId},select:periodSelect});
  if(!period)throw new AdjustmentError('Periode tidak ditemukan.',404);
  const [categories,rows]=await Promise.all([
    prisma.costGroup.findMany({where:{companyId:period.companyId,active:true,code:{in:['HPP','ADUM','PASAR']}},
      orderBy:{displayOrder:'asc'},select:{id:true,code:true,name:true,
        natures:{where:{active:true,calculationType:'MAPPED'},orderBy:{displayOrder:'asc'},select:{id:true,name:true}}}}),
    prisma.costAdjustment.findMany({where:{periodId},include:rowInclude,orderBy:{id:'desc'},take:100}),
  ]);
  return {period:{companyCode:period.company.companyCode,fiscalYear:period.fiscalYear,fiscalPeriod:period.fiscalPeriod,
      locked:period.status==='FINALIZED',hasUpload:!!period.uploads[0]},categories:categories.filter(c=>c.natures.length>0),
    rows:rows.map(a=>({id:a.id,category:a.costGroup.name,nature:a.nature.name,viaHpp:a.impactKind==='HPP_BASIS_AND_NATURE',
      status:a.status,waitingForSource:a.status==='APPROVED'&&a.uploadId===null&&a.reviewedAt!==null,isCurrent:a.uploadId===null||a.uploadId===period.uploads[0]?.id,coaCode:a.coa?.coaCode??null,
      amount:a.amount.toFixed(2),reason:a.reason,reference:a.reference,createdById:a.createdById,
      createdAt:a.createdAt.toISOString(),reviewedAt:a.reviewedAt?.toISOString()??null}))};
}
async function context(tx:Prisma.TransactionClient,periodId:number){
  await lockAdjustmentPeriod(tx,periodId);
  const p=await tx.costPeriod.findUnique({where:{id:periodId},select:periodSelect});
  if(!p)throw new AdjustmentError('Periode tidak ditemukan.',404);
  if(p.status==='FINALIZED')throw new AdjustmentError('Periode sudah final. Buka kembali lewat prosedur yang berlaku.');
  if(await tx.costCalculationRun.findFirst({where:{periodId,status:'RUNNING'},select:{id:true}}))throw new AdjustmentError('Kalkulasi sedang berjalan. Coba setelah selesai.');
  return {...p,uploadId:p.uploads[0]?.id??null};
}
async function invalidateAdjustmentRun(tx:Prisma.TransactionClient,p:Awaited<ReturnType<typeof context>>){
  if(!p.activeCalculationRunId)return;
  await tx.costCalculationRun.updateMany({where:{id:p.activeCalculationRunId,periodId:p.id,isActive:true},data:{isActive:false}});
  await tx.costPeriod.update({where:{id:p.id},data:{activeCalculationRunId:null,
    ...(['CALCULATED','COST_STRUCTURE_RECONCILED'].includes(p.status)?{status:'SOURCE_RECONCILED' as const}:{})}});
}
export async function createPeriodAdjustment(periodId:number,actor:number,draft:AdjustmentDraft){
  return prisma.$transaction(async tx=>{
    const p=await context(tx,periodId);
    const target=await tx.costNature.findFirst({where:{id:draft.natureId,costGroupId:draft.groupId,active:true,
      costGroup:{companyId:p.companyId,active:true}},include:{costGroup:true}});
    const effect=target?impactFromTarget(p.company.companyCode,target.costGroup.code,target.calculationType):null;
    if(!target||!effect)throw new AdjustmentError('Subgrup ini tidak aktif atau tidak termasuk kategori dan company yang dipilih.',422);
    const coa=draft.coaCode?await tx.costCoa.findFirst({where:{coaCode:draft.coaCode,active:true},select:{id:true}}):null;
    if(draft.coaCode&&!coa)throw new AdjustmentError('Akun GL tidak ditemukan atau tidak aktif.',422);
    if(coa&&p.uploadId){
      const [present,mapping]=await Promise.all([
        tx.costSourceRow.findFirst({where:{uploadId:p.uploadId,OR:[{coaId:coa.id},{coaCodeRaw:draft.coaCode}]},select:{id:true}}),
        tx.costCoaMapping.findFirst({where:{companyId:p.companyId,coaId:coa.id,active:true},select:{id:true}}),
      ]);
      if(!present&&!mapping)throw new AdjustmentError('Akun GL belum ada pada upload atau pemetaan company ini.',422);
    }
    const base={periodId,uploadId:p.uploadId,costGroupId:target.costGroupId,natureId:target.id,coaId:coa?.id??null,
      amount:new Prisma.Decimal(draft.amount),reason:draft.reason,reference:draft.reference,createdById:actor,impactKind:effect};
    const same=await tx.costAdjustment.findFirst({where:{...base,status:{in:['DRAFT','APPROVED']}},select:{id:true,status:true}});
    const canRecalculate=!!p.uploadId&&['SOURCE_RECONCILED','CALCULATED','COST_STRUCTURE_RECONCILED'].includes(p.status);
    if(same?.status==='APPROVED')return {...same,shouldRecalculate:canRecalculate&&!p.activeCalculationRunId};
    const accepted={status:'APPROVED',reviewedById:actor,reviewedAt:new Date()};
    const adjustment=same
      ?await tx.costAdjustment.update({where:{id:same.id},data:accepted,select:{id:true,status:true}})
      :await tx.costAdjustment.create({data:{...base,...accepted},select:{id:true,status:true}});
    await invalidateAdjustmentRun(tx,p);
    await tx.costAuditLog.create({data:{userId:actor,periodId,action:'SAVE_COST_ADJUSTMENT',entityType:'CostAdjustment',
      entityId:String(adjustment.id),newValueJson:{status:'APPROVED',uploadId:p.uploadId,costGroupId:target.costGroupId,
        natureId:target.id,amount:draft.amount,reason:draft.reason,reference:draft.reference,impactKind:effect}}});
    return {...adjustment,shouldRecalculate:canRecalculate};
  });
}
export async function reviewPeriodAdjustment(periodId:number,adjustmentId:number,actor:number,action:'approve'|'cancel',canReview:boolean){
  return prisma.$transaction(async tx=>{
    const p=await context(tx,periodId);
    const a=await tx.costAdjustment.findFirst({where:{id:adjustmentId,periodId},include:rowInclude});
    if(!a||a.status!=='DRAFT')throw new AdjustmentError('Draft tidak ditemukan atau sudah diproses.');
    if(action==='approve'){
      if(!canReview&&a.createdById!==actor)throw new AdjustmentError('Draft hanya dapat diterapkan oleh pembuatnya atau petugas yang berwenang.',403);
      if(a.uploadId!==p.uploadId)throw new AdjustmentError('Versi upload sudah berubah. Buat penyesuaian baru untuk versi aktif.');
      if(!a.costGroup.active||a.costGroup.companyId!==p.companyId||!a.nature.active||a.nature.costGroupId!==a.costGroupId||a.coa?.active===false||
        impactFromTarget(p.company.companyCode,a.costGroup.code,a.nature.calculationType)!==a.impactKind)
        throw new AdjustmentError('Kategori, subgrup, atau akun sudah berubah. Buat penyesuaian baru.');
    }else if(!canReview&&a.createdById!==actor)throw new AdjustmentError('Draft hanya dapat dibatalkan pembuat atau reviewer.',403);
    const status=action==='approve'?'APPROVED':'CANCELLED';
    if(action==='approve')await invalidateAdjustmentRun(tx,p);
    await tx.costAdjustment.update({where:{id:a.id},data:{status,reviewedById:actor,reviewedAt:new Date()}});
    await tx.costAuditLog.create({data:{userId:actor,periodId,action:action==='approve'?'APPROVE_COST_ADJUSTMENT':'CANCEL_COST_ADJUSTMENT',
      entityType:'CostAdjustment',entityId:String(a.id),oldValueJson:{status:a.status},
      newValueJson:{status,previousRunId:p.activeCalculationRunId,requireRecalculation:action==='approve'}}});
    return {id:a.id,status,shouldRecalculate:action==='approve'&&!!p.uploadId&&['SOURCE_RECONCILED','CALCULATED','COST_STRUCTURE_RECONCILED'].includes(p.status)};
  });
}
