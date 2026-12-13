// Analysis-only policy. Work in integer cents, keeping all signed offsets.
export const GAP_TARGET_PERCENT = BigInt(70);
const abs = (amount: bigint) => amount < BigInt(0) ? -amount : amount;

export type GapDriver = { key: string; delta: bigint; mandatory?: boolean };

export function wantsJournal(group: 'HPP' | 'ADUM' | 'PASAR', natureCode: string, selectedByPareto: boolean) {
  const mandatory = (group === 'HPP' ? ['H11', 'H13'] : ['N07', 'N09']).includes(natureCode);
  return mandatory || (group !== 'HPP' && selectedByPareto);
}

export function selectGapDrivers(gap: bigint, children: readonly GapDriver[]) {
  if (new Set(children.map(child => child.key)).size !== children.length) throw new Error('DUPLICATE_GAP_DRIVER');
  const ranked = [...children].sort((a,b) => {
    const magnitude = abs(b.delta) - abs(a.delta);
    return magnitude === BigInt(0) ? a.key.localeCompare(b.key) : magnitude > BigInt(0) ? 1 : -1;
  });
  const picked = ranked.filter(row => row.mandatory);
  let explained = picked.reduce((sum,row) => sum + row.delta,BigInt(0));
  const meetsTarget = () => gap !== BigInt(0) && abs(gap-explained) * BigInt(100) <= abs(gap) * (BigInt(100)-GAP_TARGET_PERCENT);
  // A zero net gap can contain offsetting movements. Do not emit a coverage percentage.
  if (gap !== BigInt(0)) for (const row of ranked) {
    if (meetsTarget()) break;
    if (row.mandatory || row.delta === BigInt(0)) continue;
    picked.push(row);
    explained += row.delta;
  }
  const residual = gap - explained;
  const denominator = abs(gap);
  const covered = denominator > abs(residual) ? denominator-abs(residual):BigInt(0);
  return {
    picked,
    explained,
    residual,
    coverageBasisPoints: denominator === BigInt(0) ? null : Number((covered*BigInt(10000) + denominator/BigInt(2))/denominator),
    meetsTarget: meetsTarget(),
  };
}
