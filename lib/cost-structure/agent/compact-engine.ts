import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { calculateCompany2000 } from '../calculations/company-2000';
import { calculateCompany7000, ENGINE1_7000_RULE_SET_VERSION } from '../calculations/company-7000-desktop';
import { ENGINE1_2000_RULE_SET_VERSION } from '../calculations/constants';
import type { EngineActualLine, ResolvedSourceLine } from '../calculations/types';
import { isMappingBlockingAmount } from '../reconciliation/money';
import { parseTbJobScope, type TbJobScope } from './tb-protocol';

export type ResolvedEngineInput =
  | { companyCode: '2000'; input: Parameters<typeof calculateCompany2000>[0] }
  | { companyCode: '7000'; input: Parameters<typeof calculateCompany7000>[0] };
type Identity = { scope: TbJobScope; sourceSha256: string; mappingSha256: string; adjustmentSha256: string };
type Amount = Prisma.Decimal;
export type CompactAuditRow = { source: 'AUDIT_SI' | 'AUDIT_GHOPO' | 'AUDIT_DERIV'; rowNumber: number; label: string; value: string | null };
const auditSources = new Set(['AUDIT_SI','AUDIT_GHOPO','AUDIT_DERIV']);
function pinnedAuditRows(rows: CompactAuditRow[]): CompactAuditRow[] {
  if (!Array.isArray(rows) || rows.length > 1024) throw new Error('Invalid compact workbook controls.');
  const keys = new Set<string>();
  return rows.map(r => {
    if (!r || !auditSources.has(r.source) || !id(r.rowNumber) || typeof r.label !== 'string' ||
        !r.label.trim() || r.label.length > 160 || (r.value !== null &&
          (typeof r.value !== 'string' || !/^-?\d{1,22}(?:\.\d{1,8})?$/.test(r.value)))) {
      throw new Error('Invalid workbook audit row.');
    }
    const key = `${r.source}:${r.rowNumber}`;
    if (keys.has(key)) throw new Error('Duplicate workbook audit row.');
    keys.add(key);
    return {source:r.source,rowNumber:r.rowNumber,label:r.label,value:r.value};
  }).sort((a,b)=>compareStrings(a.source,b.source)||a.rowNumber-b.rowNumber);
}
type Group = {
  key: string; kind: EngineActualLine['lineType']; costGroupId: number; natureId: number;
  coaId: number | null; gl: string | null; source: string | null; rule: string | null;
  adjustmentId: number | null; count: number; sourceAmount: Amount | null;
  adjustmentAmount: Amount; finalAmount: Amount;
};

const sha = (buf: string) => createHash('sha256').update(buf).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/;
const zero = () => new Prisma.Decimal(0);
const compareStrings = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const id = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
const renderedMoney = (amount: Amount) => {
  const text = amount.toFixed(2);
  if (!amount.isFinite() || !amount.equals(text) || !/^-?\d{1,18}\.\d{2}$/.test(text)) {
    throw new Error('Amount is not representable exactly in Decimal(20,2).');
  }
  return amount.isZero() ? '0.00' : text;
};
const label = (value: unknown) => typeof value === 'string' && /^[A-Z0-9_.-]{1,96}$/.test(value) ? value : null;

// Details are immutable evidence suitable for archival, not one INSERT per raw row.
export function computeDesktopCostPackage(meta: Identity, resolved: ResolvedEngineInput, auditRows: CompactAuditRow[] = [], coaDirectory: Array<{id:number;code:string}> = []) {
  const scope = parseTbJobScope(meta.scope);
  if (!scope || scope.companyCode !== resolved.companyCode ||
      ![meta.sourceSha256, meta.mappingSha256, meta.adjustmentSha256]
        .every(x => typeof x === 'string' && hashPattern.test(x))) throw new Error('Invalid scope or evidence digest.');
  // A separate gate must pin these digests to the assigned job on ingest.
  const result = resolved.companyCode === '2000'
    ? calculateCompany2000(resolved.input) : calculateCompany7000(resolved.input);
  const engine = resolved.companyCode === '2000' ? ENGINE1_2000_RULE_SET_VERSION : ENGINE1_7000_RULE_SET_VERSION;
  const sourceById = new Map<number, ResolvedSourceLine[]>();
  const glById = new Map<number, string>();
  if (!Array.isArray(coaDirectory) || coaDirectory.length > 20_000) throw new Error('Invalid G/L directory.');
  for (const gl of coaDirectory) {
    if (!gl || !id(gl.id) || typeof gl.code !== 'string' || !/^\d{8}$/.test(gl.code) || glById.has(gl.id)) {
      throw new Error('Invalid or duplicate master G/L identity.');
    }
    glById.set(gl.id,gl.code);
  }
  for (const line of resolved.input.sourceLines) {
    if (id(line.sourceRowId)) {
      const matches = sourceById.get(line.sourceRowId) ?? [];
      matches.push(line);
      sourceById.set(line.sourceRowId, matches);
    }
    if (id(line.coaId) && /^\d{8}$/.test(line.coaCode)) {
      const seen = glById.get(line.coaId);
      if (seen && seen !== line.coaCode) throw new Error('Conflicting G/L identity.');
      glById.set(line.coaId, line.coaCode);
    }
  }

  const groups = new Map<string, Group>();
  const evidence = result.actualLines.map(line => {
    if (!id(line.costGroupId) || !id(line.natureId) || (line.coaId !== null && !id(line.coaId))) {
      throw new Error('Invalid calculation line identity.');
    }
    const anchors = line.sourceRowId ? sourceById.get(line.sourceRowId) ?? [] : [];
    const matchingSourceCodes = new Set(anchors.filter(x =>
      x.coaId === line.coaId && x.costGroupId === line.costGroupId &&
      x.natureId === line.natureId && x.ruleCode === line.ruleCode).map(x=>x.logicalSourceCode));
    const source = label(line.sourceReference.logicalSourceCode ??
      (matchingSourceCodes.size === 1 ? [...matchingSourceCodes][0] : null));
    const rule = label(line.ruleCode);
    if (line.ruleCode && !rule) throw new Error('Invalid calculation rule key.');
    const explicitGl = line.sourceReference.coaCode;
    const gl = line.coaId === null ? null : (glById.get(line.coaId) ??
      (typeof explicitGl === 'string' && /^\d{8}$/.test(explicitGl) ? explicitGl : null));
    if (line.coaId !== null && !gl) throw new Error('A calculated G/L is missing its drill-down code.');
    if (line.lineType === 'COA' && (!gl || !source)) throw new Error('A mapped amount lacks G/L or SAP source lineage.');
    const adjustmentId = id(line.sourceReference.adjustmentId) ? line.sourceReference.adjustmentId : null;
    const key = JSON.stringify([line.costGroupId, line.natureId, line.coaId, gl, source, line.lineType, rule, adjustmentId]);
    const bucket = groups.get(key) ?? {
      key, kind: line.lineType, costGroupId: line.costGroupId, natureId: line.natureId,
      coaId: line.coaId, gl, source, rule, adjustmentId, count: 0, sourceAmount: null,
      adjustmentAmount: zero(), finalAmount: zero(),
    };
    bucket.count++;
    if (line.sourceAmount !== null) bucket.sourceAmount = (bucket.sourceAmount ?? zero()).add(line.sourceAmount);
    bucket.adjustmentAmount = bucket.adjustmentAmount.add(line.adjustmentAmount);
    bucket.finalAmount = bucket.finalAmount.add(line.finalAmount);
    groups.set(key, bucket);
    return {
      key, sourceRowId: line.sourceRowId,
      sourceAmount: line.sourceAmount === null ? null : renderedMoney(line.sourceAmount),
      adjustmentAmount: renderedMoney(line.adjustmentAmount), finalAmount: renderedMoney(line.finalAmount),
      reference: line.sourceReference,
    };
  });

  const detail = [...groups.values()].sort((a,b)=>compareStrings(a.key,b.key)).map(g => ({
    ...g, sourceAmount: g.sourceAmount === null ? null : renderedMoney(g.sourceAmount),
    adjustmentAmount: renderedMoney(g.adjustmentAmount), finalAmount: renderedMoney(g.finalAmount),
  }));
  const ledger = new Map<string, Amount>();
  for (const row of detail) {
    const key = `${row.costGroupId}:${row.natureId}`;
    ledger.set(key, (ledger.get(key) ?? zero()).add(row.finalAmount));
  }
  const natureKeys = new Set(result.natureTotals.map(n => `${n.costGroupId}:${n.natureId}`));
  if (natureKeys.size !== result.natureTotals.length || [...ledger.keys()].some(k => !natureKeys.has(k))) {
    throw new Error('Calculated nature identities do not match their detail.');
  }
  const natureTotals = result.natureTotals.map(n => {
    if (!(ledger.get(`${n.costGroupId}:${n.natureId}`) ?? zero()).equals(n.amount)) {
      throw new Error('Detail and nature totals do not reconcile.');
    }
    return { ...n, amount: renderedMoney(n.amount) };
  });
  const byGroup = new Map<string, Amount>();
  for (const row of natureTotals) byGroup.set(row.groupCode, (byGroup.get(row.groupCode) ?? zero()).add(row.amount));
  const groupTotals = Object.entries(result.groupTotals).sort(([a],[b])=>compareStrings(a,b)).map(([group, amount]) => {
    if (!(byGroup.get(group) ?? zero()).equals(amount)) throw new Error('Nature and group totals do not reconcile.');
    return { group, amount: renderedMoney(amount) };
  });
  if (!groupTotals.reduce((s, g) => s.add(g.amount), zero()).equals(result.companyTotal)) {
    throw new Error('Group and company totals do not reconcile.');
  }
  const controls = result.controls.map(c => ({ ...c, amount: renderedMoney(c.amount), difference: renderedMoney(c.difference) }));
  const evidenceJson = JSON.stringify({ version: 1, scope, engine, evidence });
  const body = {
    version: 1, scope, engine,
    sourceSha256: meta.sourceSha256, mappingSha256: meta.mappingSha256, adjustmentSha256: meta.adjustmentSha256,
    evidenceSha256: sha(evidenceJson),
    physicalLines: evidence.length, detail, natureTotals, groupTotals, auditRows:pinnedAuditRows(auditRows), companyTotal: renderedMoney(result.companyTotal), controls,
  };
  const packageJson = JSON.stringify(body);
  return { body, packageJson, packageSha256: sha(packageJson), evidenceJson };
}

const minimumControls = {
  '2000': ['ADUM_NATURE_RECONCILIATION', 'PASAR_NATURE_RECONCILIATION', 'RINCIAN_ADUM_RECONCILIATION',
    'RINCIAN_PASAR_RECONCILIATION', 'CC_DRV_DETAIL_RECONCILIATION', 'SI_ADUM_RECONCILIATION',
    'SI_PASAR_RECONCILIATION', 'SI_COMPANY_RECONCILIATION'],
  '7000': ['HPP_NATURE_RECONCILIATION', 'ADUM_NATURE_RECONCILIATION', 'PASAR_NATURE_RECONCILIATION'],
};
const decimalWire = (x: unknown) => {
  if (typeof x !== 'string' || !/^-?(?:0|[1-9]\d{0,17})\.\d{2}$/.test(x) || x === '-0.00') {
    throw new Error('Non-canonical monetary string.');
  }
  return new Prisma.Decimal(x);
};
const sameScope = (a: TbJobScope, b: TbJobScope) =>
  a.companyCode === b.companyCode && a.fiscalYear === b.fiscalYear && a.fiscalPeriod === b.fiscalPeriod;

export function verifyDesktopCostPackage(json: string, reportedDigest: string, expected: Identity) {
  if (Buffer.byteLength(json, 'utf8') > 4_000_000 || sha(json) !== reportedDigest) throw new Error('Invalid compact package bytes.');
  const data = JSON.parse(json) as ReturnType<typeof computeDesktopCostPackage>['body'];
  if (!data || typeof data !== 'object' || data.version !== 1) throw new Error('Unsupported compact package.');
  const job = parseTbJobScope(data.scope);
  if (!job || !sameScope(job, expected.scope) || data.engine !== (job.companyCode === '2000'
    ? ENGINE1_2000_RULE_SET_VERSION : ENGINE1_7000_RULE_SET_VERSION) ||
    data.sourceSha256 !== expected.sourceSha256 || data.mappingSha256 !== expected.mappingSha256 ||
    data.adjustmentSha256 !== expected.adjustmentSha256 || !hashPattern.test(data.evidenceSha256)) {
    throw new Error('Wrong period, engine, or source version.');
  }
  if (![data.detail,data.natureTotals,data.groupTotals,data.controls].every(Array.isArray) ||
      data.detail.length === 0 || data.detail.length > 20_000 || !id(data.physicalLines)) {
    throw new Error('Invalid package row counts.');
  }
  pinnedAuditRows(data.auditRows);
  const controlMap = new Map(data.controls.map(c => [c.resultCode, c]));
  if (controlMap.size !== data.controls.length || minimumControls[job.companyCode].some(c => !controlMap.has(c)) ||
      data.controls.some(c => {
        const difference=decimalWire(c.difference);
        decimalWire(c.amount);
        return c.resultCode.endsWith('_NATURE_RECONCILIATION') ? !difference.isZero()
          : isMappingBlockingAmount(difference.toString());
      })) {
    throw new Error('A required financial control did not reconcile.');
  }
  const rowKeys = new Set<string>();
  const natures = new Map<string, Amount>();
  let rows = 0;
  for (const row of data.detail) {
    if (!id(row.costGroupId) || !id(row.natureId) || !id(row.count) ||
        !['COA','FORMULA','RESIDUAL','ADJUSTMENT'].includes(row.kind) ||
        (row.coaId === null ? row.gl !== null : !id(row.coaId) || typeof row.gl !== 'string' || !/^\d{8}$/.test(row.gl)) ||
        (row.source !== null && label(row.source) === null) || (row.rule !== null && label(row.rule) === null) ||
        (row.adjustmentId !== null && !id(row.adjustmentId)) ||
        (row.kind === 'COA' && (!row.gl || !row.source))) throw new Error('Invalid compact detail metadata.');
    const rowKey = JSON.stringify([row.costGroupId,row.natureId,row.coaId,row.gl,row.source,row.kind,row.rule,row.adjustmentId]);
    if (row.key !== rowKey || rowKeys.has(rowKey)) throw new Error('Duplicate or conflicting detail key.');
    rowKeys.add(rowKey);
    if (row.sourceAmount !== null) decimalWire(row.sourceAmount);
    decimalWire(row.adjustmentAmount);
    const key = `${row.costGroupId}:${row.natureId}`;
    natures.set(key, (natures.get(key) ?? zero()).add(decimalWire(row.finalAmount)));
    rows += row.count;
  }
  if (!Number.isSafeInteger(rows) || rows !== data.physicalLines) throw new Error('Unmatched source-line count.');
  const allowed = new Set(job.companyCode === '2000' ? ['ADUM','PASAR'] : ['HPP','ADUM','PASAR']);
  const natureKeys = new Set<string>();
  const groups = new Map<string, Amount>();
  for (const n of data.natureTotals) {
    const key = `${n.costGroupId}:${n.natureId}`;
    const amount = decimalWire(n.amount);
    if (!id(n.costGroupId) || !id(n.natureId) || !label(n.natureCode) ||
        !allowed.has(n.groupCode) || natureKeys.has(key) || !amount.equals(natures.get(key) ?? zero())) {
      throw new Error('Detail and nature totals do not reconcile.');
    }
    natureKeys.add(key);
    groups.set(n.groupCode, (groups.get(n.groupCode) ?? zero()).add(amount));
  }
  if ([...natures.keys()].some(k => !natureKeys.has(k))) throw new Error('Detail without corresponding nature.');
  const groupKeys = new Set<string>();
  let total = zero();
  for (const g of data.groupTotals) {
    const amount = decimalWire(g.amount);
    if (!allowed.has(g.group) || groupKeys.has(g.group) || !amount.equals(groups.get(g.group) ?? zero())) {
      throw new Error('Nature and group totals do not reconcile.');
    }
    if (!decimalWire(controlMap.get(g.group + '_NATURE_RECONCILIATION')!.amount).equals(amount)) {
      throw new Error('Group amount does not match its nature control.');
    }
    groupKeys.add(g.group);
    total = total.add(amount);
  }
  if (groupKeys.size !== allowed.size || !total.equals(decimalWire(data.companyTotal))) {
    throw new Error('Group and company totals do not reconcile.');
  }
  return { digest: reportedDigest, body: data };
}
