import { requireFinanceWrite } from '@/lib/api-auth';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isHandak, isHandakGL } from '@/lib/accrual-journal-text';
import { handakPartnerPeriod, handakPeriodLabel, handakPeriodEnd, isHandakPartnerRow, parseHandakDate, parseHandakAmount } from '@/lib/accrual-handak-import';
import * as XLSX from 'xlsx';
import { broadcast } from '@/lib/sse';
import { sendPushToAll } from '@/lib/webpush';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_XML_ROWS = 10000;
const MAX_XML_CELLS = 300000;
const MAX_PROCESS_ROWS = 10000;

// Simple XML parser for SpreadsheetML format
function parseSpreadsheetML(xmlText: string): any[][] {
  const rows: any[][] = [];
  let totalCells = 0;
  
  // Extract all Row elements using regex (simpler than full XML parser)
  // Handle both <Row>...</Row> and self-closing <Row/>
  const rowRegex = /<Row[^>]*>([\s\S]*?)<\/Row>/g;
  let rowMatch;
  
  while ((rowMatch = rowRegex.exec(xmlText)) !== null) {
    if (rows.length >= MAX_XML_ROWS) {
      throw new Error(`XML terlalu besar: maksimum ${MAX_XML_ROWS} baris`);
    }

    const rowContent = rowMatch[1];
    const row: any[] = [];
    
    // Extract all Cell elements in this row
    // Handle both <Cell>...</Cell> and self-closing <Cell/>
    const cellRegex = /<Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Cell>)/g;
    let cellMatch;
    let currentIndex = 0;
    
    while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
      const cellAttributes = cellMatch[1];
      const cellContent = cellMatch[2] || '';
      
      // Check for ss:Index attribute (can be ss:Index="22" or Index="22")
      const indexMatch = cellAttributes.match(/ss:Index="(\d+)"/) || 
                         cellAttributes.match(/Index="(\d+)"/);
      if (indexMatch) {
        const targetIndex = parseInt(indexMatch[1], 10) - 1;
        if (targetIndex >= MAX_XML_CELLS) throw new Error('Index kolom XML terlalu besar');
        while (currentIndex < targetIndex) {
          row.push('');
          currentIndex++;
        }
      }
      
      // Extract Data element value
      // Handle both <Data ss:Type="...">value</Data> and <Data>value</Data>
      const dataMatch = cellContent.match(/<Data[^>]*>([\s\S]*?)<\/Data>/);
      let value = dataMatch ? dataMatch[1].trim() : '';
      
      // Handle DateTime format (e.g., "2026-01-19T00:00:00.000")
      const dateTimeMatch = value.match(/^(\d{4}-\d{2}-\d{2})T/);
      if (dateTimeMatch) {
        value = dateTimeMatch[1];
      }
      
      // Decode XML entities if any
      value = value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
      
      row.push(value);
      currentIndex++;
      totalCells++;

      if (totalCells > MAX_XML_CELLS) {
        throw new Error(`XML terlalu besar: maksimum ${MAX_XML_CELLS} cell`);
      }
    }
    
    // Only add row if it has at least one cell
    if (row.length > 0) {
      rows.push(row);
    }
  }
  
  return rows;
}

// Parse Excel file (.xlsx, .xls)
function parseExcelFile(buffer: ArrayBuffer): any[][] {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  
  // Convert to 2D array, keep raw values
  const rows: any[][] = XLSX.utils.sheet_to_json(worksheet, { 
    header: 1,
    raw: false, // Convert to strings for easier handling
    defval: '' // Default value for empty cells
  });
  
  return rows;
}

// Resolve SAP headers once per upload; never infer a financial field by position.
const SAP_HEADERS = {
  companyCode: 'Company Code',
  poNumber: 'Purchasing Document',
  costElement: 'Cost Element',
  amount: 'Value in Obj. Crcy',
  costCenter: 'Cost Center',
  headerText: 'Document Header Text',
  lineText: 'Text',
  partnerOrder: 'Partner order no.',
  partnerObject: 'CO partner object name',
  referenceDocument: 'RefDocNo',
  postingDate: 'Posting Date',
  coAreaAmount: 'Val/COArea Crcy',
  material: 'Material',
  materialDesc: 'Material Description',
  documentNumber: 'Document Number',
} as const;
type SapField = keyof typeof SAP_HEADERS;

function normalizeHeader(value: unknown): string {
  return String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\./g, '');
}

const SAP_HEADER_ALIASES: Partial<Record<SapField, string[]>> = {
  companyCode: ['CoCd'],
  poNumber: ['Purchasing Doc.'],
  postingDate: ['Pstng Date'],
  referenceDocument: ['Reference Document Number'],
};

function resolveSapHeaders(header: unknown[], globalImport: boolean, handakTarget = false) {
  const columns: Partial<Record<SapField, number>> = {};
  const duplicates: string[] = [];
  for (const [field, label] of Object.entries(SAP_HEADERS) as [SapField, string][]) {
    const normalized = [label, ...(SAP_HEADER_ALIASES[field] ?? [])].map(normalizeHeader);
    const matches = header.flatMap((value, index) => normalized.includes(normalizeHeader(value)) ? [index] : []);
    if (matches.length > 1) duplicates.push(label);
    else if (matches.length === 1) columns[field] = matches[0];
  }
  const missing: string[] = [];
  if (columns.amount === undefined) missing.push(SAP_HEADERS.amount);
  // A file without the normal references can be an authentic HANDAK report.
  const handakLayout = columns.companyCode !== undefined && columns.costCenter !== undefined &&
    columns.costElement !== undefined && columns.partnerObject !== undefined;
  if (columns.postingDate === undefined && !(handakLayout || handakTarget)) {
    missing.push('Posting Date (khusus HANDAK dapat menggunakan tanggal akhir periode yang tercantum pada CO partner object name atau periode yang dipilih)');
  }
  if (globalImport && columns.poNumber === undefined && columns.partnerOrder === undefined && !handakLayout) {
    missing.push('Purchasing Document atau Partner order no. (HANDAK: CoCd, Cost Center, Cost Element, CO partner object name)');
  }
  return { columns, missing, duplicates };
}

function sapValue(row: unknown[], columns: Partial<Record<SapField, number>>, field: SapField): string {
  const index = columns[field];
  return index === undefined ? '' : String(row[index] ?? '').trim();
}

function isSapTotalRow(row: unknown[], columns: Partial<Record<SapField, number>>): boolean {
  return row.every((value, index) =>
    index === columns.amount || index === columns.coAreaAmount || !String(value ?? '').trim());
}

function bulanKeyFromDate(d: Date) {
  const bulanNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${bulanNames[d.getMonth()]} ${d.getFullYear()}`;
}

async function findAccrualAndPeriode(params: {
  poNumber: string;
  partnerOrder?: string;
  companyCode?: string;
  costCenter?: string;
  headerText?: string;
  postingDate: Date;
}): Promise<
  | { accrualId: number; accrualNoPo: string | null; periodeId: number; periodeBulan: string }
  | { error: string }
> {
  const { poNumber, partnerOrder, companyCode, costCenter, headerText, postingDate } = params;
  const expectedBulan = bulanKeyFromDate(postingDate);
  const postingYear = postingDate.getFullYear();

  // A blank PO must match Assignment/Order (alokasi), never the generic text fallback.
  if (!poNumber) {
    if (!partnerOrder) return { error: 'Purchasing Document dan Partner order no. kosong' };
    const periodFilter = { bulan: expectedBulan, tahun: postingYear };
    const candidates = await prisma.accrual.findMany({
      where: {
        alokasi: partnerOrder,
        ...(companyCode ? { companyCode } : {}),
        periodes: { some: periodFilter },
      },
      select: {
        id: true,
        noPo: true,
        periodes: { where: periodFilter, select: { id: true, bulan: true }, take: 2 },
      },
      take: 2,
    });
    if (candidates.length === 1 && candidates[0].periodes.length === 1) {
      const candidate = candidates[0];
      return {
        accrualId: candidate.id,
        accrualNoPo: candidate.noPo,
        periodeId: candidate.periodes[0].id,
        periodeBulan: candidate.periodes[0].bulan,
      };
    }
    if (candidates.length > 1 || candidates.some(candidate => candidate.periodes.length > 1)) {
      return { error: `Match Assignment/Order ambigu: ${partnerOrder} (periode ${expectedBulan}).` };
    }
    return { error: `Assignment/Order ${partnerOrder} tidak ditemukan untuk periode ${expectedBulan} (company code ${companyCode || '-'}).` };
  }

  // 1) Primary match: by PO number
  if (poNumber) {
    const byPo = await prisma.accrual.findFirst({
      where: { noPo: poNumber },
      select: {
        id: true,
        noPo: true,
        periodes: {
          where: { bulan: expectedBulan, tahun: postingYear },
          select: { id: true, bulan: true },
          take: 1,
        },
      },
    });
    if (byPo?.periodes?.[0]) {
      return {
        accrualId: byPo.id,
        accrualNoPo: byPo.noPo,
        periodeId: byPo.periodes[0].id,
        periodeBulan: byPo.periodes[0].bulan,
      };
    }
    // Kalau PO ketemu tapi periode bulan tsb tidak ada, lanjut fallback (kemungkinan accrual periodenya beda range).
  }

  // 2) Fallback: match by (companyCode + costCenter + headerText + periode bulan)
  // Tujuan: jika accrual tidak punya noPo di sistem, tapi XML punya PO, tetap bisa ketemu item accrual yang tepat.
  // Optional headers may be absent in a custom layout. Do not broaden the
  // legacy text match to arbitrary accruals when any of its keys is missing.
  if (!companyCode || !costCenter || !headerText) {
    return { error: `PO ${poNumber} tidak ditemukan untuk periode ${expectedBulan}; fallback memerlukan Company Code, Cost Center dan Document Header Text.` };
  }
  const whereFallback: any = {
    periodes: {
      some: { bulan: expectedBulan, tahun: postingYear },
    },
  };
  if (companyCode) whereFallback.companyCode = companyCode;
  if (costCenter) whereFallback.costCenter = costCenter;
  if (headerText) whereFallback.headerText = headerText;

  const candidates = await prisma.accrual.findMany({
    where: whereFallback,
    select: {
      id: true,
      noPo: true,
      periodes: {
        where: { bulan: expectedBulan, tahun: postingYear },
        select: { id: true, bulan: true },
        take: 1,
      },
    },
    take: 5, // batasi: kita hanya butuh tahu unik / ambigu
  });

  if (candidates.length === 1 && candidates[0].periodes?.[0]) {
    return {
      accrualId: candidates[0].id,
      accrualNoPo: candidates[0].noPo,
      periodeId: candidates[0].periodes[0].id,
      periodeBulan: candidates[0].periodes[0].bulan,
    };
  }

  if (candidates.length > 1) {
    return {
      error:
        `Match ambigu (lebih dari 1 accrual) untuk periode ${expectedBulan}. ` +
        `Filter: companyCode=${companyCode || '-'}, costCenter=${costCenter || '-'}, headerText=${headerText || '-'}.`,
    };
  }

  return {
    error:
      `Accrual tidak ditemukan untuk periode ${expectedBulan}. ` +
      `Coba pastikan data accrual punya noPo atau minimal companyCode/costCenter/headerText sesuai XML.`,
  };
}

// Unique master and unique posting period only. A text match never creates a new master.
async function findHandakPeriod(postingDate: Date): Promise<
  | { accrualId: number; accrualNoPo: string | null; periodeId: number; periodeBulan: string }
  | { error: string }
> {
  const bulan = bulanKeyFromDate(new Date(postingDate.getUTCFullYear(), postingDate.getUTCMonth(), 1));
  const periodFilter = { bulan, tahun: postingDate.getUTCFullYear() };
  const candidates = await prisma.accrual.findMany({
    where: { companyCode: '7000', noPo: 'HANDAK', kdAkr: '21600024' },
    select: { id: true, noPo: true, periodes: { where: periodFilter, select: { id: true, bulan: true }, take: 2 } },
    take: 2,
  });
  if (candidates.length !== 1 || candidates[0].periodes.length !== 1) {
    return { error: `HANDAK: master/periode ${bulan} tidak ditemukan atau ambigu.` };
  }
  return { accrualId: candidates[0].id, accrualNoPo: candidates[0].noPo,
    periodeId: candidates[0].periodes[0].id, periodeBulan: candidates[0].periodes[0].bulan };
}

// POST - Import realisasi from XML or Excel file
export async function POST(request: NextRequest) {
  const auth = await requireFinanceWrite(request);
  if ('error' in auth) return auth.error;
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const periodeIdStr = formData.get('periodeId') as string | null;
    
    if (!file) {
      return NextResponse.json(
        { error: 'No file uploaded' },
        { status: 400 }
      );
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: `Ukuran file terlalu besar. Maksimum ${Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024))} MB` },
        { status: 413 }
      );
    }

    const fileName = file.name.toLowerCase();
    const isXml = fileName.endsWith('.xml');
    const isExcel = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');

    // Validate file type
    if (!isXml && !isExcel) {
      return NextResponse.json(
        { error: 'Invalid file type. Please upload an XML or Excel file (.xml, .xlsx, .xls)' },
        { status: 400 }
      );
    }

    // If periodeId is provided, verify it exists
    let targetPeriode: any = null;
    if (periodeIdStr) {
      const periodeId = parseInt(periodeIdStr, 10);
      if (!isNaN(periodeId)) {
        targetPeriode = await prisma.accrualPeriode.findUnique({
          where: { id: periodeId },
          include: { accrual: true }
        });
        
        if (!targetPeriode) {
          return NextResponse.json(
            { error: 'Periode tidak ditemukan' },
            { status: 404 }
          );
        }
      }
    }

    let rows: any[][];

    if (isXml) {
      // Parse XML file
      const text = await file.text();
      rows = parseSpreadsheetML(text);
    } else {
      // Parse Excel file
      const buffer = await file.arrayBuffer();
      rows = parseExcelFile(buffer);
    }
    
    if (rows.length < 2) {
      return NextResponse.json(
        { error: 'File must contain at least a header row and data rows' },
        { status: 400 }
      );
    }

    // Skip header row (index 0) and process data rows
    const dataRows = rows.slice(1);
    
    if (dataRows.length === 0) {
      return NextResponse.json(
        { error: 'No data rows found in XML file' },
        { status: 400 }
      );
    }

    if (dataRows.length > MAX_PROCESS_ROWS) {
      return NextResponse.json(
        { error: `Jumlah baris data terlalu besar. Maksimum ${MAX_PROCESS_ROWS} baris` },
        { status: 413 }
      );
    }

    const { columns, missing, duplicates } = resolveSapHeaders(rows[0], !targetPeriode, isHandak(targetPeriode?.accrual));
    if (missing.length || duplicates.length) {
      const problems = [
        ...(missing.length ? ['Header wajib tidak ditemukan: ' + missing.join(', ')] : []),
        ...(duplicates.length ? ['Header duplikat: ' + duplicates.join(', ')] : []),
      ];
      return NextResponse.json({ error: problems.join('; '), missingHeaders: missing, duplicateHeaders: duplicates }, { status: 400 });
    }

    const results: any[] = [];
    const errors: string[] = [];
    let successCount = 0;
    let errorCount = 0;
    let skippedCount = 0;

    // Process each row
    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      // SAP ALV total/subtotal rows contain amounts only, regardless of column order.
      if (isSapTotalRow(row, columns)) {
        skippedCount++;
        continue;
      }
      
      // Extract key fields
      const amountStr = sapValue(row, columns, 'amount'); // Value in Obj. Crcy
      const sourceDateStr = sapValue(row, columns, 'postingDate'); // Posting Date
      const costElement = sapValue(row, columns, 'costElement'); // Cost Element (Kode Akun Biaya)
      const costCenter = sapValue(row, columns, 'costCenter'); // Cost Center
      
      // Optional fields for keterangan
      const documentNumber = sapValue(row, columns, 'documentNumber'); // Document Number
      const headerText = sapValue(row, columns, 'headerText'); // Document Header Text
      const text = sapValue(row, columns, 'lineText'); // Text
      const material = sapValue(row, columns, 'material'); // Material
      const materialDesc = sapValue(row, columns, 'materialDesc'); // Material Description

      const poNumber = sapValue(row, columns, 'poNumber');
      const companyCode = sapValue(row, columns, 'companyCode');
      const partnerOrder = sapValue(row, columns, 'partnerOrder');
      const partnerObject = sapValue(row, columns, 'partnerObject');
      const referenceDocument = sapValue(row, columns, 'referenceDocument');
      const partnerMatch = isHandakPartnerRow({ poNumber, companyCode, partnerOrder, costCenter, partnerObject });
      const explicitHandak = poNumber.toUpperCase() === 'HANDAK';
      const handakCandidate = targetPeriode ? isHandak(targetPeriode.accrual) : partnerMatch || explicitHandak;
      if (handakCandidate && (!isHandakGL(costElement) || !costCenter || (companyCode && companyCode !== '7000'))) {
        errors.push(`Baris ${i + 2}: HANDAK memerlukan company 7000, Cost Center, dan salah satu dari tiga GL HANDAK yang diizinkan.`);
        errorCount++;
        continue;
      }
      const sourcePeriod = handakCandidate ? handakPartnerPeriod(partnerObject) : null;
      const targetHandakPeriod = handakCandidate && targetPeriode ? handakPeriodLabel(targetPeriode.bulan) : null;
      if (sourcePeriod && targetHandakPeriod && sourcePeriod.label !== targetHandakPeriod.label) {
        errors.push(`Baris ${i + 2}: periode pada CO partner object name tidak sama dengan periode HANDAK yang dipilih.`);
        errorCount++;
        continue;
      }
      const handakPeriod = sourcePeriod ?? targetHandakPeriod;
      const postingDateStr = sourceDateStr || (handakCandidate && handakPeriod ? handakPeriodEnd(handakPeriod) : '');

      // Validate required fields
      if (!amountStr || !postingDateStr) {
        errors.push(`Baris ${i + 2}: ${handakCandidate && !postingDateStr ? 'HANDAK tanpa Posting Date memerlukan bulan/tahun pada CO partner object name atau import dari periode HANDAK yang dipilih.' : 'Missing required fields (Amount or Posting Date)'}`);
        errorCount++;
        continue;
      }

      // Parse amount
      const amount = handakCandidate ? parseHandakAmount(amountStr) : parseFloat(amountStr.replace(/,/g, ''));
      if (amount === null || !Number.isFinite(amount) || amount === 0) {
        errors.push(`Baris ${i + 2}: Invalid amount value: ${amountStr}`);
        errorCount++;
        continue;
      }

      // Parse posting date
      let postingDate: Date;
      try {
        // Handle various date formats
        if (handakCandidate) {
          const parsed = parseHandakDate(postingDateStr, handakPeriod);
          if (!parsed) throw new Error('Tanggal HANDAK tidak valid, ambigu, atau tidak sesuai periode');
          postingDate = parsed;
        } else if (postingDateStr.includes('T')) {
          postingDate = new Date(postingDateStr);
        } else if (postingDateStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
          postingDate = new Date(postingDateStr + 'T00:00:00');
        } else {
          postingDate = new Date(postingDateStr);
        }
        
        if (isNaN(postingDate.getTime())) {
          throw new Error('Invalid date');
        }
      } catch (error) {
        errors.push(`Baris ${i + 2}: ${handakCandidate ? "Tanggal HANDAK tidak valid, ambigu, atau tidak sesuai periode" : "Invalid posting date format"}: ${postingDateStr}`);
        errorCount++;
        continue;
      }

      let periodeId: number;
      let accrualId: number;
      let periodeBulan: string;
      let handak = false;

      // If targetPeriode is provided, use it directly without matching
      if (targetPeriode) {
        periodeId = targetPeriode.id;
        accrualId = targetPeriode.accrual.id;
        periodeBulan = targetPeriode.bulan;
        handak = isHandak(targetPeriode.accrual);
      } else {
        // Global import: PO first, otherwise Assignment/Order. Only the exact
        // HANDAK partner object signature is allowed without either reference.
        if (!poNumber && !partnerOrder && !partnerMatch) {
          errors.push(`Baris ${i + 2}: Purchasing Document dan Partner order no. kosong`);
          errorCount++;
          continue;
        }

        const match = handakCandidate ? await findHandakPeriod(postingDate) : await findAccrualAndPeriode({
          poNumber: poNumber || '',
          partnerOrder: partnerOrder || undefined,
          companyCode: companyCode || undefined,
          costCenter: costCenter || undefined,
          headerText: headerText || undefined,
          postingDate,
        });

        if ('error' in match) {
          errors.push(`Baris ${i + 2}: ${match.error}`);
          errorCount++;
          continue;
        }

        periodeId = match.periodeId;
        accrualId = match.accrualId;
        periodeBulan = match.periodeBulan;
        if (handakCandidate) handak = true;
        else if (match.accrualNoPo?.trim().toUpperCase() === 'HANDAK') {
          const accrual = await prisma.accrual.findUnique({ where: { id: accrualId }, select: { companyCode: true, noPo: true, kdAkr: true } });
          handak = isHandak(accrual);
        }
      }

      const expectedHandakPeriod = handakCandidate ? bulanKeyFromDate(new Date(postingDate.getUTCFullYear(), postingDate.getUTCMonth(), 1)) : null;
      if (handak && (!handakCandidate || !isHandakGL(costElement) || periodeBulan !== expectedHandakPeriod)) {
        errors.push(`Baris ${i + 2}: HANDAK memerlukan GL 61310003, 61310001 atau 61310005 dan tanggal pada periode ${periodeBulan}.`);
        errorCount++;
        continue;
      }

      // Build keterangan from available fields (kept for backward compat)
      const keteranganParts: string[] = [];
      if (documentNumber) keteranganParts.push(`Doc: ${documentNumber}`);
      if (handak && referenceDocument) keteranganParts.push(`Ref: ${referenceDocument}`);
      if (handak && !sourceDateStr) keteranganParts.push(`Tanggal jurnal akhir periode: ${postingDateStr} (Posting Date tidak tersedia)`);
      if (material) keteranganParts.push(`Material: ${material}`);
      if (materialDesc) keteranganParts.push(`Desc: ${materialDesc}`);
      
      const keterangan = keteranganParts.length > 0 
        ? keteranganParts.join(' | ')
        : `Import dari XML - Baris ${i + 2}`;

      // Create realisasi entry
      try {
        const realisasi = await prisma.accrualRealisasi.create({
          data: {
            accrualPeriodeId: periodeId,
            tanggalRealisasi: postingDate,
            amount: amount,
            headerText: headerText || undefined,
            lineText: text || (handak ? partnerObject : '') || undefined,
            keterangan: keterangan,
            kdAkunBiaya: costElement || undefined,
            costCenter: costCenter || undefined,
          },
        });

        // Only a real Purchasing Document can populate noPo, never Partner order no.
        if (!targetPeriode && sapValue(row, columns, 'poNumber')) {
          const poNumber = sapValue(row, columns, 'poNumber');
          const accrual = await prisma.accrual.findUnique({
            where: { id: accrualId },
            select: { noPo: true }
          });
          
          if (poNumber && accrual && (!accrual.noPo || accrual.noPo.trim() === '')) {
            await prisma.accrual.update({
              where: { id: accrualId },
              data: { noPo: poNumber },
            });
          }
        }

        successCount++;
        results.push({
          row: i + 2,
          amount,
          postingDate: postingDateStr,
          periode: periodeBulan,
          realisasiId: realisasi.id,
          status: 'success',
        });
      } catch (error) {
        errors.push(`Baris ${i + 2}: Error creating realisasi - ${error instanceof Error ? error.message : 'Unknown error'}`);
        errorCount++;
      }
    }

    broadcast('accrual');
    sendPushToAll({ title: 'Import Realisasi Selesai', body: `${successCount} realisasi accrual berhasil diimport`, url: '/monitoring-accrual', priority: 'medium' }).catch(() => {});
    return NextResponse.json({
      message: `Import selesai: ${successCount} berhasil, ${errorCount} error`,
      successCount,
      errorCount,
      skippedCount,
      results,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    console.error('Error importing realisasi from XML:', error);
    return NextResponse.json(
      { 
        error: 'Failed to import realisasi from XML',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  }
}
