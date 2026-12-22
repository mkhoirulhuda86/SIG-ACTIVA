// HANDAK uses one master/source of truth and multiple expense details per period.
// Scope to the existing Tuban (7000) item; never infer an allocation from totals.
export const HANDAK_GL_ACCOUNTS = [
  { code: '61310003', name: 'AMONIUM NITRAT CONS.' },
  { code: '61310001', name: 'DETONATOR CONSUMPT.' },
  { code: '61310005', name: 'DEMOTIN DYNAMITE CON' },
] as const;

type HandakKey = { companyCode?: string | null; noPo?: string | null; kdAkr?: string | null; costCenter?: string | null };
type Detail = { kdAkunBiaya?: string | null; costCenter?: string | null; amount: number; headerText?: string | null; lineText?: string | null };

export function isHandak(item?: HandakKey | null): boolean {
  return item?.companyCode === '7000' && item.noPo?.trim().toUpperCase() === 'HANDAK' && item.kdAkr === '21600024';
}

export function isHandakGL(code?: string | null): boolean {
  return typeof code === 'string' && HANDAK_GL_ACCOUNTS.some(gl => gl.code === code.trim());
}

export const HANDAK_GL_TEXT = HANDAK_GL_ACCOUNTS.map(gl => gl.code).join(' / ');

export function handakDetailError(item: HandakKey | null | undefined, entries: Detail[], expected?: number): string | null {
  if (!isHandak(item)) return null;
  const nonzero = entries.filter(d => d.amount !== 0);
  if (nonzero.some(d => !Number.isFinite(d.amount) || !isHandakGL(d.kdAkunBiaya))) {
    return 'HANDAK: lengkapi pembagian nominal ke GL 61310003, 61310001, atau 61310005 pada rincian periode sebelum download jurnal.';
  }
  if (expected !== undefined && Math.abs(nonzero.reduce((s, d) => s + Math.abs(d.amount), 0) - Math.abs(expected)) > 0.005) {
    return 'HANDAK: total rincian GL belum sama dengan nilai accrual periode. Lengkapi rincian sebelum download jurnal.';
  }
  return null;
}

// Group by GL and cost center, never place the total on an arbitrary expense GL.
// Round expense rows before computing the contra so the SAP journal always balances.
export function handakAccrualDetails(item: HandakKey, entries: Detail[], expected: number) {
  const error = handakDetailError(item, entries, expected);
  if (error) throw new Error(error);
  const groups = new Map<string, { kdAkunBiaya: string; costCenter: string; amount: number; headerText?: string; lineText?: string }>();
  for (const entry of entries) {
    if (!entry.amount) continue;
    const kdAkunBiaya = entry.kdAkunBiaya!.trim();
    const costCenter = accrualJournalCostCenter(item, entry);
    const key = JSON.stringify([kdAkunBiaya, costCenter]);
    const existing = groups.get(key);
    if (existing) existing.amount += Math.abs(entry.amount);
    else groups.set(key, { kdAkunBiaya, costCenter, amount: Math.abs(entry.amount), headerText: entry.headerText || undefined, lineText: entry.lineText || undefined });
  }
  return [...groups.values()]
    .sort((a, b) => HANDAK_GL_ACCOUNTS.findIndex(gl => gl.code === a.kdAkunBiaya) - HANDAK_GL_ACCOUNTS.findIndex(gl => gl.code === b.kdAkunBiaya))
    .map(row => ({ ...row, amount: Math.round(row.amount) })).filter(row => row.amount !== 0);
}

// SAP journal line text is limited to 50 characters (SGTXT).
// Keep the PO and posting-period suffix intact; only shorten the description.
const MAX_LINE_TEXT = 50;
const clean = (value?: string | null): string => (value ?? '').replace(/\s+/g, ' ').trim();

// Accrual is maintained in Activa: use its period detail, then its master.
type CostCenterSource = { costCenter?: string | null };
export function accrualJournalCostCenter(item: CostCenterSource, detail?: CostCenterSource | null): string {
  return (detail?.costCenter ?? '').trim() || (item.costCenter ?? '').trim();
}

// Realisasi reverses the SAP cost center, not the planned/master cost center.
// Empty source cost centers must stay empty; never invent a cost assignment.
export function realisasiJournalCostCenter(realisasi: CostCenterSource): string {
  return (realisasi.costCenter ?? '').trim();
}

type JournalAccrual = {
  id: number;
  companyCode?: string | null;
  noPo?: string | null;
  deskripsi?: string | null;
  kdAkr: string;
  kdAkunBiaya: string;
  costCenter?: string | null;
};

type JournalRealisasi = {
  tanggalRealisasi: string;
  amount: number;
  keterangan?: string | null;
  kdAkunBiaya?: string | null;
  costCenter?: string | null;
};

export function realisasiPostingDate(value: string): string {
  // The database stores a calendar date; do not shift the month in another timezone.
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
    throw new Error('Tanggal realisasi tidak valid.');
  }
  return match[1] + match[2] + match[3];
}

// Keep the existing grouping granularity; the exported SGTXT is independent of transaction notes.
function groupingDescriptionFor(item: JournalAccrual, realisasi: JournalRealisasi): string {
  return clean(realisasi.keterangan) || clean(item.deskripsi);
}

export function realisasiLineText(item: JournalAccrual, realisasi: JournalRealisasi, postingDate = realisasiPostingDate(realisasi.tanggalRealisasi)): string {
  // HANDAK is a synthetic PO key; the master description already identifies it.
  const prefix = ['blk', isHandak(item) ? '' : clean(item.noPo)].filter(Boolean).join(' ');
  const suffix = postingDate.slice(4, 6) + postingDate.slice(2, 4);
  const available = MAX_LINE_TEXT - prefix.length - suffix.length - 2;
  if (available < 0) throw new Error('Nomor PO terlalu panjang untuk line text jurnal.');
  const description = clean(item.deskripsi).slice(0, available).trimEnd();
  return [prefix, description, suffix].filter(Boolean).join(' ');
}

type Entry = { item: JournalAccrual; realisasi: JournalRealisasi };
type JournalRow = { account: string; amount: number; costCenter: string; postingDate: string; lineText: string };
type Group = { item: JournalAccrual; postingDate: string; lineText: string; costs: Map<string, { account: string; costCenter: string; amount: number }> };

// A combined export cannot share one line text across unrelated POs/months.
// Preserve the GL/cost-center mapping and balance each text group separately.
export function groupedRealisasiRows(entries: Entry[]): JournalRow[] {
  const groups = new Map<string, Group>();
  for (const { item, realisasi } of entries) {
    const error = handakDetailError(item, [realisasi]);
    if (error) throw new Error(error);
    if (isHandak(item) && realisasi.amount === 0) continue;
    const postingDate = realisasiPostingDate(realisasi.tanggalRealisasi);
    const lineText = realisasiLineText(item, realisasi, postingDate);
    const groupKey = JSON.stringify([item.id, item.kdAkr, postingDate.slice(0, 6), isHandak(item) ? clean(item.deskripsi) : groupingDescriptionFor(item, realisasi)]);
    let group = groups.get(groupKey);
    if (!group) {
      group = { item, postingDate, lineText, costs: new Map() };
      groups.set(groupKey, group);
    }
    if (postingDate > group.postingDate) group.postingDate = postingDate;
    const account = isHandak(item) ? clean(realisasi.kdAkunBiaya) : realisasi.kdAkunBiaya || item.kdAkunBiaya || '';
    const costCenter = realisasiJournalCostCenter(realisasi);
    const key = JSON.stringify([account, costCenter]);
    const cost = group.costs.get(key);
    const amount = Math.abs(realisasi.amount);
    if (cost) cost.amount += amount;
    else group.costs.set(key, { account, costCenter, amount });
  }

  const rows: JournalRow[] = [];
  // Allocate rounding cumulatively per expense GL/CC across text groups.
  // This retains the prior rounded expense account totals after subdivision.
  const accumulated = new Map<string, number>();
  for (const group of groups.values()) {
    const costs: JournalRow[] = [];
    const costEntries = [...group.costs.entries()];
    if (isHandak(group.item)) costEntries.sort((a, b) => HANDAK_GL_ACCOUNTS.findIndex(gl => gl.code === a[1].account) - HANDAK_GL_ACCOUNTS.findIndex(gl => gl.code === b[1].account));
    for (const [key, cost] of costEntries) {
      const previous = accumulated.get(key) ?? 0;
      const current = previous + cost.amount;
      accumulated.set(key, current);
      const amount = Math.round(current) - Math.round(previous);
      if (!amount) continue;
      costs.push({ account: cost.account, amount: -amount, costCenter: cost.costCenter, postingDate: group.postingDate, lineText: group.lineText });
    }
    if (costs.length === 0) continue;
    const total = -costs.reduce((sum, row) => sum + row.amount, 0);
    rows.push({ account: group.item.kdAkr, amount: total, costCenter: '', postingDate: group.postingDate, lineText: group.lineText }, ...costs);
  }
  return rows;
}
