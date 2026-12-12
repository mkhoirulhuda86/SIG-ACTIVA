import { Prisma } from '@prisma/client';
import type { verifyDesktopCostPackage } from '../../cost-structure/agent/compact-engine';
import { buildFinalizedMonthlySnapshot } from './snapshot';
import type { PersistedPeriod, PersistedResult } from './types';

type Verified = ReturnType<typeof verifyDesktopCostPackage>;
type Caption = { code: string; name: string; displayOrder: number };
type ApprovedLineage = {
  expectedDigest: string; companyId: number; periodId: number; runId: number; uploadId: number;
  companyCode: '2000' | '7000'; fiscalYear: number; fiscalPeriod: number; status: string; uploadIsActiveVersion: boolean;
};
type Master = { groups: ReadonlyMap<number, Caption>; natures: ReadonlyMap<number, Caption>; glCodes: ReadonlyMap<number, string>; glLabels?: ReadonlyMap<string, string> };

/** Same finalized-period and independent workbook controls as the legacy Engine 2 repository.
 * The caller must load ApprovalLineage and Master from the trusted period/active-run records,
 * never from the agent request. Staging candidates cannot masquerade as finalized results.
 */
export function projectDesktopCostToFluctuation(packet: Verified, lineage: ApprovedLineage, master: Master) {
  if (lineage.status !== 'FINALIZED') return null;
  const d = packet.body;
  if (packet.digest !== lineage.expectedDigest || !lineage.uploadIsActiveVersion ||
      d.scope.companyCode !== lineage.companyCode || d.scope.fiscalYear !== lineage.fiscalYear ||
      d.scope.fiscalPeriod !== lineage.fiscalPeriod) throw new Error('Compact package does not match active finalized lineage.');
  if (d.scope.companyCode === '7000' && !d.auditRows.some(row => row.source === 'AUDIT_DERIV')) {
    throw new Error('New Company 7000 snapshots require explicit DERIV audit evidence.');
  }
  const results: PersistedResult[] = [
    {costGroupId:null,natureId:null,resultCode:'TOTAL_COMPANY',resultType:'TOTAL',amount:new Prisma.Decimal(d.companyTotal),costGroup:null,nature:null},
  ];
  for (const gt of d.groupTotals) {
    const matches = [...master.groups.entries()].filter(([,g]) => g.code === gt.group);
    if (matches.length !== 1) throw new Error('Compact group missing from mapped master.');
    results.push({costGroupId:matches[0][0],natureId:null,resultCode:`TOTAL_${gt.group}`,resultType:'TOTAL',
      amount:new Prisma.Decimal(gt.amount),costGroup:matches[0][1],nature:null});
  }
  for (const n of d.natureTotals) {
    const nature = master.natures.get(n.natureId), group = master.groups.get(n.costGroupId);
    if (!nature || nature.code !== n.natureCode || !group || group.code !== n.groupCode) {
      throw new Error('Compact nature missing from mapped master.');
    }
    results.push({costGroupId:n.costGroupId,natureId:n.natureId,resultCode:n.natureCode,resultType:'NATURE',
      amount:new Prisma.Decimal(n.amount),costGroup:group,nature});
  }
  if (d.detail.some(row => row.coaId !== null && master.glCodes.get(row.coaId) !== row.gl)) {
    throw new Error('Compact G/L does not match the mapped master.');
  }
  const input: PersistedPeriod = {
    id:lineage.periodId,companyId:lineage.companyId,companyCode:lineage.companyCode,
    fiscalYear:lineage.fiscalYear,fiscalPeriod:lineage.fiscalPeriod,
    status:lineage.status,activeCalculationRunId:lineage.runId,
    activeRun:{
      id:lineage.runId,periodId:lineage.periodId,uploadId:lineage.uploadId,
      uploadIsActiveVersion:lineage.uploadIsActiveVersion,status:'SUCCESS',isActive:true,ruleSetVersion:d.engine,results,
      actualLines:d.detail.map(x=>({costGroupId:x.costGroupId,natureId:x.natureId,coaId:x.coaId,lineType:x.kind,
        finalAmount:new Prisma.Decimal(x.finalAmount),ruleCode:x.rule,coa:x.gl===null?null:{coaCode:x.gl,coaDescription:master.glLabels?.get(x.gl)??null}})),
      sourceRows:d.auditRows.map((x,i)=>({id:i+1,uploadId:lineage.uploadId,logicalSourceCode:x.source,
        sourceRowNumber:x.rowNumber,rawDataJson:{AUDIT_LABEL:x.label,AUDIT_VALUE:x.value}})),
    },
  };
  return buildFinalizedMonthlySnapshot(input);
}
