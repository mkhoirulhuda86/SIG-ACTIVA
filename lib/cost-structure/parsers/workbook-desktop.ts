import * as XLSX from 'xlsx';
import { readFinal7000CoalReferences, readFinal7000DerivativeAllocations, readFinal7000PasarReversals } from './company-7000-final-references';
import { evaluateMature7000Control, recoverMature7000AdumTail, rincian7000Primary, type Mature7000Evidence } from './mature-7000-controls';
import { matchesFinal7000SummaryPeriod, readMatureWhrpgPrimary } from './mature-7000-references';
import { inspectCompany7000CcPeriod } from './company-7000-cc-scope';
import { parseAmount } from './amount';
import { detectSource, normalizeLabel, sourceDefinitions } from './source-registry';
import type { LogicalSourceCode, ParsedWorkbook, ParsedSourceRow } from './types';

// Prefer authoritative raw SAP columns before helper/formula columns when both are present.
const COA = ['ACCOUNT', 'ACCOUNT CODE', 'G/L ACCOUNT', 'GL ACCOUNT', 'COST ELEMENTS', 'COST ELEMENT', 'COA', 'KODE AKUN', 'AKUN', 'KODE', 'CE'];
const DESC = ['ACCOUNT DESCRIPTION', 'DESCRIPTION', 'G/L ACCOUNT LONG TEXT', 'GL DESCRIPTION', 'NAMA AKUN', 'DESKRIPSI', 'DESCR'];
const AMOUNT = ['AMOUNT', 'ACTUAL', 'ACTUAL AMOUNT', 'ACT COSTS', 'VALUE', 'NILAI', 'BALANCE', 'SALDO', 'ACT AMT'];
const COA_REQUIRED = new Set<LogicalSourceCode>(['TB', 'CC_PROD', 'CC_ADUM', 'CC_PASAR', 'CC_WHRPG']);
const RAW_FALLBACK = new Set<LogicalSourceCode>(['COAL', 'CLINKER_PURCHASE', 'SOLAR_PP_ORDER', 'OA_STAT']);
const AUDIT_ONLY = new Set<LogicalSourceCode>(['AUDIT_SI', 'AUDIT_GHOPO', 'AUDIT_DERIV', 'AUDIT_RINCIAN', 'AUDIT_CC_DRV', 'AUDIT_SI2000_DRV']);
const CONTROL_LABELS = new Set(['TOTAL', 'GRAND TOTAL', 'SUBTOTAL', 'DEBIT', 'OVER/UNDERABSORPTION', 'OVER/UND']);

type SheetMatrix = unknown[][];
type MatchedSheet = { name: string; rows: SheetMatrix; startRow: number };

const text = (value: unknown): string | null => {
  if (value == null) return null;
  if (typeof value === 'object' && value) {
    if ('result' in value) return text((value as { result: unknown }).result);
    if ('v' in value) return text((value as { v: unknown }).v);
  }
  return String(value).trim() || null;
};

const indexOf = (row: string[], aliases: string[]) => {
  const normalized = row.map((value) => normalizeLabel(value));
  for (const alias of aliases) {
    const index = normalized.indexOf(alias);
    if (index >= 0) return index;
  }
  return -1;
};

function isRepeatedSemanticHeader(values: unknown[], coaIndex: number, amountIndex: number) {
  if (coaIndex < 0 || amountIndex < 0) return false;
  const labels = values.map((value) => normalizeLabel(text(value) ?? '')).filter(Boolean);
  // Historical SAP exports can repeat the raw semantic header below helper-only headers.
  // The helper cells can be truncated (`Cost Ele` / `Act. Costs`), so detect the repeated
  // header from the complete row instead of requiring the selected helper cells to match.
  return labels.some((label) => COA.includes(label)) && labels.some((label) => AMOUNT.includes(label));
}

function normalizedControlLabel(value: string | null): string {
  return (value || '')
    .normalize('NFKC')
    .trim()
    .replace(/^\*+\s*/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function isKnownControlRow(description: string | null): boolean {
  return CONTROL_LABELS.has(normalizedControlLabel(description));
}

function extractCoa(value: unknown, header: string): string | null {
  const raw = text(value);
  if (!raw) return null;
  if (header === 'COST ELEMENTS' || header === 'COST ELEMENT') {
    const match = raw.match(/^\s*(\d{8})(?:\s|$)/);
    return match?.[1] ?? null;
  }
  return raw;
}

function descriptionFromCostElement(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  return raw.replace(/^\s*\d{8}\s*/, '').trim() || raw;
}

function loadWorkbook(bytes: Uint8Array): XLSX.WorkBook {
  // The verified SAP workbook contains many historical external-link cache parts. Excel opens
  // those packages, but ExcelJS can reject them while building its full workbook model. Phase C
  // only needs cell values from known logical sheets, so read the OOXML package directly with
  // SheetJS and never materialize external workbook caches as application worksheets.
  return XLSX.read(bytes, {
    type: 'array',
    cellFormula: true,
    cellDates: false,
    cellNF: false,
    cellStyles: false,
    bookVBA: false,
  });
}

function sheetMatrix(workbook: XLSX.WorkBook, sheetName: string): SheetMatrix {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet || !sheet['!ref']) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
  }) as SheetMatrix;
}

function sheetStartRow(workbook: XLSX.WorkBook, sheetName: string): number {
  const ref = workbook.Sheets[sheetName]?.['!ref'];
  return ref ? XLSX.utils.decode_range(ref).s.r + 1 : 1;
}

function hasMeaningfulRows(rows: SheetMatrix): boolean {
  return rows.some((row) => row.some((value) => text(value) !== null));
}

function preserveRawRows(sheet: MatchedSheet, code: LogicalSourceCode): ParsedSourceRow[] {
  const rows: ParsedSourceRow[] = [];
  let semanticHeaders: string[] = [];
  let oaRole: 'SUMMARY' | 'DERIVATIVE' | 'TRANSACTION' = 'SUMMARY';
  let scopedOaHeader = false;
  const scopedOaColumns = ['G/L ACCOUNT', 'COMPONENT TYPE', 'AMOUNT IN LOCAL CURRENCY',
    'COMPANY CODE', 'POSTING PERIOD', 'DOCUMENT NUMBER', 'POSTING DATE', 'PLANT'];
  sheet.rows.forEach((values, index) => {
    const sourceRowNumber = sheet.startRow + index;
    if (values.every((value) => text(value) === null)) return;
    const rawDataJson: Record<string, string | null> = Object.fromEntries(values.map((value, columnIndex) => [`COLUMN_${columnIndex + 1}`, text(value)]));
    if (code === 'AUDIT_SI' && normalizeLabel(sheet.name) === 'CS SIG') {
      // The final Company 2000 script writes section/total labels in A, nature in B,
      // and its cached thousand-rupiah amounts in C. Preserve the actual cell coordinates.
      const label = rawDataJson.COLUMN_1 ?? rawDataJson.COLUMN_2 ?? null;
      const key = normalizeLabel(label ?? '').replace(/&/g, ' ').replace(/\s+/g, ' ');
      rawDataJson.AUDIT_LABEL = key === 'TOTAL UMUM ADMINISTRASI' ? 'TOTAL ADUM'
        : key === 'TOTAL PEMASARAN' ? 'TOTAL PASAR' : label;
      rawDataJson.AUDIT_VALUE = rawDataJson.COLUMN_3 ?? null;
    }
    const labels = values.map((value) => normalizeLabel(text(value) ?? ''));
    if (code === 'OA_STAT') {
      if (labels.some((label) => label === 'DER' || label.includes('DERIVATIF'))) {
        oaRole = 'DERIVATIVE';
        semanticHeaders = [];
        scopedOaHeader = false;
      }
      const hasCompany = labels.includes('COMPANY CODE');
      const hasGl = labels.includes('G/L ACCOUNT') || labels.includes('GL ACCOUNT');
      const hasAmount = labels.includes('AMOUNT IN LOCAL CURRENCY');
      // A semantic transaction header always starts a transaction section, even when a DER block
      // appeared earlier in the worksheet. This fixes the verified July-2026 OA_STAT layout.
      if (hasGl && hasAmount) {
        semanticHeaders = labels;
        scopedOaHeader = scopedOaColumns.every((label, i) => labels[i] === label);
        if (hasCompany) oaRole = 'TRANSACTION';
      }
      const glIndex = semanticHeaders.findIndex((label) => label === 'G/L ACCOUNT' || label === 'GL ACCOUNT');
      const amountIndex = semanticHeaders.indexOf('AMOUNT IN LOCAL CURRENCY');
      const companyIndex = semanticHeaders.indexOf('COMPANY CODE');
      const periodIndex = semanticHeaders.findIndex((label) => label === 'POSTING PERIOD' || label === 'PERIOD');
      if (glIndex >= 0 && amountIndex >= 0 && /^\d{8}$/.test(text(values[glIndex]) ?? '')) {
        rawDataJson.ROLE_GL = text(values[glIndex]);
        rawDataJson.ROLE_AMOUNT = text(values[amountIndex]);
        // The same-job producer emits adjacent, explicitly tagged sections. Never
        // add the FBL derivative detail to the already-authoritative STAT DER line.
        const component = scopedOaHeader ? labels[1] : null;
        rawDataJson.ROLE = component === 'FBL DERIVATIVE' ? 'DERIVATIVE_DETAIL'
          : component === 'SUMMARY' || component === 'DERIVATIVE' || component === 'TRANSACTION'
            ? component : scopedOaHeader ? 'INVALID_COMPONENT' : oaRole;
        rawDataJson.COMPANY_CODE = companyIndex >= 0 ? text(values[companyIndex]) : null;
        rawDataJson.POSTING_PERIOD = periodIndex >= 0 ? text(values[periodIndex]) : null;
      } else {
        const gl = values.findIndex((value) => /^\s*\d{8}(?:\s|$)/.test(text(value) ?? ''));
        if (gl >= 0) {
          const glCode = (text(values[gl]) ?? '').trim().slice(0, 8);
          const candidate = values.slice(gl + 1).map(text).find((value) => value !== null && /^\(?-?[\d,.]+\)?-?$/.test(value));
          if (candidate) {
            rawDataJson.ROLE_GL = glCode;
            rawDataJson.ROLE_AMOUNT = candidate;
            rawDataJson.ROLE = oaRole;
          }
        }
      }
    }
    if (code === 'SOLAR_PP_ORDER') {
      if (labels.includes('MATERIAL') && labels.includes('PLANT')) semanticHeaders = labels;
      semanticHeaders.forEach((header, columnIndex) => { if (header) rawDataJson[header] = text(values[columnIndex]); });
      // The real SAP support sheet names this field `Cost Element`; expose the semantic alias used
      // by the Company-7000 adapter without changing the original raw columns.
      const costElement = rawDataJson['COST ELEMENT TEXT'] ?? rawDataJson['COST ELEMENT'];
      if (costElement) rawDataJson['COST ELEMENT TEXT'] = costElement;
    }
    if (code === 'CLINKER_PURCHASE' && sourceRowNumber >= 63 && sourceRowNumber <= 69 && rawDataJson.COLUMN_6 === null) {
      // The locked workbook rule is Excel SUM(F63:F69): the seven rows must exist, while blank
      // cells inside that range have Excel's numeric-zero semantics.
      rawDataJson.COLUMN_6 = '0';
    }
    rows.push({
      logicalSourceCode: code,
      originalSheetName: sheet.name,
      sourceRowNumber,
      coaCodeRaw: null,
      descriptionRaw: null,
      amountRaw: null,
      amount: null,
      sourceGroupRaw: null,
      rawDataJson,
    });
  });
  return rows;
}

export async function parseWorkbook(bytes: Uint8Array, companyCode: string, options: {
  final7000FormulaReferences?: boolean;
  fiscalScope7000?: { fiscalYear:number; fiscalPeriod:number; requireNativeCcCover?:boolean };
  mature7000?: { approvedStaleCover: boolean };
} = {}): Promise<ParsedWorkbook & { mature7000Controls?: Mature7000Evidence[] }> {
  const workbook = loadWorkbook(bytes);
  const rows: ParsedSourceRow[] = [];
  const issues: ParsedWorkbook['issues'] = [];
  const sources: ParsedWorkbook['sources'] = [];
  const matched = new Map<string, MatchedSheet[]>();
  const mature = companyCode === '7000' && options.mature7000;
  let adumTail: ParsedSourceRow[] = [];

  for (const sheetName of workbook.SheetNames) {
    if (normalizeLabel(sheetName) === 'META') continue;
    const definition = detectSource(sheetName, companyCode);
    if (!definition) continue;
    const sheet = { name: sheetName, rows: sheetMatrix(workbook, sheetName), startRow: sheetStartRow(workbook, sheetName) };
    matched.set(definition.code, [...(matched.get(definition.code) || []), sheet]);
  }

  if (mature) {
    const summary = matched.get('AUDIT_GHOPO');
    const scope = options.fiscalScope7000;
    if (!scope || !options.final7000FormulaReferences || summary?.length !== 1 ||
        !matchesFinal7000SummaryPeriod(workbook.Sheets[summary[0].name],scope.fiscalYear,scope.fiscalPeriod)) {
      issues.push({issueCode:'MATURE_7000_SCOPE_UNVERIFIED',severity:'ERROR',
        message:'TB matang tidak memiliki periode GHoPO final yang cocok dengan job.'});
    }
  }

  for (const definition of sourceDefinitions(companyCode)) {
    const sheets = matched.get(definition.code) || [];
    if (!sheets.length && definition.required) {
      issues.push({ issueCode: 'REQUIRED_SOURCE_MISSING', severity: 'ERROR', message: `Sumber wajib ${definition.code} tidak ditemukan.` });
    }
    if (sheets.length > 1) {
      issues.push({ issueCode: 'SOURCE_AMBIGUOUS', severity: 'ERROR', message: `Lebih dari satu worksheet cocok dengan ${definition.code}: ${sheets.map((sheet) => sheet.name).join(', ')}.` });
    }
    if (sheets.length !== 1) continue;

    const sheet = sheets[0];

    if(companyCode==='7000'&&definition.code.startsWith('CC_')&&options.fiscalScope7000){
      const scope=options.fiscalScope7000;
      const period=inspectCompany7000CcPeriod(sheet.rows,scope);
      if(period.status==='MISMATCH'){
        issues.push({issueCode:'CC_SOURCE_WRONG_PERIOD',severity:mature && mature.approvedStaleCover?'WARNING':'ERROR',message:
          definition.code+' ('+sheet.name+'): laporan SAP periode '+period.cover.from+
          '–'+period.cover.to+'/'+period.cover.year+' tidak cocok dengan job '+scope.fiscalPeriod+'/'+scope.fiscalYear+'.'});
      }else if(period.status==='AMBIGUOUS'||(period.status==='ABSENT'&&scope.requireNativeCcCover)){
        issues.push({issueCode:'CC_SOURCE_PERIOD_UNVERIFIED',severity:'ERROR',message:
          definition.code+' ('+sheet.name+'): tahun dan periode laporan SAP tidak dapat diverifikasi.'});
      }
    }

    if (AUDIT_ONLY.has(definition.code)) {
      const auditRows = preserveRawRows(sheet, definition.code);
      rows.push(...auditRows);
      sources.push({ code: definition.code, sheetName: sheet.name, rowCount: auditRows.length });
      continue;
    }

    if (companyCode === '2000' && definition.code === 'CC_PROD' && !hasMeaningfulRows(sheet.rows)) {
      issues.push({ issueCode: 'SOURCE_EMPTY', severity: 'INFO', message: `Sumber ${definition.code} terdeteksi sebagai worksheet kosong dan tidak berkontribusi pada Company 2000.` });
      sources.push({ code: definition.code, sheetName: sheet.name, rowCount: 0 });
      continue;
    }

    let headerRow = 0;
    let coa = -1;
    let desc = -1;
    let amount = -1;

    // SAP trial balance from S_PL0 uses two header rows. Select the SAP variance column,
    // not the formula/helper Amount in column I.
    const possibleFsColumn = (sheet.rows[1] ?? []).findIndex((v) => normalizeLabel(text(v) ?? '') === 'FS ITEM/ACCOUNT');
    const classicSapTb = definition.code === 'TB' && possibleFsColumn >= 0
      && normalizeLabel(text(sheet.rows[0]?.[possibleFsColumn + 3]) ?? '') === 'VARIANCE'
      && [1, 2, 3].every((offset) => normalizeLabel(text(sheet.rows[1]?.[possibleFsColumn + offset]) ?? '') === '1 IDR');
    if (classicSapTb) {
      headerRow = 2;
      coa = possibleFsColumn;
      amount = coa + 3;
    }
    // The local SAP Spreadsheet export includes a report cover page before the raw
    // columns. An assembled workbook can also have a helper header above this pair.
    // Prefer the paired native columns, without reading helper formulas or Credit.
    let nativeCc7000 = false;
    const is7000Cc = companyCode === '7000' && options.final7000FormulaReferences && definition.code.startsWith('CC_');
    if (is7000Cc) for (let i = 0; i < Math.min(sheet.rows.length, 200); i += 1) {
      const labels = sheet.rows[i].map(value => normalizeLabel(text(value) ?? ''));
      const element = labels.findIndex(label => label === 'COST ELEMENTS' || label === 'COST ELEMENT');
      if (element < 0) continue;
      const actual = labels.findIndex((label, column) => column > element
        && (label === 'ACT COSTS' || label === 'ACTUAL COSTS'));
      if (actual < 0) continue;
      headerRow = i + 1;
      coa = element;
      amount = actual;
      nativeCc7000 = true;
      break;
    }
    for (let rowIndex = 0; !classicSapTb && !nativeCc7000 && rowIndex < Math.min(sheet.rows.length, 30); rowIndex += 1) {
      const values = (sheet.rows[rowIndex] || []).map((value) => text(value) || '');
      // Historical TB exports use KODE for the full GL and KODE AKUN for its one-digit family.
      const coaIndex = indexOf(values, definition.code === 'TB'
        ? COA.filter((label) => label !== 'KODE AKUN').concat('KODE AKUN')
        : COA);
      const descIndex = indexOf(values, DESC);
      const rawCostIndex = definition.code.startsWith('CC_') && coaIndex >= 0
        && ['COST ELEMENTS', 'COST ELEMENT'].includes(normalizeLabel(values[coaIndex]))
        ? indexOf(values, ['ACT COSTS', 'ACTUAL COSTS']) : -1;
      const amountIndex = rawCostIndex >= 0 ? rawCostIndex : indexOf(values, AMOUNT);
      if (amountIndex >= 0 && (coaIndex >= 0 || descIndex >= 0)) {
        headerRow = rowIndex + 1;
        coa = coaIndex;
        desc = descIndex;
        amount = amountIndex;
        break;
      }
    }

    if (!headerRow) {
      if (RAW_FALLBACK.has(definition.code)) {
        const fallbackRows = preserveRawRows(sheet, definition.code);
        rows.push(...fallbackRows);
        // These source types have verified source-specific adapters. Raw preservation is
        // intentional and is no longer presented to users as a parser warning.
        sources.push({ code: definition.code, sheetName: sheet.name, rowCount: fallbackRows.length });
      } else {
        issues.push({
          issueCode: 'SOURCE_HEADER_NOT_FOUND',
          severity: definition.required ? 'ERROR' : 'WARNING',
          message: `Header tabular yang aman tidak ditemukan pada ${sheet.name}.`,
        });
        sources.push({ code: definition.code, sheetName: sheet.name, rowCount: 0 });
      }
      continue;
    }

    const headerValues = sheet.rows[headerRow - 1] || [];
    const headers = headerValues.map((value, index) => text(value) || `COLUMN_${index + 1}`);
    if (classicSapTb) {
      // D:F share the physical label "1 IDR"; preserve each column by its role.
      headers[coa + 1] = 'CURRENT YTD';
      headers[coa + 2] = 'PREVIOUS YTD';
      headers[amount] = 'VARIANCE';
    }
    const coaHeader = coa >= 0 ? normalizeLabel(headers[coa] || '') : '';
    let count = 0;

    for (let rowIndex = headerRow; rowIndex < sheet.rows.length; rowIndex += 1) {
      const values = sheet.rows[rowIndex] || [];
      if (values.every((value) => text(value) === null)) continue;
      // Some SAP exports repeat the semantic header immediately below a helper/formula
      // header. It is layout metadata, not an accounting row.
      if (isRepeatedSemanticHeader(values, coa, amount)) continue;

      const fs = classicSapTb ? text(values[coa]) : null;
      const gl = fs?.match(/\s+SGG\s*\/\s*(\d{8})\s*$/i);
      if (classicSapTb && !gl) {
        // Standard hierarchy, calculated P&L and footers are not G/L detail.
        // An eight-digit qualified FS account must never fall back to a helper.
        continue;
      }
      const coaRaw = classicSapTb ? gl?.[1] ?? null : coa >= 0 ? extractCoa(values[coa], coaHeader) : null;
      const descriptionRaw = classicSapTb ? fs?.slice(0, gl?.index).trim() || null : desc >= 0
        ? text(values[desc])
        : (coaHeader === 'COST ELEMENTS' || coaHeader === 'COST ELEMENT')
          ? descriptionFromCostElement(values[coa])
          : null;
      const amountValue = values[amount];
      const amountRaw = text(amountValue);
      const parsedAmount = parseAmount(amountValue);

      // Native Spreadsheet exports repeat page metadata in the cost-element
      // column. No posting amount and no GL means this is not a financial row.
      // In particular, keep a blank/malformed Debit visible to reconciliation.
      if (nativeCc7000 && !coaRaw && amountRaw === null && !isKnownControlRow(descriptionRaw)) continue;

      // SAP exports can retain helper-formula/cache cells far below the authoritative report.
      // If the authoritative COA, description, and amount fields are all empty, this is layout
      // metadata rather than an accounting row even when another helper column contains zero.
      if (COA_REQUIRED.has(definition.code) && !coaRaw && !descriptionRaw && amountRaw === null) continue;
      if (COA_REQUIRED.has(definition.code) && !coaRaw && !descriptionRaw && parsedAmount === '0') continue;

      const controlRow = !coaRaw && isKnownControlRow(descriptionRaw);
      const rawDataJson = Object.fromEntries(headers.map((header, index) => [header, text(values[index])]));
      rows.push({
        logicalSourceCode: definition.code,
        originalSheetName: sheet.name,
        sourceRowNumber: sheet.startRow + rowIndex,
        coaCodeRaw: coaRaw,
        descriptionRaw,
        amountRaw,
        amount: parsedAmount,
        sourceGroupRaw: null,
        rawDataJson,
      });
      count += 1;

      // The production Company-7000 CC reports append a Credit section after the
      // authoritative Debit population. Phase D controls use the first Debit only.
      if (companyCode === '7000' && definition.code.startsWith('CC_') && !coaRaw && normalizedControlLabel(descriptionRaw) === 'DEBIT') {
        // Manual final workbooks may append a correction after the final
        // Over/Under footer. Do not read the native SAP Credit population.
        if (mature && definition.code === 'CC_ADUM' && nativeCc7000) {
          const footer = sheet.rows[rowIndex+1] ?? [];
          if (normalizedControlLabel(text(footer[coa])) === 'OVER/UNDERABSORPTION') {
            const candidate: ParsedSourceRow[] = [];
            for (let next = rowIndex+2; next < sheet.rows.length; next++) {
              const tail = sheet.rows[next] ?? [];
              const code = extractCoa(tail[coa],coaHeader);
              const raw = text(tail[amount]), value = parseAmount(tail[amount]);
              if (!code || !/^6\d{7}$/.test(code) || value === null) break;
              candidate.push({logicalSourceCode:'CC_ADUM',originalSheetName:sheet.name,
                sourceRowNumber:sheet.startRow+next,coaCodeRaw:code,
                descriptionRaw:descriptionFromCostElement(tail[coa]),amountRaw:raw,amount:value,
                sourceGroupRaw:null,rawDataJson:Object.fromEntries(headers.map((h,i)=>[h,text(tail[i])]))});
            }
            adumTail = candidate;
          }
        }
        break;
      }

      // Report totals/subtotals are intentionally COA-less and must remain available for Phase D
      // reconciliation. They are not malformed detail rows.
      if (definition.code === 'TB' && coaRaw && /^[0-9]$/.test(coaRaw)) {
        issues.push({ issueCode: 'SOURCE_ROW_INVALID_COA', severity: 'ERROR', message: `Kode kelompok akun ${coaRaw} bukan nomor GL pada ${sheet.name} baris ${sheet.startRow + rowIndex}.`, rowIndex: rows.length - 1 });
      }
      if (COA_REQUIRED.has(definition.code) && !coaRaw && !controlRow) {
        issues.push({ issueCode: 'SOURCE_ROW_MISSING_COA', severity: 'ERROR', message: `COA kosong pada ${sheet.name} baris ${sheet.startRow + rowIndex}.`, rowIndex: rows.length - 1 });
      }
      if (amountRaw !== null && parsedAmount === null) {
        issues.push({ issueCode: 'SOURCE_ROW_INVALID_AMOUNT', severity: 'ERROR', message: `Amount tidak valid pada ${sheet.name} baris ${rowIndex + 1}.`, rowIndex: rows.length - 1 });
      }
    }
    if (classicSapTb && count === 0) {
      issues.push({ issueCode: 'SAP_TB_GL_MISSING', severity: 'ERROR', message: 'Laporan SAP TB tidak memuat baris akun GL yang dapat diverifikasi.' });
    }
    sources.push({ code: definition.code, sheetName: sheet.name, rowCount: count });
  }

  // Preserve every other non-empty worksheet as audit-only reference data. This is a
  // second pass on purpose: known Engine-1 parsing above remains byte-for-byte behaviorally
  // unchanged, while export/audit can still reproduce workbook reference sheets.
  for (const sheetName of workbook.SheetNames) {
    if (normalizeLabel(sheetName) === 'META' || detectSource(sheetName, companyCode)) continue;
    const sheet = { name: sheetName, rows: sheetMatrix(workbook, sheetName), startRow: sheetStartRow(workbook, sheetName) };
    if (!hasMeaningfulRows(sheet.rows)) continue;
    const referenceRows = preserveRawRows(sheet, 'AUDIT_REFERENCE');
    rows.push(...referenceRows);
    sources.push({ code: 'AUDIT_REFERENCE', sheetName: sheet.name, rowCount: referenceRows.length });
  }

  let mature7000Controls: Mature7000Evidence[] | undefined;
  if (mature && !issues.some(issue => issue.severity === 'ERROR')) {
    const recovered = recoverMature7000AdumTail(rows.filter(r=>r.logicalSourceCode==='CC_ADUM'),
      adumTail,rincian7000Primary(rows,'by umum'));
    rows.push(...recovered);
    const adm = sources.find(s=>s.code==='CC_ADUM');
    if(adm) adm.rowCount += recovered.length;
    if(recovered.length) issues.push({issueCode:'MATURE_7000_ADUM_TAIL_RECOVERED',severity:'INFO',
      message:'Baris GL setelah footer CC_ADUM diverifikasi terhadap Debit dan rincian biaya.'});
    const ghopo = matched.get('AUDIT_GHOPO')?.[0];
    const whrpg = matched.get('CC_WHRPG')?.[0];
    const verifiedWhrpg = ghopo && whrpg ? readMatureWhrpgPrimary(workbook.Sheets[ghopo.name], workbook.Sheets[whrpg.name]) : null;
    mature7000Controls = (['CC_PROD','CC_WHRPG'] as const).flatMap(source=>{
      const evidence = evaluateMature7000Control(rows,source,verifiedWhrpg);
      if(!evidence)return [];
      issues.push({issueCode:'MATURE_7000_DEBIT_AUDIT_WARNING',severity:'WARNING',message:
        source+' Debit '+evidence.rawDebitAmount+' (selisih '+evidence.rawDebitDifference+
        '), kontrol '+evidence.controlMode+' cocok '+evidence.primaryAmount+'.'});
      return [evidence];
    });
  }
  if (companyCode === '7000' && options.final7000FormulaReferences) {
    const detail=matched.get('AUDIT_RINCIAN')?.find(s=>normalizeLabel(s.name)==='RINCIAN BIAYA');
    if(detail)try{
      const moves=readFinal7000PasarReversals(workbook.Sheets[detail.name]);
      const drv=readFinal7000DerivativeAllocations(workbook.Sheets[detail.name]);
      for(const r of rows)if(r.logicalSourceCode==='AUDIT_RINCIAN'&&r.originalSheetName===detail.name){
        const m=moves.get(r.sourceRowNumber);
        const derivative=drv.get(r.sourceRowNumber);
        if(m){
          r.rawDataJson.FINAL_RECLASS_GL=m.gl;
          r.rawDataJson.FINAL_RECLASS_PASAR_INCREASE=m.pasarIncrease;
        }
        if(derivative){
          r.rawDataJson.FINAL_DRV_GL=derivative.gl;
          r.rawDataJson.FINAL_DRV_AMOUNT=derivative.amount;
          r.rawDataJson.FINAL_DRV_TB=derivative.tb;
        }
      }
    }catch(error){
      issues.push({issueCode:'FINAL_PASAR_RECLASS_INVALID',severity:'ERROR',
        message:error instanceof Error?error.message:'Reklas Pemasaran ke HPP tidak valid.'});
    }
    const summary = matched.get('AUDIT_GHOPO')?.find(s=>normalizeLabel(s.name)==='GHOPO');
    if (summary) try {
      const refs = readFinal7000CoalReferences(workbook.Sheets[summary.name]);
      if (refs) {
        const selected = rows.filter(r=>r.logicalSourceCode==='COAL' && refs.includes(r.sourceRowNumber));
        if (selected.length!==2) throw new Error('Baris sumber yang dirujuk GHoPO tidak lengkap.');
        for (const row of selected) row.rawDataJson.FINAL_COAL_SELECTED = 'GHOPO_FORMULA';
      }
    } catch (error) {
      issues.push({issueCode:'FINAL_COAL_REFERENCES_INVALID',severity:'ERROR',message:error instanceof Error?error.message:'Rujukan batubara GHoPO tidak valid.'});
    }
  }
  return { rows, issues, sources, ...(mature7000Controls ? { mature7000Controls } : {}) };
}
