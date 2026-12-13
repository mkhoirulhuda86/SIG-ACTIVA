import {readTb7000ScopedCoal,type ScopedCoalReceipt} from './tb7000-scoped-rendered';
import {readTb7000VerifiedNoGiCoal} from './tb7000-no-gi-rendered';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { readNative7000CoalBasis } from './native-7000-coal-basis';
import { buildCompany7000Input, type AdapterMapping } from '../calculations/company-7000-source-adapter-desktop';
import type { Company7000NatureTarget, ResolvedAdjustment, ResolvedSourceLine } from '../calculations/types';
import { assertContributingSupportCoasResolved, deriveCompany2000Support, parseCompany2000Derivative, parseCompany2000Rincian, sumSupportByCoa } from '../calculations/company-2000-si-adapter-desktop';
import { applyCompany2000HistoricalSourcePolicy, evaluateCompany2000HistoricalSupport } from '../reconciliation/company-2000-source-control-policy';
import { nativeAdib2000CostControl } from '../reconciliation/company-2000-native-adib';
import { reconcileCcGroup } from '../reconciliation/reconcile-cc-group';
import { classifySourceRow } from '../reconciliation/source-control-registry';
import { parseWorkbook } from '../parsers/workbook-desktop';
import { computeDesktopCostPackage, verifyDesktopCostPackage, type CompactAuditRow, type ResolvedEngineInput } from './compact-engine';
import { parseTbJobScope, type TbJobScope } from './tb-protocol';
import { matchesNativeTbFiscalScope } from './tb-workbook-period';
import { normalizeWorkbookAuditValue } from './workbook-audit-value';

export type DesktopMaster = {
  scope: TbJobScope; revision: number;
  coaDirectory: Array<{ id:number;code:string }>;
  mappings: AdapterMapping[];
  natures: Array<Company7000NatureTarget & {natureLabel?:string;groupLabel?:string}>;
  adjustments: Array<Omit<ResolvedAdjustment,'amount'> & {amount:string}>;
};
export const sha = (x: Uint8Array|string) => createHash('sha256').update(x).digest('hex');
const canonical=(x:unknown):string=>{
  if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';
  if(x&&typeof x==='object')return '{'+Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)
    .map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(x);
};
export function desktopMasterHashes(master: DesktopMaster) {
  return {
    mappingSha256:sha(canonical({scope:master.scope,revision:master.revision,
      coaDirectory:master.coaDirectory,mappings:master.mappings,natures:master.natures})),
    adjustmentSha256:sha(canonical(master.adjustments)),
  };
}

export async function resolveLocalTbWorkbook(bytes:Uint8Array, master:DesktopMaster, nativeAdib2000=false,noGi?:{form:unknown;receipt:unknown},scopedCoal?:ScopedCoalReceipt) {
  const scope=parseTbJobScope(master.scope);
  if (!scope || !Number.isSafeInteger(master.revision) || master.revision<1 ||
      !master.mappings.length || !master.coaDirectory.length) throw new Error('Mapping pack is missing or invalid.');
  if (bytes.length>50*1024*1024 || bytes[0]!==80 || bytes[1]!==75 ||
      !matchesNativeTbFiscalScope(bytes,scope)) throw new Error('SAP workbook fiscal header does not match the job.');
  if(nativeAdib2000&&scope.companyCode!=='2000')throw new Error('Native Adib profile requires company 2000.');
  if(noGi&&scope.companyCode!=='7000')throw new Error('No-GI preview proof requires company 7000.');
  if(scopedCoal&&(noGi||scope.companyCode!=='7000'||scopedCoal.scope.fiscalYear!==scope.fiscalYear||scopedCoal.scope.fiscalPeriod!==scope.fiscalPeriod))throw new Error('Scoped native DMO requires exclusive TB 7000 evidence.');
  const verifiedScopedCoal=scopedCoal?readTb7000ScopedCoal(XLSX.read(bytes,{type:'buffer',cellFormula:true,cellDates:true}),scopedCoal):undefined;
  const verifiedNoGiCoal=noGi?readTb7000VerifiedNoGiCoal(XLSX.read(bytes,{type:'buffer',cellFormula:true}),scope,noGi.form,noGi.receipt):undefined;
  const parsed=await parseWorkbook(bytes,scope.companyCode,{
    final7000FormulaReferences:true,
    ...(nativeAdib2000?{profile:'NATIVE_ADIB_2000'} as const:{}),
    fiscalScope7000:{fiscalPeriod:scope.fiscalPeriod,fiscalYear:scope.fiscalYear},
  });
  const blocking=parsed.issues.filter(x=>x.severity==='ERROR');
  if (blocking.length) {
    const scopeFailures=blocking.filter(x=>x.issueCode==='CC_SOURCE_WRONG_PERIOD'||x.issueCode==='CC_SOURCE_PERIOD_UNVERIFIED');
    throw new Error('Workbook source validation: '+(scopeFailures.length
      ? scopeFailures.map(x=>x.message).join(' / ')
      : blocking.map(x=>x.issueCode).join(', ')));
  }
  const coaByCode=new Map(master.coaDirectory.map(x=>[x.code,x.id]));
  const rows=parsed.rows.map((r,i)=>({...r,id:i+1,uploadId:master.revision,uploadVersion:master.revision,
    coaId:r.coaCodeRaw ? coaByCode.get(r.coaCodeRaw)??null : null,coaCode:r.coaCodeRaw,description:r.descriptionRaw,
    amount:r.amount===null?null:new Prisma.Decimal(r.amount),rawData:r.rawDataJson}));
  const supportRows=rows.map(r=>({id:r.id,logicalSourceCode:r.logicalSourceCode,sourceRowNumber:r.sourceRowNumber,rawData:r.rawData}));
  const excludedNative=nativeAdib2000?nativeAdib2000CostControl(parsed.rows):new Set();
  const historical=scope.companyCode==='2000'&&!nativeAdib2000 ? evaluateCompany2000HistoricalSupport(supportRows) : null;
  const sources=scope.companyCode==='7000' ? ['CC_PROD','CC_ADUM','CC_PASAR','CC_WHRPG'] : ['CC_ADUM','CC_PASAR'];
  if(!nativeAdib2000)for(const code of sources) {
    const cc=reconcileCcGroup(parsed.rows.filter(r=>r.logicalSourceCode===code));
    const checked=applyCompany2000HistoricalSourcePolicy(scope.companyCode,code,cc,historical);
    if(checked.result.status!=='RECONCILED') throw new Error('Source reconciliation not ready: '+code+' '+checked.result.status);
  }
  const adjustments=master.adjustments.map(a=>({...a,amount:new Prisma.Decimal(a.amount)}));
  let resolved:ResolvedEngineInput;
  if(scope.companyCode==='7000') {
    const input=buildCompany7000Input({companyCode:'7000',fiscalPeriod:scope.fiscalPeriod,verifiedNoGiCoal,verifiedScopedCoal,rows,mappings:master.mappings,natures:master.natures});
    const native=scopedCoal?undefined:readNative7000CoalBasis(XLSX.read(bytes,{type:'buffer',cellFormula:true}),scope,input.formulaDependencies.coalComponents);
    if(verifiedScopedCoal?.deducted.isPositive())input.formulaDependencies.nativeCoalBasis={
      amount:verifiedScopedCoal.deducted.neg(),logicalSourceCode:'COAL',
      sourceRowIds:[...new Set(input.formulaDependencies.coalComponents.flatMap(x=>x.sourceRowIds))],
      sourceReference:{basisCell:'GHoPO!L6',proofCell:'Batu bara!D30',inputSource:'DMO_SAP_SOURCE',
        reason:'KOB1 same-period authorized mitigation in native HPP'}
    };
    else if(native)input.formulaDependencies.nativeCoalBasis=native;
    resolved={companyCode:'7000',input:{...input,adjustments}};
  } else {
    const candidates=rows.filter((r,i)=>sources.includes(r.logicalSourceCode)&&!excludedNative.has(parsed.rows[i])&&classifySourceRow(parsed.rows[i]).kind==='DETAIL');
    const rincian=parseCompany2000Rincian(supportRows),derivative=parseCompany2000Derivative(supportRows);
    const rawByGroup={ADUM:sumSupportByCoa(candidates.filter(r=>r.logicalSourceCode==='CC_ADUM').map(mapRaw)),
      PASAR:sumSupportByCoa(candidates.filter(r=>r.logicalSourceCode==='CC_PASAR').map(mapRaw))};
    const support=deriveCompany2000Support({rincian,derivative,rawByGroup});
    assertContributingSupportCoasResolved(support.contributingCoaCodes,coaByCode.keys());
    const byKey=new Map<string,AdapterMapping[]>();
    for(const m of master.mappings){
      const k=m.sourceLogicalCode+':'+m.coaId;
      const a=byKey.get(k)??[];a.push(m);byKey.set(k,a);
    }
    const applicable=(code:string,id:number|null)=>id===null?[]:byKey.get(code+':'+id)??[];
    const excluded=(source:string,gl:string)=>applicable(source,coaByCode.get(gl)??null)[0]?.mappingAction==='EXCLUDE';
    const analytical={...support.controls};
    for(const group of ['ADUM','PASAR'] as const) for(const item of rincian[group]){
      if(excluded('CC_'+group,item.coaCode)){
        if(group==='ADUM')analytical.rincianAdumTotal=analytical.rincianAdumTotal.sub(item.amount);
        else analytical.rincianPasarTotal=analytical.rincianPasarTotal.sub(item.amount);
      }
    }
    analytical.derivativeSiTotal=derivative.details.reduce((a,item)=>excluded('CC_PASAR',item.coaCode)?a:a.add(item.amount),new Prisma.Decimal(0));
    function mapRaw(row:typeof candidates[number]){
      return {sourceRowId:row.id,sourceRowNumber:row.sourceRowNumber,coaCode:row.coaCode??'',amount:row.amount??new Prisma.Decimal(0)};
    }
    function line(item: ReturnType<typeof mapRaw>, code:string, mappingSource=code, ruleCode?:string): ResolvedSourceLine {
      const coaId=coaByCode.get(item.coaCode)??null;
      const mappings=applicable(mappingSource,coaId),m=mappings[0];
      if(coaId===null&&!item.amount.isZero()) throw new Error('Source G/L is absent from the pinned chart of accounts.');
      return { ...item,uploadId:master.revision,uploadVersion:master.revision,logicalSourceCode:code,coaId,
        disposition:!m?'UNMAPPED':m.mappingAction==='EXCLUDE'?'EXCLUDED':m.mappingAction==='RECLASS'?'RECLASSIFIED':'MAPPED',
        applicableMappingCount:mappings.length,mappingId:m?.id,mappingAction:m?.mappingAction,costGroupId:m?.costGroupId??undefined,
        groupCode:m?.groupCode??undefined,natureId:m?.natureId??undefined,natureCode:m?.natureCode??undefined,
        targetActive:m?.targetActive??false,natureCalculationType:m?.natureCalculationType??undefined,ruleCode };
    }
    const lines=candidates.map(r=>line(mapRaw(r),r.logicalSourceCode));
    for(const x of support.rincianDeltas) if(!excluded('CC_'+x.groupCode,x.coaCode)){
      lines.push({...line(x,'AUDIT_RINCIAN','CC_'+x.groupCode,'RINCIAN_DELTA_'+x.groupCode),
        sourceReference:{rincianAmount:x.amount.add(x.rawAmount).toString(),ccAmount:x.rawAmount.toString()}});
    }
    for(const x of support.derivativeDetails) if(!excluded('CC_PASAR',x.coaCode))
      lines.push(line({...x,amount:x.amount.negated()},'AUDIT_CC_DRV','CC_PASAR','CC_DRV_DERIVATIVE_OFFSET'));
    resolved={companyCode:'2000',input:{sourceLines:lines,adjustments,supportControl:analytical}};
  }
  const audits=parsed.rows.flatMap((r):CompactAuditRow[]=>{
    if(!['AUDIT_SI','AUDIT_GHOPO','AUDIT_DERIV'].includes(r.logicalSourceCode))return [];
    const raw=r.rawDataJson,label=raw.AUDIT_LABEL??raw.COLUMN_1,v='AUDIT_VALUE' in raw?raw.AUDIT_VALUE:raw.COLUMN_2;
    return label?.trim()?[{source:r.logicalSourceCode as CompactAuditRow['source'],rowNumber:r.sourceRowNumber,
      label,value:normalizeWorkbookAuditValue(v)}]:[];
  });
  for(const code of scope.companyCode==='2000'?['AUDIT_SI']:['AUDIT_GHOPO','AUDIT_DERIV'])
    if(!audits.some(x=>x.source===code))throw new Error('Missing independent workbook audit source '+code);
  const identity={scope,sourceSha256:sha(bytes),...desktopMasterHashes(master)};
  return {identity,resolved,audits};
}

export async function calculateLocalTbWorkbook(bytes:Uint8Array,master:DesktopMaster,nativeAdib2000=false,noGi?:{form:unknown;receipt:unknown},scopedCoal?:ScopedCoalReceipt){
  const {identity,resolved,audits}=await resolveLocalTbWorkbook(bytes,master,nativeAdib2000,noGi,scopedCoal);
  const built=computeDesktopCostPackage(identity,resolved,audits,master.coaDirectory);
  verifyDesktopCostPackage(built.packageJson,built.packageSha256,identity);
  return built;
}
