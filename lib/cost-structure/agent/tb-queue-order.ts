type JobKind = 'HPP_EXTRACT' | 'SETTLEMENT_ACTUAL' | 'COST_TB_EXTRACT';
type QueueState = { active?: boolean; oldest?: Date | null };
type QueueInputs = { hpp?: QueueState | null; settlement?: QueueState | null; tb?: QueueState | null; tbCapable: boolean };

export function desktopQueueDecision({ hpp, settlement, tb, tbCapable }: QueueInputs): { hasQueued: boolean; nextKind: JobKind | null } {
  // An already-running job occupies the SAP slot even for older agents that
  // cannot claim new TB work. Retain the HPP -> Settlement tie-break on equal timestamps.
  const all: Array<[JobKind, Date | null | undefined]> = [
    ['HPP_EXTRACT', hpp?.oldest], ['SETTLEMENT_ACTUAL', settlement?.oldest],
    ['COST_TB_EXTRACT', tbCapable ? tb?.oldest : null],
  ];
  const ready = all.filter((item): item is [JobKind, Date] => item[1] instanceof Date && Number.isFinite(item[1].valueOf()));
  ready.sort((a, b) => a[1].valueOf() - b[1].valueOf());
  return { hasQueued: Boolean(ready.length), nextKind: hpp?.active || settlement?.active || tb?.active ? null : ready[0]?.[0] ?? null };
}


// A SAP-independent revision still shares the device's job slot.
export function canClaimRevisionOnly({capable,hppActive,settlementActive,tbActive}: {
 capable:boolean;hppActive?:boolean;settlementActive?:boolean;tbActive?:boolean
}):boolean {
 return capable&&!hppActive&&!settlementActive&&!tbActive;
}

// Older agents omit the company; newer agents must reserve the same oldest company.
export function expectedTbCompanyMatches(expected:unknown, oldest:unknown):boolean {
  return expected===undefined||((expected==='2000'||expected==='7000')&&expected===oldest);
}

export function expectedTbRevisionMatches(expected:unknown, oldest:unknown):boolean {
  return expected===undefined||(typeof expected==='boolean'&&expected===oldest);
}
