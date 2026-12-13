export type CostNavigationItem = {
  id: string;
  label: string;
  href?: string;
  requireAdmin?: boolean;
  children?: CostNavigationItem[];
};

export const costStructureNavigation: CostNavigationItem[] = [
  { id: 'cost-dashboard', label: 'Dashboard', href: '/cost-structure' },
  { id: 'cost-upload', label: 'Sumber Data TB', href: '/cost-structure/upload' },
  { id: 'cost-monthly', label: 'Cost Structure Bulanan', href: '/cost-structure/monthly' },
  { id: 'cost-fluctuation', label: 'Analisis Fluktuasi', href: '/cost-fluctuation' },
  {
    id: 'cost-analysis-review',
    label: 'Analisis & Review',
    children: [
      { id: 'cost-commentary', label: 'Commentary', href: '/cost-fluctuation/commentary' },
      { id: 'cost-review', label: 'Review Analitis', href: '/cost-fluctuation/review' },
      { id: 'cost-readiness', label: 'Historical Readiness', href: '/cost-fluctuation/readiness' },
    ],
  },
];

const cycleNavigation: CostNavigationItem[] = [
  { id: 'cost-cycle-process', label: 'Proses Cycle', href: '/cost-structure/cycle' },
  { id: 'cost-cycle-history', label: 'Riwayat Cycle', href: '/cost-structure/cycle/history' },
  {
    id: 'cost-cycle-master',
    label: 'Master CC & Reference',
    href: '/cost-structure/cycle/master',
    requireAdmin: true,
  },
];

export const closingMenu = { group: 'Cost Accounting', label: 'Proses Closing', href: '/cost-structure/cycle' } as const;
export const closingNavigation: CostNavigationItem[] = [
  { id: 'closing-update-cycle', label: 'Update Cycle SAP', children: cycleNavigation },
];

export function isCostWorkspacePath(pathname: string): boolean {
  if (pathname === '/cost-structure/cycle' || pathname.startsWith('/cost-structure/cycle/')) return false;
  return pathname === '/cost-structure' || pathname.startsWith('/cost-structure/') ||
    pathname === '/cost-fluctuation' || pathname.startsWith('/cost-fluctuation/');
}

const exactOnlyRoutes = new Set([
  '/cost-structure',
  '/cost-structure/cycle',
  '/cost-fluctuation',
]);

export function navigationPathMatches(href: string | undefined, pathname: string): boolean {
  if (!href) return false;
  if (href === pathname) return true;
  return !exactOnlyRoutes.has(href) && pathname.startsWith(`${href}/`);
}

export function navigationContainsPath(item: CostNavigationItem, pathname: string): boolean {
  return navigationPathMatches(item.href, pathname) || item.children?.some((child) => navigationContainsPath(child, pathname)) === true;
}

export function openNavigationIds(items: CostNavigationItem[], pathname: string): string[] {
  const openIds: string[] = [];
  const visit = (item: CostNavigationItem): boolean => {
    const childContainsPath = item.children?.some(visit) === true;
    if (childContainsPath) openIds.push(item.id);
    return navigationPathMatches(item.href, pathname) || childContainsPath;
  };
  items.forEach(visit);
  return openIds;
}

export function visibleNavigationItems(items: CostNavigationItem[], admin: boolean): CostNavigationItem[] {
  return items
    .filter((item) => !item.requireAdmin || admin)
    .map((item) => ({
      ...item,
      children: item.children ? visibleNavigationItems(item.children, admin) : undefined,
    }));
}
