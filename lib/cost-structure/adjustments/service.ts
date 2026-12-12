import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { impactFromTarget, isCoalAdjustmentTarget, type AdjustmentDraft } from './input';
import { matchesNettedCoalReference, VERIFIED_TB7000_R1_SHA256 } from './coal-reference';
import { lockAdjustmentPeriod } from './period-lock';

export class AdjustmentError extends Error {
  constructor(message:string,readonly status=409){super(message);}
}

const periodSelect={id:true,companyId:true,fiscalYear:true,fiscalPeriod:true,status:true,activeCalculationRunId:true,
  company:{select:{companyCode:true}},uploads:{where:{isActiveVersion:true},select:{id:true,fileHashSha256:true},take:1}} as const;
const rowInclude={costGroup:{select:{id:true,code:true,name:true,companyId:true,active:true}},
  nature:{select:{name:true,costGroupId:true,calculationType:true,code:true,ruleCode:true,active:true}},coa:{select:{coaCode:true,active:true}}} as const;

async function hasNettedCoalReference(db:Pick<Prisma.TransactionClient,'costSourceRow'>, upload:{id:number;fileHashSha256:string}|undefined){
  if(!upload)return false;
  if(upload.fileHashSha256===VERIFIED_TB7000_R1_SHA256)return true;
  const rows=await db.costSourceRow.findMany({where:{uploadId:upload.id,logicalSourceCode:'AUDIT_GHOPO',
    originalSheetName:{equals:'GHoPO',mode:'insensitive'},sourceRowNumber:{lte:100}},select:{rawDataJson:true}});
  const values=new Map<string,string[]>();
  for(const {rawDataJson:raw} of rows){
    if(!raw||typeof raw!=='object'||Array.isArray(raw))continue;
    const label=String(raw.COLUMN_1??'').trim().toUpperCase().replace(/\s+/g,' ');
    if((label!=='BATU BARA'&&label!=='BATU BARA INBOUND')||typeof raw.COLUMN_2!=='string')continue;
    values.set(label,[...(values.get(label)??[]),raw.COLUMN_2]);
  }
  const amount=(label:string)=>{
    const v=values.get(label);
    return v?.length===1&&/^-?\d+(?:\.\d+)?$/.test(v[0])?
      new Prisma.Decimal(v[0]).times(1000).toFixed(2,Prisma.Decimal.ROUND_HALF_UP):undefined;
  };
  return matchesNettedCoalReference(amount('BATU BARA'),amount('BATU BARA INBOUND'));
}
export async function listPeriodAdjustments(periodId:number){
  const period=await prisma.costPeriod.findUnique({where:{id:periodId},select:periodSelect});
  if(!period)throw new AdjustmentError('Periode tidak ditemukan.',404);
  const [categories,rows]=await Promise.all([
    prisma.costGroup.findMany({where:{companyId:period.companyId,active:true,code:{in:['HPP','ADUM','PASAR']}},
      orderBy:{displayOrder:'asc'},select:{id:true,code:true,name:true,
        natures:{where:{active:true},orderBy:{displayOrder:'asc'},select:{id:true,name:true,code:true,calculationType:true,ruleCode:true}}}}),
    prisma.costAdjustment.findMany({where:{periodId},include:rowInclude,orderBy:{id:'desc'},take:100}),
  ]);
  const companyCode=period.company.companyCode;
  const activeUpload=period.uploads[0];
  const coalAlreadyIncluded=companyCode==='7000'&&await hasNettedCoalReference(prisma,activeUpload);
  const choices=categories.map(c=>({...c,natures:c.natures.flatMap(n=>{
    const coal=isCoalAdjustmentTarget(companyCode,c.code,n.calculationType,n.code,n.ruleCode);
    if(!impactFromTarget(companyCode,c.code,n.calculationType,n.code,n.ruleCode))return [];
    return [{id:n.id,name:n.name,coal,disabled:coal&&(!activeUpload||coalAlreadyIncluded)}];
  })})).filter(c=>c.natures.length>0);
  return {period:{companyCode,fiscalYear:period.fiscalYear,fiscalPeriod:period.fiscalPeriod,
      locked:period.status==='FINALIZED',hasUpload:!!activeUpload,activeUploadId:activeUpload?.id??null,coalAlreadyIncluded},categories:choices,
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
    const effect=target?impactFromTarget(p.company.companyCode,target.costGroup.code,target.calculationType,target.code,target.ruleCode):null;
    if(!target||!effect)throw new AdjustmentError('Subgrup ini tidak aktif atau tidak termasuk kategori dan company yang dipilih.',422);
    const coal=isCoalAdjustmentTarget(p.company.companyCode,target.costGroup.code,target.calculationType,target.code,target.ruleCode);
    if(coal){
      if(await hasNettedCoalReference(tx,p.uploads[0]))throw new AdjustmentError('Workbook R1 sudah memuat koreksi batubara. Jangan dikurangi lagi.',422);
      if(!p.uploadId||draft.coalSourceUploadId!==p.uploadId)throw new AdjustmentError('Konfirmasi dulu bahwa koreksi batubara belum masuk pada sumber aktif.',422);
    }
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
    const {createdById,...sameSource}=base;
    const same=await tx.costAdjustment.findFirst({where:{...sameSource,...(coal?{}:{createdById}),status:{in:['DRAFT','APPROVED']}},select:{id:true,status:true}});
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
      if(isCoalAdjustmentTarget(p.company.companyCode,a.costGroup.code,a.nature.calculationType,a.nature.code,a.nature.ruleCode))
        throw new AdjustmentError('Simpan koreksi batubara dari form dengan konfirmasi sumber aktif.',422);
      if(!a.costGroup.active||a.costGroup.companyId!==p.companyId||!a.nature.active||a.nature.costGroupId!==a.costGroupId||a.coa?.active===false||
        impactFromTarget(p.company.companyCode,a.costGroup.code,a.nature.calculationType,a.nature.code,a.nature.ruleCode)!==a.impactKind)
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
