// Percentages are stored as integer basis points: 100% = 10,000.
// An empty array preserves the existing single-cost-center workflow.
export type CostCenterAllocation = { costCenter: string; basisPoints: number };
export type CostCenterAllocationDraft = { costCenter: string; percentage: string };
export const MAX_COST_CENTERS = 20;

export function validateCostCenterAllocations(value: unknown): CostCenterAllocation[] {
  if (!Array.isArray(value)) throw new Error('Format pembagian Cost Center tidak valid.');
  if (value.length === 0) return [];
  if (value.length < 2 || value.length > MAX_COST_CENTERS) {
    throw new Error('Pembagian memerlukan 2–20 Cost Center.');
  }
  const used = new Set<string>();
  let sum = 0;
  const result: CostCenterAllocation[] = [];
  for (const row of value) {
    const costCenter = typeof row?.costCenter === 'string' ? row.costCenter.trim() : '';
    const basisPoints = row?.basisPoints;
    if (!/^[0-9A-Za-z]{1,10}$/.test(costCenter)) throw new Error('Isi setiap Cost Center dengan kode SAP yang valid (maks. 10 karakter).');
    const key = costCenter.toUpperCase();
    if (used.has(key)) throw new Error('Cost Center tidak boleh duplikat.');
    if (!Number.isInteger(basisPoints) || basisPoints <= 0 || basisPoints >= 10000) throw new Error('Isi setiap persentase lebih dari 0% dan kurang dari 100%.');
    used.add(key);
    sum += basisPoints;
    result.push({ costCenter, basisPoints });
  }
  if (sum !== 10000) throw new Error('Total pembagian Cost Center harus tepat 100%.');
  return result;
}

export function percentageBasisPoints(value: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

export function parseAllocationDraft(rows: CostCenterAllocationDraft[]): CostCenterAllocation[] {
  return validateCostCenterAllocations(rows.map(row => ({costCenter: row.costCenter, basisPoints: percentageBasisPoints(row.percentage)})));
}

type Master = { costCenter?: string | null; costCenterAllocations?: unknown; kdAkunBiaya: string };
type JournalDetail = { id?: number; costCenter?: string; kdAkunBiaya?: string; amount: number; headerText?: string; lineText?: string; keterangan?: string };

export function costCenterAllocationLabel(item: Pick<Master, 'costCenter' | 'costCenterAllocations'>): string {
  const rows = Array.isArray(item.costCenterAllocations) ? item.costCenterAllocations as CostCenterAllocation[] : [];
  return rows.length ? rows.map(row => `${row.costCenter} (${row.basisPoints / 100}%)`).join(', ') : item.costCenter || '-';
}

// Existing period-level detail is authoritative. Only generate rows if no
// detail exists. Integer rounding uses the largest-remainder method, so the
// total of every expense row equals the rounded accrual amount exactly.
export function accrualJournalDetails(item: Master, existing: JournalDetail[], amount: number): JournalDetail[] {
  if (existing.length > 0) return existing;
  const allocations = validateCostCenterAllocations(item.costCenterAllocations ?? []);
  if (allocations.length === 0) return [];
  const rounded = Math.round(Math.abs(amount));
  if (!Number.isSafeInteger(rounded)) throw new Error('Nominal accrual tidak valid untuk pembagian Cost Center.');
  const total = BigInt(rounded);
  const divisor = BigInt(10000);
  const parts = allocations.map((row, index) => {
    const scaled = total * BigInt(row.basisPoints);
    return { row, index, amount: Number(scaled / divisor), remainder: Number(scaled % divisor) };
  });
  const residual = rounded - parts.reduce((sum, part) => sum + part.amount, 0);
  const order = [...parts].sort((a,b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < residual; i++) order[i].amount++;
  return parts.filter(part => part.amount > 0).map(part => ({
    kdAkunBiaya: item.kdAkunBiaya,
    costCenter: part.row.costCenter,
    amount: part.amount,
  }));
}

// Monthly accrual is a movement, not an opening balance or a cumulative total.
// Missing/zero periods produce no routine journal, even if other months or saldoAwal are positive.
const JOURNAL_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export function selectAccrualJournalPeriod<T extends { bulan: string; tahun: number; amountAccrual: number }>(periods: readonly T[] | undefined, postingDate: Date): T | undefined {
  const expectedMonth = JOURNAL_MONTHS[postingDate.getMonth()];
  const expectedYear = postingDate.getFullYear();
  if (!expectedMonth || !Number.isFinite(expectedYear)) return undefined;
  const active = periods?.find(p => p.bulan.trim() === `${expectedMonth} ${expectedYear}` && p.tahun === expectedYear);
  return active && Number.isFinite(active.amountAccrual) && active.amountAccrual !== 0 ? active : undefined;
}
