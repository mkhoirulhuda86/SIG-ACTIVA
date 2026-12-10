import * as XLSX from 'xlsx';
import { periodValid, type CostLine } from './report';

import { heading, unclassified } from './groups';
import type { Snapshot } from './snapshot';

type Grid = unknown[][];
const label = (x: unknown) => typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : '';
const norm = (x: unknown) => label(x).toUpperCase();
const toCents = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * 100_000_000);
const code = (x: unknown) => typeof x === 'number' || typeof x === 'string' ? String(x).trim() : '';

export function readPlantGrid(grid: Grid) {
  if (!grid.slice(0, 5).some(row => row.some(value => /\bRP\s+JUTA\b/i.test(label(value))))) {
    throw new Error('Satuan “Rp Juta” tidak ditemukan pada judul sheet GHOPO.');
  }
  const h = grid.slice(0, 12).findIndex(row => row.some(x => ['ACCOUNT','AKUN'].includes(norm(x))) && row.some(x => norm(x) === 'KETERANGAN'));
  if (h < 0 || !grid[h + 1]) throw new Error('Header akun dan plant tidak ditemukan.');
  const glCol = grid[h].findIndex(x => ['ACCOUNT','AKUN'].includes(norm(x)));
  const nameCol = grid[h].findIndex(x => norm(x) === 'KETERANGAN');
  const totals = grid[h].map((x, i) => norm(x) === 'TOTAL' ? i : -1).filter(i => i >= 0);
  if (totals.length !== 1) throw new Error('Kolom Total tidak unik.');
  const plants = grid[h + 1].flatMap((x, i) => {
    const m = label(x).match(/^(.+?)\s+(\d{4})$/);
    return m ? [{ column: i, code: m[2], name: m[1] }] : [];
  });
  if (plants.length < 2 || new Set(plants.map(x => x.code)).size !== plants.length) throw new Error('Header plant tidak lengkap atau duplikat.');
  const rows: CostLine[] = [], accounts = new Set<string>();
  let totalCents = 0, blankCells = 0;
  let group = unclassified, costType = '';
  for (let i = h + 2; i < grid.length; i++) {
    const gl = code(grid[i][glCol]);
    if (!/^\d{8}$/.test(gl)) {
      if (/^(VAR|FIXED)$/i.test(gl)) { group=unclassified; costType=''; }
      else if (/^TOTAL$/i.test(gl)) { group=unclassified; costType=''; }
      else {
        const section = heading(label(grid[i][glCol]) || label(grid[i][nameCol]));
        if (section) { group=section.name; costType=section.type; }
        else if (label(grid[i][glCol]) || label(grid[i][nameCol])) { group=unclassified; costType=''; }
      }
      continue;
    }
    const name = label(grid[i][nameCol]);
    if (!name || accounts.has(gl)) throw new Error(`Nama akun kosong atau G/L duplikat pada baris ${i + 1}.`);
    accounts.add(gl);
    let sourceSum = 0;
    for (const plant of plants) {
      const raw = grid[i][plant.column];
      if (raw == null || raw === '') { blankCells++; continue; }
      if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isSafeInteger(toCents(raw))) {
        throw new Error(`Nilai tidak valid atau rumus belum dihitung: akun ${gl}, plant ${plant.code}.`);
      }
      const cents = toCents(raw);
      rows.push({ account: gl, accountName: name, plant: plant.code, plantName: plant.name, cents, group, costType });
      sourceSum += raw; totalCents += cents;
    }
    const total = grid[i][totals[0]];
    if (((total == null || total === '') && Math.abs(sourceSum) > 1e-10) ||
        (total != null && total !== '' && (typeof total !== 'number' || !Number.isFinite(total) || Math.abs(total - sourceSum) > 0.000001))) {
      throw new Error(`Total akun ${gl} tidak sama dengan jumlah plant pada baris ${i + 1}.`);
    }
  }
  if (!rows.length || rows.length > 10000 || !Number.isSafeInteger(totalCents) || !rows.some(x => x.cents !== 0)) throw new Error('Rincian GHOPO kosong, tidak wajar, atau belum dihitung.');
  return { rows, totalCents, blankCells, plantCount: plants.length, accountCount: accounts.size, header:h, glColumn:glCol, nameColumn:nameCol };
}

function boundZip(bytes: ArrayBuffer, original: boolean) {
  const v = new DataView(bytes);
  const fail = () => {throw new Error('Struktur atau ukuran isi workbook tidak didukung.');};
  if (v.byteLength < 22 || v.getUint32(0,true) !== 0x04034b50) fail();
  let footer = -1;
  for (let i=v.byteLength-22; i>=Math.max(0,v.byteLength-65557); i--) {
    if (v.getUint32(i,true) === 0x06054b50 && i+22+v.getUint16(i+20,true)===v.byteLength) {footer=i;break;}
  }
  if (footer<0 || v.getUint16(footer+4,true) || v.getUint16(footer+6,true)) fail();
  const entries=v.getUint16(footer+10,true), size=v.getUint32(footer+12,true);
  let pointer=v.getUint32(footer+16,true), expanded=0;
  if (!entries || entries>1024 || pointer+size!==footer) fail();
  for(let i=0;i<entries;i++){
    if(pointer+46>footer || v.getUint32(pointer,true)!==0x02014b50) fail();
    if(v.getUint16(pointer+8,true)&1) fail();
    expanded+=v.getUint32(pointer+24,true);
    if(expanded>100_000_000) fail();
    const nameLength=v.getUint16(pointer+28,true);
    const next=pointer+46+nameLength+v.getUint16(pointer+30,true)+v.getUint16(pointer+32,true);
    if(next>footer) fail();
    if (original) {
      const path=new TextDecoder().decode(new Uint8Array(bytes,pointer+46,nameLength)).toLowerCase();
      if (/^xl\/(vbaproject|activex\/|embeddings\/|externallinks\/|connections\.xml|querytables\/|macrosheets\/)/.test(path)) {
        throw new Error('File memiliki komponen aktif atau tautan eksternal. Gunakan hasil otomasi GHOPO mandiri.');
      }
    }
    pointer=next;
  }
  if(pointer!==footer) fail();
}
export async function parseClosing(bytes: ArrayBuffer, period: string, original = false) {
  if (!periodValid(period)) throw new Error('Periode harus YYYY-MM.');
  boundZip(bytes, original);
  let names: string[];
  try { names = XLSX.read(bytes, {type:'array',bookSheets:true,bookProps:true}).SheetNames; }
  catch { throw new Error('File Excel .xlsx tidak dapat dibaca.'); }
  if (original) {
    const actual=new Set(names.map(norm));
    if (!['GHOPO','COOIS','KOB1','KSB1','INPUT_CLOSING','STATUS_RUN'].every(name=>actual.has(name))) {
      throw new Error('Gunakan workbook asli dari otomasi GHOPO, bukan template atau rekap yang dibuat ulang.');
    }
  }
  const alias = `GHOPO ${period.slice(5)}.${period.slice(2,4)}`;
  const historical = names.find(s => norm(s) === alias);
  const sheet = historical ?? names.find(s => norm(s) === 'GHOPO');
  if (!sheet) throw new Error(`Sheet ${alias} / GHOPO tidak ditemukan atau formatnya tidak sesuai.`);
  const closing = !historical && names.find(s => norm(s) === 'INPUT_CLOSING');
  let selected: XLSX.WorkBook;
  try { selected = XLSX.read(bytes, {type:'array',sheets:closing?[sheet,closing]:[sheet],sheetRows:501,cellFormula:true}); }
  catch { throw new Error('Isi sheet GHOPO tidak dapat dibaca.'); }
  const current = selected.Sheets[sheet];
  if (!current?.['!ref']) throw new Error('Sheet GHOPO kosong.');
  const limits = XLSX.utils.decode_range(current['!ref']);
  if (limits.e.r >= 500 || limits.e.c >= 100) throw new Error('Ukuran sheet GHOPO melebihi batas yang didukung.');
  function read(cell: XLSX.CellObject | undefined) {
    if (!cell) return null;
    if (cell.t === 'e' || (cell.f && cell.v == null)) return Symbol('INVALID_FORMULA_RESULT');
    return cell.v;
  }
  const grid: Grid = Array.from({length: limits.e.r+1}, (_, r) =>
    Array.from({length: limits.e.c+1}, (_, c) => read(current[XLSX.utils.encode_cell({r,c})])));
  if (!historical) {
    const match = grid.slice(0,3).flat().map(label).join(' ').match(/\b20\d{2}-(0[1-9]|1[0-2])\b/);
    if (match?.[0] !== period) throw new Error('Periode dalam judul GHOPO berbeda dengan periode pilihan.');
    if (closing && norm(read(selected.Sheets[closing]?.A3)) !== 'INPUT LENGKAP') throw new Error('INPUT_CLOSING belum lengkap. Hitung ulang dan simpan Excel sebelum unggah.');
  }
  const parsed = readPlantGrid(grid);
  const snapshot: Snapshot = {
    grid:grid.map(row=>row.map(value=>typeof value==='string'||typeof value==='number'||typeof value==='boolean' ? value : null)),
    merges:(current['!merges']??[]).filter(({s,e})=>s.r>=0&&s.c>=0&&e.r<=limits.e.r&&e.c<=limits.e.c)
      .map(({s,e})=>[s.r+1,s.c+1,e.r+1,e.c+1]),
    header:parsed.header, glColumn:parsed.glColumn, nameColumn:parsed.nameColumn,
  };
  return { ...parsed, sheet, snapshot };
}
