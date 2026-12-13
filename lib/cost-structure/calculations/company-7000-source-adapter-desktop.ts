import type {VerifiedScopedCoal} from '../agent/tb7000-scoped-rendered';
import {VERIFIED_NO_GI_COAL,type VerifiedNoGiCoal} from '../agent/tb7000-no-gi-rendered';
import { Prisma } from '@prisma/client';
import { calculateTb7000CoalComponents } from './company-7000-script-components';
import { COMPANY_7000_RULES, type Company7000Input } from './company-7000-desktop';
import type { Company7000NatureTarget, FormulaDependency, ResolvedSourceLine } from './types';

const OA_GLS = ['68110001', '68140005', '68140006', '68170002'] as const;
const MORTAR_COA = '51300003';
const BUILDING_COA = '51300004';
const D = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const zero = () => D(0);
const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.add(value), zero());
const uniqueRows = (rows: AdapterSourceRow[]) => [...new Map(rows.map((row) => [row.id, row])).values()];

export type AdapterSourceRow = {
  id: number;
  uploadId: number;
  uploadVersion: number;
  logicalSourceCode: string;
  sourceRowNumber: number;
  coaId: number | null;
  coaCode: string | null;
  description: string | null;
  amount: Prisma.Decimal | null;
  rawData: unknown;
};

export type AdapterMapping = {
  id: number;
  sourceLogicalCode: string;
  coaId: number;
  mappingAction: 'INCLUDE' | 'EXCLUDE' | 'RECLASS';
  costGroupId: number | null;
  natureId: number | null;
  groupCode: string | null;
  natureCode: string | null;
  targetActive: boolean;
  natureCalculationType: string | null;
};

export type Company7000AdapterInput = {
  companyCode: '7000';
  fiscalPeriod: number;
  verifiedNoGiCoal?:VerifiedNoGiCoal;
  verifiedScopedCoal?:VerifiedScopedCoal;
  rows: AdapterSourceRow[];
  mappings: AdapterMapping[];
  natures: Company7000NatureTarget[];
};

type AggregatedCoa = { amount: Prisma.Decimal; rows: AdapterSourceRow[]; coaId: number | null };

const rawRecord = (row: AdapterSourceRow) => row.rawData && typeof row.rawData === 'object' && !Array.isArray(row.rawData) ? row.rawData as Record<string, unknown> : {};
const normalized = (value: unknown) => String(value ?? '').trim().toUpperCase().replace(/[\s_.-]+/g, ' ');
const rawValue = (row: AdapterSourceRow, ...keys: string[]) => {
  const raw = rawRecord(row);
  for (const [key, value] of Object.entries(raw)) if (keys.some((candidate) => normalized(candidate) === normalized(key))) return value;
  return undefined;
};
const decimal = (value: unknown, label: string) => {
  if (value == null || String(value).trim() === '') throw new Error(`${label} is missing.`);
  const cleaned = String(value).replace(/,/g, '').trim();
  try { return D(cleaned); } catch { throw new Error(`${label} must be numeric.`); }
};
const rowsFor = (input: Company7000AdapterInput, source: string) => input.rows.filter((row) => row.logicalSourceCode === source);
const rowComponent = (row: AdapterSourceRow) => ({
  logicalSourceCode: row.logicalSourceCode,
  sourceRowId: row.id,
  sourceRow: row.sourceRowNumber,
  coaCode: row.coaCode,
  amount: row.amount?.toString() ?? null,
});
const dep = (amount: Prisma.Decimal, source: string, rows: AdapterSourceRow[], reference: Record<string, unknown>): FormulaDependency => ({
  amount,
  logicalSourceCode: source,
  sourceRowIds: rows.map((row) => row.id),
  sourceReference: { ...reference, components: rows.map(rowComponent) },
});

export function deriveCompany7000TotalHpp(rows: AdapterSourceRow[]) {
  const tbRows = rows.filter((row) => row.logicalSourceCode === 'TB' && row.coaCode?.startsWith('5') && row.amount !== null);
  const mortar = tbRows.filter((row) => row.coaCode === MORTAR_COA);
  if (mortar.length > 1) throw new Error(`COGS Mortar ${MORTAR_COA} must not have more than one effective TB source row.`);
  const building = tbRows.filter((row) => row.coaCode === BUILDING_COA);
  if (building.length > 1) throw new Error(`COGS Building ${BUILDING_COA} must not have more than one effective TB source row.`);
  const cogsBuilding = building[0]?.amount ?? zero();
  const accountGroup5Total = sum(tbRows.map((row) => row.amount!));
  const cogsMortar = mortar[0]?.amount ?? zero();
  return {
    accountGroup5Total: money(accountGroup5Total),
    cogsMortar: money(cogsMortar),
    cogsBuilding: money(cogsBuilding),
    totalHpp: money(accountGroup5Total.sub(cogsMortar).sub(cogsBuilding)),
    accountGroup5Rows: tbRows,
    mortarRows: mortar,
    buildingRows: building,
  };
}

function mappingsFor(input: Company7000AdapterInput, source: string, coaId: number) {
  return input.mappings.filter((mapping) => mapping.sourceLogicalCode === source && mapping.coaId === coaId);
}

function resolveMapping(input: Company7000AdapterInput, source: string, row: AdapterSourceRow, group: string, amount: Prisma.Decimal) {
  if (!row.coaId) {
    if (amount.isZero()) return null;
    throw new Error(`${source} COA ${row.coaCode ?? '?'} has no CostCoa.`);
  }
  const applicable = mappingsFor(input, source, row.coaId);
  if (applicable.length === 0) {
    if (amount.isZero()) return null;
    throw new Error(`${source} COA ${row.coaCode} has no effective mapping.`);
  }
  if (applicable.length > 1) throw new Error(`${source} COA ${row.coaCode} has ambiguous effective mappings.`);
  const mapping = applicable[0];
  if (!mapping.targetActive && mapping.mappingAction !== 'EXCLUDE') throw new Error(`${source} COA ${row.coaCode} mapping target is inactive.`);
  if (mapping.mappingAction !== 'EXCLUDE' && mapping.groupCode !== group) throw new Error(`${source} COA ${row.coaCode} must target ${group}.`);
  return mapping;
}

function aggregateByCoa(rows: AdapterSourceRow[]) {
  const result = new Map<string, AggregatedCoa>();
  for (const row of rows) {
    if (!row.coaCode || row.amount === null) continue;
    const current = result.get(row.coaCode) ?? { amount: zero(), rows: [], coaId: row.coaId };
    current.amount = current.amount.add(row.amount);
    current.rows.push(row);
    current.coaId ??= row.coaId;
    result.set(row.coaCode, current);
  }
  return result;
}

function specialCell(rows: AdapterSourceRow[], rowNumber: number, column: number, label: string) {
  const matches = rows.filter((row) => row.sourceRowNumber === rowNumber);
  if (matches.length !== 1) throw new Error(`${label} requires exactly one source row.`);
  return { row: matches[0], amount: decimal(rawValue(matches[0], `COLUMN_${column}`), label) };
}

function selectOaStatComponent(input: Company7000AdapterInput, gl: string, role: 'SUMMARY' | 'TRANSACTION' | 'DERIVATIVE') {
  const stat = rowsFor(input, 'OA_STAT');
  const matches = stat.filter((row) => {
    if (normalized(rawValue(row, 'G/L Account', 'GL Account', 'COA', 'ROLE_GL')) !== gl || normalized(rawValue(row, 'Component Type', 'Role', 'SECTION', 'ROLE')) !== role) return false;
    if (role !== 'TRANSACTION') return true;
    const company = rawValue(row, 'Company Code', 'COMPANY_CODE');
    const period = rawValue(row, 'Posting Period', 'POSTING_PERIOD');
    return normalized(company) === input.companyCode && normalized(period) === String(input.fiscalPeriod);
  });
  if (!matches.length) {
    if (role === 'TRANSACTION' || role === 'DERIVATIVE') return { rows: [] as AdapterSourceRow[], amount: zero() };
    throw new Error(`OA ${gl} ${role} source component is missing.`);
  }
  return {
    rows: matches,
    amount: sum(matches.map((row) => decimal(rawValue(row, 'Amount in local currency', 'Amount', 'VALUE', 'ROLE_AMOUNT'), `OA ${gl} ${role}`))),
  };
}

export function selectCompany7000CoalComponents(rows: AdapterSourceRow[],verified?:VerifiedNoGiCoal,scoped?:VerifiedScopedCoal) {
  const selected = rows.filter(row=>rawValue(row,'FINAL_COAL_SELECTED')==='GHOPO_FORMULA');
  if(scoped){
    if(verified||selected.length!==2||!selected.some(r=>r.sourceRowNumber===scoped.lowRow)||
      !selected.some(r=>r.sourceRowNumber===scoped.mediumRow))throw new Error('Scoped native DMO rows differ from GHoPO.');
    const linked=scoped.active.map(x=>{
      const row=selected.find(r=>r.sourceRowNumber===x.row);
      if(!row)throw new Error('Scoped native DMO row is absent.');
      return {...x,row};
    });
    return {coal:linked.map(x=>({row:x.row,amount:x.coal})),inbound:linked.map(x=>({row:x.row,amount:x.inbound})),rows:selected,
      reference:{selector:'verified same-job scoped native DMO',...(scoped.omitted?{omittedSourceRow:scoped.mediumRow}:{})}};
  }
  if(verified){
    const low=selected.find(row=>row.sourceRowNumber===verified.lowRow);
    if(selected.length!==2||!low||!selected.some(row=>row.sourceRowNumber===verified.mediumRow))
      throw new Error('Verified no-GI row references do not match GHoPO.');
    const coal=money(verified.quantity.mul(verified.unitPrice));
    const inbound=verified.sapAmount.sub(coal);
    if(inbound.lt(0))throw new Error('Verified Low DMO exceeds native SAP cost.');
    return {coal:[{row:low,amount:coal}],inbound:[{row:low,amount:inbound}],rows:selected,
      reference:{selector:'verified same-job native no production GI', omittedSourceRow:verified.mediumRow}};
  }
  if (!selected.length) {
    // Historical value-only sheets retain their original layout.
    return {
      coal:[specialCell(rows,10,8,'COAL H10'),specialCell(rows,18,8,'COAL H18')],
      inbound:[specialCell(rows,10,9,'COAL I10'),specialCell(rows,18,9,'COAL I18')],
      rows:rows.filter(row=>row.sourceRowNumber===10||row.sourceRowNumber===18),
      reference:{ selector:'historical layout' },
    };
  }
  if (selected.length!==2) throw new Error('Final GHoPO must reference exactly two coal source rows.');
  const calc = calculateTb7000CoalComponents(selected.map(row=>{
    const v = (column:number)=>decimal(rawValue(row,'COLUMN_'+column),`COAL row ${row.sourceRowNumber} column ${column}`);
    return {quantity:v(3),sapAmount:v(4),dmoPrice:v(5),rate:v(6)};
  }));
  return {
    coal:selected.map((row,i)=>({row,amount:calc.rows[i].coal})),
    inbound:selected.map((row,i)=>({row,amount:calc.rows[i].inbound})),
    rows:selected,
    reference:{ selector:'final GHoPO formula', sourcePeriods:selected.map(row=>rawValue(row,'COLUMN_2')??null) },
  };
}

export function deriveCompany7000OaFromRincian(rows: AdapterSourceRow[]) {
  const rincianRows = rows.filter((row) => row.logicalSourceCode === 'AUDIT_RINCIAN' && row.sourceRowNumber >= 315 && row.sourceRowNumber <= 395);
  if (!rincianRows.length) return null;

  const coaColumns = new Set<number>();
  for (const row of rincianRows) {
    for (const [key, value] of Object.entries(rawRecord(row))) {
      const match = /^COLUMN_(\d+)$/.exec(key);
      if (match && OA_GLS.includes(String(value ?? '').trim() as typeof OA_GLS[number])) coaColumns.add(Number(match[1]));
    }
  }
  if (coaColumns.size !== 1) throw new Error('OA_7000_EXISTING authoritative Rincian COA column is missing or ambiguous.');
  const coaColumn = [...coaColumns][0];
  const amountColumn = coaColumn + 4;
  const allocations = new Map<string, { amount: Prisma.Decimal; rows: AdapterSourceRow[] }>();
  const amounts: Prisma.Decimal[] = [];

  for (const row of rincianRows) {
    const amountRaw = rawValue(row, `COLUMN_${amountColumn}`);
    const blankAmount = amountRaw == null || String(amountRaw).trim() === '';
    const amount = blankAmount ? zero() : decimal(amountRaw, `AUDIT_RINCIAN row ${row.sourceRowNumber} OA amount`);
    amounts.push(amount);
    const coa = String(rawValue(row, `COLUMN_${coaColumn}`) ?? '').trim();
    if (!amount.isZero() && !/^\d{8}$/.test(coa)) throw new Error(`OA_7000_EXISTING authoritative Rincian row ${row.sourceRowNumber} has non-zero amount without an 8-digit COA.`);
    if (!/^\d{8}$/.test(coa)) continue;
    const current = allocations.get(coa) ?? { amount: zero(), rows: [] as AdapterSourceRow[] };
    current.amount = current.amount.add(amount);
    current.rows.push(row);
    allocations.set(coa, current);
  }

  const total = money(sum(amounts));
  const normalizedAllocations = new Map([...allocations].map(([coa, value]) => [coa, { amount: money(value.amount), rows: value.rows }]));
  const allocationAudit = [...normalizedAllocations].map(([coa, value]) => ({ coa, amount: value.amount.toString(), sourceRowIds: value.rows.map((row) => row.id) }));
  return {
    components: [dep(total, 'AUDIT_RINCIAN', rincianRows, {
      role: 'AUTHORITATIVE_OA',
      businessRule: "SUM('rincian biaya'!F315:F395)",
      authoritativeRange: 'rincian biaya!F315:F395',
      coaColumn: `COLUMN_${coaColumn}`,
      amountColumn: `COLUMN_${amountColumn}`,
      allocations: allocationAudit,
    })],
    pasarAllocations: normalizedAllocations,
    allocationSourceLogicalCode: 'AUDIT_RINCIAN' as const,
  };
}

function buildLegacyOa(input: Company7000AdapterInput, pasar: Map<string, AggregatedCoa>) {
  const summary6811 = selectOaStatComponent(input, '68110001', 'SUMMARY');
  const summary681405 = selectOaStatComponent(input, '68140005', 'SUMMARY');
  const tx681405 = selectOaStatComponent(input, '68140005', 'TRANSACTION');
  const summary681406 = selectOaStatComponent(input, '68140006', 'SUMMARY');
  const tx681406 = selectOaStatComponent(input, '68140006', 'TRANSACTION');
  const derivative = selectOaStatComponent(input, '68140005', 'DERIVATIVE');
  const cc6811 = pasar.get('68110001');
  const cc6817 = pasar.get('68170002');
  if (!cc6811 || !cc6817) throw new Error('OA direct CC_PASAR components are missing.');

  const components = [
    dep(cc6811.amount, 'CC_PASAR', cc6811.rows, { gl: '68110001', role: 'CC_PASAR_DIRECT' }),
    dep(summary6811.amount, 'OA_STAT', summary6811.rows, { gl: '68110001', role: 'SUMMARY' }),
    dep(summary681405.amount, 'OA_STAT', summary681405.rows, { gl: '68140005', role: 'SUMMARY' }),
    dep(tx681405.amount, 'OA_STAT', tx681405.rows, { gl: '68140005', role: 'TRANSACTION', absentTreatedAsZero: tx681405.rows.length === 0 }),
    dep(summary681406.amount, 'OA_STAT', summary681406.rows, { gl: '68140006', role: 'SUMMARY' }),
    dep(tx681406.amount, 'OA_STAT', tx681406.rows, { gl: '68140006', role: 'TRANSACTION', absentTreatedAsZero: tx681406.rows.length === 0 }),
    dep(cc6817.amount, 'CC_PASAR', cc6817.rows, { gl: '68170002', role: 'CC_PASAR_DIRECT' }),
  ];
  const pasarAllocations = new Map<string, { amount: Prisma.Decimal; rows: AdapterSourceRow[] }>([
    ['68110001', { amount: money(cc6811.amount.add(summary6811.amount)), rows: uniqueRows([...cc6811.rows, ...summary6811.rows]) }],
    ['68140005', { amount: money(summary681405.amount.add(tx681405.amount)), rows: uniqueRows([...summary681405.rows, ...tx681405.rows]) }],
    ['68140006', { amount: money(summary681406.amount.add(tx681406.amount)), rows: uniqueRows([...summary681406.rows, ...tx681406.rows]) }],
    ['68170002', { amount: money(cc6817.amount), rows: uniqueRows([...cc6817.rows]) }],
  ]);
  return { components, pasarAllocations, derivative: { amount: derivative.amount, rows: derivative.rows }, allocationSourceLogicalCode: 'OA_STAT' as const };
}

function buildOa(input: Company7000AdapterInput, pasar: Map<string, AggregatedCoa>) {
  const authoritative = deriveCompany7000OaFromRincian(input.rows);
  if (!authoritative) return buildLegacyOa(input, pasar);
  const derivative = selectOaStatComponent(input, '68140005', 'DERIVATIVE');
  return { ...authoritative, derivative: { amount: derivative.amount, rows: derivative.rows } };
}

export function buildCompany7000Input(input: Company7000AdapterInput): Company7000Input {
  const tb = aggregateByCoa(rowsFor(input, 'TB'));
  const hppTotal = deriveCompany7000TotalHpp(input.rows);
  const adum = aggregateByCoa(rowsFor(input, 'CC_ADUM'));
  const pasar = aggregateByCoa(rowsFor(input, 'CC_PASAR'));
  const oa = buildOa(input, pasar);
  const sourceLines: ResolvedSourceLine[] = [];
  const pasarReversals=new Map<string,{release:Prisma.Decimal;row:AdapterSourceRow}>();
  const detailedDerivative=new Map<string,{amount:Prisma.Decimal;row:AdapterSourceRow}>();
  for(const row of rowsFor(input,'AUDIT_RINCIAN')){
    const drv=rawValue(row,'FINAL_DRV_GL');
    if(drv!=null){
      const gl=String(drv);
      const anchor=decimal(rawValue(row,'FINAL_DRV_TB'),'Kontrol TB Derivatif');
      const item=tb.get(gl);
      if(!['68140005','68140006','68170002'].includes(gl)||!item||detailedDerivative.has(gl)||!money(item.amount).eq(anchor))
        throw new Error('Rincian Derivatif tidak cocok dengan TB aktif: GL '+gl+'.');
      detailedDerivative.set(gl,{row,amount:decimal(rawValue(row,'FINAL_DRV_AMOUNT'),'Derivatif per GL')});
    }
    const id=rawValue(row,'FINAL_RECLASS_GL');
    if(id==null)continue;
    const gl=String(id);
    const release=decimal(rawValue(row,'FINAL_RECLASS_PASAR_INCREASE'),'Reklas Pemasaran');
    const cc=pasar.get(gl);
    const oaAmount=oa.pasarAllocations.get(gl)?.amount??zero();
    if(!/^\d{8}$/.test(gl)||pasarReversals.has(gl)||!release.isPositive()||!cc||
       !cc.amount.add(release).isZero()||!tb.has(gl)||!oaAmount.isZero())
      throw new Error('Reklas Pemasaran ke HPP tidak cocok dengan saldo SAP aktif: GL '+gl+'.');
    pasarReversals.set(gl,{release,row});
  }

  const makeLine = (row: AdapterSourceRow, mapping: AdapterMapping, amount: Prisma.Decimal, ruleCode?: string, refs?: AdapterSourceRow[], extra: Record<string, unknown> = {}): ResolvedSourceLine => {
    const lineageRows = refs ?? [row];
    return {
      sourceRowId: row.id,
      sourceRowIds: lineageRows.map((item) => item.id),
      uploadId: row.uploadId,
      uploadVersion: row.uploadVersion,
      logicalSourceCode: mapping.sourceLogicalCode,
      sourceRowNumber: row.sourceRowNumber,
      coaId: row.coaId,
      coaCode: row.coaCode ?? '',
      amount: money(amount),
      disposition: mapping.mappingAction === 'EXCLUDE' ? 'EXCLUDED' : mapping.mappingAction === 'RECLASS' ? 'RECLASSIFIED' : 'MAPPED',
      applicableMappingCount: 1,
      mappingId: mapping.id,
      mappingAction: mapping.mappingAction,
      costGroupId: mapping.costGroupId ?? undefined,
      groupCode: mapping.groupCode ?? undefined,
      natureId: mapping.natureId ?? undefined,
      natureCode: mapping.natureCode ?? undefined,
      targetActive: mapping.targetActive,
      natureCalculationType: mapping.natureCalculationType ?? undefined,
      ruleCode,
      sourceReference: {
        ...(ruleCode ? { ruleCode } : {}),
        mappingSourceLogicalCode: mapping.sourceLogicalCode,
        coaCode: row.coaCode,
        mappingId: mapping.id,
        sourceRowIds: lineageRows.map((item) => item.id),
        components: lineageRows.map(rowComponent),
        ...extra,
      },
    };
  };

  const makeDerivedLine = (target: Company7000NatureTarget, amount: Prisma.Decimal, ruleCode: string, logicalSourceCode: string, refs: AdapterSourceRow[], extra: Record<string, unknown> = {}): ResolvedSourceLine => {
    if (!refs.length) throw new Error(`${ruleCode} requires source-row lineage.`);
    const first = refs[0];
    return {
      sourceRowId: first.id,
      sourceRowIds: refs.map((row) => row.id),
      uploadId: first.uploadId,
      uploadVersion: first.uploadVersion,
      logicalSourceCode,
      sourceRowNumber: first.sourceRowNumber,
      coaId: null,
      coaCode: ruleCode,
      amount: money(amount),
      disposition: 'RECLASSIFIED',
      applicableMappingCount: 1,
      mappingAction: 'RECLASS',
      costGroupId: target.costGroupId,
      groupCode: target.groupCode,
      natureId: target.natureId,
      natureCode: target.natureCode,
      targetActive: target.active,
      natureCalculationType: target.calculationType,
      ruleCode,
      sourceReference: { ruleCode, logicalSourceCode, sourceRowIds: refs.map((row) => row.id), components: refs.map(rowComponent), ...extra },
    };
  };

  for (const [, item] of adum) {
    const row = item.rows[0];
    const mapping = resolveMapping(input, 'CC_ADUM', row, 'ADUM', item.amount);
    if (mapping && mapping.mappingAction !== 'EXCLUDE') sourceLines.push(makeLine(row, mapping, item.amount, undefined, item.rows));
  }

  for (const [, item] of pasar) {
    const row = item.rows[0];
    // Authoritative workbook OA already includes the full PASAR amount for
    // its contributing GLs, including GLs not in the historical July list.
    // Do not add its raw CC_PASAR a second time.
    const gl = row.coaCode ?? '';
    const allocation = oa.pasarAllocations.get(gl);
    const authoritativeOa = oa.allocationSourceLogicalCode === 'AUDIT_RINCIAN' && allocation && !allocation.amount.isZero();
    if (authoritativeOa) continue;
    const transfer=pasarReversals.get(gl);
    const stagedAmount=transfer?item.amount.add(transfer.release):item.amount;
    const mapping = resolveMapping(input, 'CC_PASAR', row, 'PASAR', stagedAmount);
    if (OA_GLS.includes(row.coaCode as typeof OA_GLS[number])) {
      if (!mapping || mapping.mappingAction !== 'EXCLUDE') throw new Error(`OA-controlled CC_PASAR COA ${row.coaCode} must have EXCLUDE disposition.`);
      continue;
    }
    if (mapping && mapping.mappingAction !== 'EXCLUDE') sourceLines.push(makeLine(row, mapping, stagedAmount, undefined,
      transfer?[...item.rows,transfer.row]:item.rows,transfer?{reclass:'PASAR_TO_HPP',rawPasarAmount:item.amount.toString(),
        pasarIncrease:transfer.release.toString()}:{}));
  }

  // Solar GL 62140001 already includes postings with and without a cost center.
  // Never add valuation from CKM3N or FBL3N again. Use approved adjustments for corrections.
  for (const coa of [...tb.keys()].filter((value) => value.startsWith('6'))) {
    const base = tb.get(coa)!;
    const adumAmount = adum.get(coa)?.amount ?? zero();
    const rawPasarAmount = pasar.get(coa)?.amount ?? zero();
    const oaPasarAllocation = oa.pasarAllocations.get(coa);
    const transfer=pasarReversals.get(coa);
    const pasarAmount = transfer?rawPasarAmount.add(transfer.release):(oaPasarAllocation?.amount ?? rawPasarAmount);
    const drv=detailedDerivative.get(coa);
    const derivative = drv?.amount??(coa==='68140005'?oa.derivative.amount:zero());
    const amount = money(base.amount.sub(adumAmount).sub(pasarAmount).sub(derivative));
    const classifier = { ...base.rows[0], coaId: base.coaId };
    const mapping = resolveMapping(input, 'CC_PROD', classifier, 'HPP', amount);
    if (!mapping || mapping.mappingAction === 'EXCLUDE' || amount.isZero()) continue;
    const refs = uniqueRows([
      ...base.rows,
      ...(adum.get(coa)?.rows ?? []),
      ...(pasar.get(coa)?.rows ?? []),
      ...(oaPasarAllocation?.rows ?? []),
      ...(transfer?[transfer.row]:[]),
      ...(drv?[drv.row]:(coa==='68140005'?oa.derivative.rows:[])),
    ]);
    sourceLines.push(makeLine(classifier, mapping, amount, 'BASE_HPP_BY_COA_7000', refs, {
      tb: base.amount.toString(),
      adum: adumAmount.toString(),
      pasarRaw: rawPasarAmount.toString(),
      pasarFinal: pasarAmount.toString(),
      ...(transfer?{reclass:'PASAR_TO_HPP',pasarIncrease:transfer.release.toString(),
        rincianRow:transfer.row.sourceRowNumber}:{}),
      ...(oaPasarAllocation ? { pasarAllocationRuleCode: 'OA_7000_EXISTING', pasarAllocationSourceLogicalCode: oa.allocationSourceLogicalCode } : {}),
      derivativeExcluded: derivative.toString(),
      ...(drv?{derivativeRuleCode:'DERIVATIVE_EXCLUDED_7000',derivativeSource:'AUDIT_RINCIAN',derivativeSourceRow:drv.row.sourceRowNumber}:
        coa==='68140005'?{derivativeRuleCode:'DERIVATIVE_EXCLUDED_7000',derivativeAbsentTreatedAsZero:oa.derivative.rows.length===0}:{}),
    }));
  }

  const coalRows = rowsFor(input, 'COAL');
  const selectedCoal = selectCompany7000CoalComponents(coalRows,input.verifiedNoGiCoal,input.verifiedScopedCoal);
  const coalSplit = sum([...selectedCoal.coal, ...selectedCoal.inbound].map(x=>x.amount));

  const whrpg = aggregateByCoa(rowsFor(input, 'CC_WHRPG'));
  const whrpgByNature = new Map<number, { amount: Prisma.Decimal; rows: AdapterSourceRow[]; mappingIds: Set<number> }>();
  for (const [coa, item] of whrpg) {
    const mapping = resolveMapping(input, 'CC_WHRPG', item.rows[0], 'HPP', item.amount);
    if (coa.startsWith('97')) {
      if (item.amount.isZero() && !mapping) continue;
      if (!mapping || mapping.mappingAction !== 'EXCLUDE') throw new Error(`WHRPG internal Cost Element ${coa} must be EXCLUDE.`);
      continue;
    }
    if (!coa.startsWith('6') || !mapping || mapping.mappingAction === 'EXCLUDE' || !mapping.natureId) continue;
    const current = whrpgByNature.get(mapping.natureId) ?? { amount: zero(), rows: [], mappingIds: new Set<number>() };
    current.amount = current.amount.add(item.amount);
    current.rows.push(...item.rows);
    current.mappingIds.add(mapping.id);
    whrpgByNature.set(mapping.natureId, current);
  }

  const allowedWhrpgNatureCodes = new Set(['H06', 'H07', 'H08', 'H09', 'H10', 'H11', 'H12', 'H13']);
  const primaryWhrpgRows: AdapterSourceRow[] = [];
  for (const [natureId, item] of whrpgByNature) {
    const target = input.natures.find((nature) => nature.natureId === natureId && nature.groupCode === 'HPP');
    if (!target) throw new Error(`WHRPG Nature ${natureId} is not an active HPP target.`);
    if (!allowedWhrpgNatureCodes.has(target.natureCode) && !item.amount.isZero()) throw new Error(`WHRPG primary amount cannot target ${target.natureCode}.`);
    primaryWhrpgRows.push(...item.rows);
    if (target.natureCode !== 'H07' && !item.amount.isZero()) {
      sourceLines.push(makeDerivedLine(target, item.amount.neg(), 'WHRPG_RECLASS_7000', 'CC_WHRPG', item.rows, {
        whrpgAmount: item.amount.toString(),
        mappingIds: [...item.mappingIds],
        direction: 'REMOVE_FROM_ORIGINAL_NATURE',
      }));
    }
  }

  const h07 = input.natures.find((nature) => nature.groupCode === 'HPP' && nature.natureCode === 'H07');
  const h06 = input.natures.find((nature) => nature.groupCode === 'HPP' && nature.natureCode === 'H06');
  if (!h07 || !h06) throw new Error('H06/H07 HPP Nature masters are required.');
  const whrpgTotal = sum([...whrpgByNature.values()].map((item) => item.amount));
  if (!whrpgTotal.isZero()) sourceLines.push(makeDerivedLine(h07, whrpgTotal, 'WHRPG_RECLASS_7000', 'CC_WHRPG', primaryWhrpgRows, { whrpgPrimaryTotal: whrpgTotal.toString(), direction: 'ADD_ALL_PRIMARY_TO_ELECTRICITY' }));
  sourceLines.push(makeDerivedLine(h06, coalSplit.neg(), 'COAL_ENERGY_SPLIT_7000', 'COAL', selectedCoal.rows, {
    coal: sum(selectedCoal.coal.map(x=>x.amount)).toString(),
    coalInbound: sum(selectedCoal.inbound.map(x=>x.amount)).toString(),
    direction: 'REMOVE_COAL_FROM_OTHER_FUEL',
  }));

  const clinkerRows = rowsFor(input, 'CLINKER_PURCHASE').filter((row) => row.sourceRowNumber >= 63 && row.sourceRowNumber <= 69);
  if (clinkerRows.length !== 7) throw new Error('CLINKER_PURCHASE F63:F69 dependency is incomplete.');
  const clinker = money(sum(clinkerRows.map((row) => decimal(rawValue(row, 'COLUMN_6'), 'CLINKER_PURCHASE F63:F69'))));
  const h14 = input.natures.find((nature) => nature.groupCode === 'HPP' && nature.natureCode === 'H14');
  if (!h14) throw new Error('H14 clinker Nature is missing.');
  const h14Base = money(sum(sourceLines.filter((line) => line.groupCode === 'HPP' && line.natureCode === 'H14').map((line) => line.amount)));
  sourceLines.push(makeDerivedLine(h14, clinker.sub(h14Base), 'CLINKER_PURCHASE_7000', 'CLINKER_PURCHASE', clinkerRows, {
    cells: 'F63:F69',
    baseH14: h14Base.toString(),
    authoritativeClinker: clinker.toString(),
    direction: 'SET_H14_TO_CLINKER_SOURCE_BY_DELTA',
  }));

  return {
    natures: input.natures,
    sourceLines,
    formulaDependencies: {
      ...(input.verifiedNoGiCoal||input.verifiedScopedCoal?.omitted?{[VERIFIED_NO_GI_COAL]:true as const}:{}),
      accountGroup5Total: dep(hppTotal.accountGroup5Total, 'TB', hppTotal.accountGroup5Rows, { selector: 'account group starts with 5' }),
      cogsMortar: dep(hppTotal.cogsMortar, 'TB', hppTotal.mortarRows, { coa: MORTAR_COA, absentTreatedAsZero: hppTotal.mortarRows.length === 0 }),
      cogsBuilding: dep(hppTotal.cogsBuilding, 'TB', hppTotal.buildingRows, { coa: BUILDING_COA, absentTreatedAsZero: hppTotal.buildingRows.length === 0 }),
      coalComponents: selectedCoal.coal.map(x=>dep(x.amount,'COAL',[x.row],{cell:'H'+x.row.sourceRowNumber,...selectedCoal.reference})),
      coalInboundComponents: selectedCoal.inbound.map(x=>dep(x.amount,'COAL',[x.row],{cell:'I'+x.row.sourceRowNumber,...selectedCoal.reference})),
      oaComponents: oa.components,
    },
  };
}

export const COMPANY_7000_ADAPTER_RULES = {
  ...COMPANY_7000_RULES,
  baseHpp: 'BASE_HPP_BY_COA_7000',
  derivativeExcluded: 'DERIVATIVE_EXCLUDED_7000',
  whrpgReclass: 'WHRPG_RECLASS_7000',
  coalEnergySplit: 'COAL_ENERGY_SPLIT_7000',
  clinker: 'CLINKER_PURCHASE_7000',
} as const;
