// SAP journal line text is limited to 50 characters (SGTXT).
// Keep the PO and posting-period suffix intact; only shorten the description.
const MAX_LINE_TEXT = 50;
const clean = (value?: string | null): string => (value ?? '').replace(/\s+/g, ' ').trim();

type JournalAccrual = {
  id: number;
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
  const prefix = ['blk', clean(item.noPo)].filter(Boolean).join(' ');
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
    const postingDate = realisasiPostingDate(realisasi.tanggalRealisasi);
    const lineText = realisasiLineText(item, realisasi, postingDate);
    const groupKey = JSON.stringify([item.id, item.kdAkr, postingDate.slice(0, 6), groupingDescriptionFor(item, realisasi)]);
    let group = groups.get(groupKey);
    if (!group) {
      group = { item, postingDate, lineText, costs: new Map() };
      groups.set(groupKey, group);
    }
    if (postingDate > group.postingDate) group.postingDate = postingDate;
    const account = realisasi.kdAkunBiaya || item.kdAkunBiaya || '';
    const costCenter = realisasi.costCenter || item.costCenter || '';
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
    for (const [key, cost] of group.costs) {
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
