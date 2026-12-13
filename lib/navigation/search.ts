export type MenuSearchNode = {
  label: string;
  href?: string;
  disclosureOnly?: boolean;
  children?: readonly MenuSearchNode[];
};

export type MenuDestination = {
  label: string;
  href: string;
  trail: string;
};

// Only consume the same already-filtered menu groups the sidebar renders.
export function menuDestinations(groups: readonly { label: string; items: readonly MenuSearchNode[] }[]): MenuDestination[] {
  const results = new Map<string, MenuDestination>();
  const visit = (items: readonly MenuSearchNode[], trail: string[]) => {
    for (const item of items) {
      if (item.href && !item.disclosureOnly && !results.has(item.href)) {
        results.set(item.href, { label: item.label, href: item.href, trail: trail.join(' › ') });
      }
      if (item.children) visit(item.children, [...trail, item.label]);
    }
  };
  for (const group of groups) visit(group.items, [group.label]);
  return [...results.values()];
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function searchMenu(destinations: readonly MenuDestination[], query: string): MenuDestination[] {
  const normalized = normalize(query);
  if (!normalized) return [...destinations];
  const terms = normalized.split(' ');
  return destinations.flatMap(destination => {
    const label = normalize(destination.label);
    const context = normalize(`${destination.trail} ${destination.href}`);
    if (!terms.every(term => label.includes(term) || context.includes(term))) return [];
    const rank = label === normalized ? 0 : label.startsWith(normalized) ? 1 : terms.every(term => label.includes(term)) ? 2 : 3;
    return [{ destination, rank }];
  }).sort((a, b) => a.rank - b.rank).map(({ destination }) => destination);
}
