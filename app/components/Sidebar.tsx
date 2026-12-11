'use client';

import { LayoutDashboard, FileText, TrendingUp, Clock, Users, ShieldCheck, X, ChevronRight, ChevronDown, Layers3, ClipboardList, Settings, ChartNoAxesCombined } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import { isAdmin, getCurrentUserRole, type UserRole } from '../utils/rolePermissions';
import { cn } from '@/lib/utils';
import { HPP_ROUTE, canReadHpp, isHppPath } from '@/lib/hpp/access';
import { Separator } from './ui/separator';
import { ScrollArea } from './ui/scroll-area';
import { Badge } from './ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip';
import {
  closingNavigation,
  costStructureAdminNavigation,
  costStructureNavigation,
  navigationContainsPath,
  openNavigationIds,
  visibleNavigationItems,
  type CostNavigationItem,
} from '@/lib/cost-structure/sidebar-navigation';

interface SubMenuItem {
  id?: string;
  label: string;
  href?: string;
  requireAdmin?: boolean;
  children?: SubMenuItem[];
}

type MenuGroup = 'General' | 'Financial Accounting' | 'Cost Accounting' | 'Admin';

interface MenuItem {
  group: MenuGroup;
  icon: React.ElementType;
  label: string;
  href: string;
  requireAdmin: boolean;
  badge: string | null;
  children?: SubMenuItem[];
}

// Keep hover and keyboard-focus motion consistent across every sidebar depth.
const ENTRY_CLASS = 'group/sidebar-entry transition-colors duration-200 motion-reduce:transition-none';
const LABEL_CLASS = 'min-w-0 flex-1 leading-tight motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out motion-safe:group-hover/sidebar-entry:translate-x-1 motion-safe:group-focus-within/sidebar-entry:translate-x-1';
const ICON_CLASS = 'shrink-0 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/sidebar-entry:scale-110 motion-safe:group-focus-within/sidebar-entry:scale-110';
const FOCUS_CLASS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring';

const MENU_GROUPS: readonly MenuGroup[] = ['General', 'Financial Accounting', 'Cost Accounting', 'Admin'];

const menuItems: MenuItem[] = [
  { group: 'General', icon: LayoutDashboard, label: 'Dashboard', href: '/', requireAdmin: false, badge: null },
  { group: 'General', icon: FileText, label: 'Laporan Material', href: '/laporan-material', requireAdmin: false, badge: null },
  {
    group: 'Financial Accounting',
    icon: FileText,
    label: 'Fluktuasi OI/EXP',
    href: '/fluktuasi-oi',
    requireAdmin: false,
    badge: null,
    children: [
      { label: 'Dashboard Resume', href: '/dashboard-resume-fluktuasi' },
      { label: 'Overview Fluktuasi', href: '/overview-fluktuasi' },
      { label: 'Detail Per Akun', href: '/detail-akun-fluktuasi' },
    ],
  },
  {
    group: 'Cost Accounting',
    icon: Layers3,
    label: 'Cost Structure & Fluktuasi',
    href: '/cost-structure',
    requireAdmin: false,
    badge: null,
    children: costStructureNavigation,
  },
  {
    group: 'Cost Accounting',
    icon: ClipboardList,
    label: 'Proses Closing',
    href: '/cost-structure/cycle',
    requireAdmin: false,
    badge: null,
    children: closingNavigation,
  },
  { group: 'Cost Accounting', icon: ChartNoAxesCombined, label: 'HPP – Cost Intelligence', href: HPP_ROUTE, requireAdmin: false, badge: null },
  { group: 'Cost Accounting', icon: TrendingUp, label: 'Monitoring Prepaid', href: '/monitoring-prepaid', requireAdmin: false, badge: null },
  { group: 'Cost Accounting', icon: Clock, label: 'Monitoring Accrual', href: '/monitoring-accrual', requireAdmin: false, badge: null },
  { group: 'Financial Accounting', icon: ChartNoAxesCombined, label: 'Balance Monitoring', href: '/balance-monitoring/dashboard', requireAdmin: false, badge: null },
  ...costStructureAdminNavigation.map((item) => ({
    group: 'Admin' as const,
    icon: Settings,
    label: item.label,
    href: item.children?.[0]?.href ?? '/cost-structure',
    requireAdmin: true,
    badge: 'Admin',
    children: item.children,
  })),
  { group: 'Admin', icon: Users, label: 'User Management', href: '/user-management', requireAdmin: true, badge: 'Admin' },
  { group: 'Admin', icon: ShieldCheck, label: 'Security Status', href: '/security-status', requireAdmin: true, badge: 'Admin' },
];

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export default function Sidebar({ isOpen = true, onClose }: SidebarProps) {
  const pathname = usePathname();
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  const menuKeysForPath = (path: string) => menuItems.flatMap((item) => {
    if (!item.children?.some((child) => navigationContainsPath(child as CostNavigationItem, path))) return [];
    return [item.href, ...openNavigationIds(item.children as CostNavigationItem[], path)];
  });
  const [openMenus, setOpenMenus] = useState<Set<string>>(() => {
    if (typeof window !== 'undefined') {
      return new Set(menuKeysForPath(window.location.pathname));
    }
    return new Set();
  });

  useEffect(() => {
    const menuKeys = menuKeysForPath(pathname);
    // Keep the active nested destination visible after client-side navigation.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (menuKeys.length) setOpenMenus(prev => new Set([...prev, ...menuKeys]));
  }, [pathname]);

  const toggleMenu = (href: string) => {
    setOpenMenus(prev => {
      const next = new Set(prev);
      if (next.has(href)) next.delete(href);
      else next.add(href);
      return next;
    });
  };

  useEffect(() => {
    // The role helper reads browser session state, so it is intentionally hydrated client-side.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUserRole(getCurrentUserRole());
  }, []);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.from(sidebarRef.current, { x: -280, opacity: 0, duration: 0.55 });
      if (logoRef.current) tl.fromTo(logoRef.current, { opacity: 0, scale: 0.85, y: -8 }, { opacity: 1, scale: 1, y: 0, duration: 0.45 }, '-=0.3');
      if (navRef.current) tl.fromTo(navRef.current.querySelectorAll('li'), { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: 0.4, stagger: 0.055 }, '-=0.2');
      if (footerRef.current) tl.fromTo(footerRef.current, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.35 }, '-=0.15');
    });
    return () => ctx.revert();
  }, []);

  const admin = userRole !== null && isAdmin(userRole);
  const filteredMenuItems = menuItems
    .filter(item => (!item.requireAdmin || admin) && (item.href !== HPP_ROUTE || canReadHpp(userRole)) && (item.href !== '/balance-monitoring/dashboard' || (process.env.NEXT_PUBLIC_BALANCE_MONITORING_ENABLED === 'true' && ['ADMIN_SYSTEM','STAFF_ACCOUNTING'].includes(userRole ?? ''))))
    .map(item => ({ ...item, children: item.children ? visibleNavigationItems(item.children as CostNavigationItem[], admin) : undefined }));
  const menuGroups = MENU_GROUPS.map(label => ({
    label,
    items: filteredMenuItems.filter(item => item.group === label).sort((a, b) => {
      if (label !== 'Financial Accounting') return 0;
      const order = ['Fluktuasi OI/EXP', 'Balance Monitoring'];
      return order.indexOf(a.label) - order.indexOf(b.label);
    }),
  })).filter(group => group.items.length > 0);
  const handleLinkClick = () => { if (onClose) onClose(); };

  const renderChildren = (children: SubMenuItem[], depth = 0): React.ReactNode => (
    <ul className={cn('mt-0.5 space-y-0.5 border-l border-sidebar-border', depth === 0 ? 'ml-4 pl-3' : 'ml-3 pl-2')}>
      {children.map((child) => {
        const key = child.id ?? child.href ?? child.label;
        const childActive = navigationContainsPath(child as CostNavigationItem, pathname);
        const descendantActive = child.children?.some((item) => navigationContainsPath(item as CostNavigationItem, pathname)) === true;
        const childOpen = openMenus.has(key);
        if (child.children?.length) {
          return <li key={key}>
            <button type="button" onClick={() => toggleMenu(key)} aria-expanded={childOpen} className={cn(ENTRY_CLASS, FOCUS_CLASS, 'flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-semibold', descendantActive ? 'text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}>
              {childOpen ? <ChevronDown size={13} className={ICON_CLASS} /> : <ChevronRight size={13} className={ICON_CLASS} />}
              <span className={cn(LABEL_CLASS, 'whitespace-normal break-words')}>{child.label}</span>
            </button>
            {childOpen && renderChildren(child.children, depth + 1)}
          </li>;
        }
        return <li key={key}><Link href={child.href!} onClick={handleLinkClick} aria-current={childActive ? 'page' : undefined} className={cn(ENTRY_CLASS, FOCUS_CLASS, 'flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium relative', childActive ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}>
          {childActive && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-5 bg-primary rounded-r-full" />}<span className={cn(ICON_CLASS, 'w-1.5 h-1.5 rounded-full bg-current opacity-50')} /><span className={cn(LABEL_CLASS, 'whitespace-normal break-words')}>{child.label}</span>{childActive && <ChevronRight size={12} className="text-primary opacity-60 shrink-0" />}
        </Link></li>;
      })}
    </ul>
  );

  return (
    <TooltipProvider delayDuration={300}>
      <div ref={sidebarRef} data-state={isOpen ? 'open' : 'closed'} className="w-64 h-screen overflow-x-hidden bg-sidebar border-r border-sidebar-border flex flex-col shadow-sm relative">
        <button onClick={onClose} className="lg:hidden absolute top-4 right-4 p-1.5 hover:bg-accent rounded-lg z-10 transition-colors"><X size={18} className="text-muted-foreground" /></button>
        <div ref={logoRef} className="px-5 py-5 border-b border-sidebar-border">
          <div className="flex items-center gap-3">
            <div className="w-14 h-14 flex items-center justify-center drop-shadow-sm shrink-0"><img src="/logo-aplikasi.png" alt="SIG ACTIVA Logo" className="w-14 h-14 object-contain animate-floatUp" /></div>
            <div><h2 className="font-bold text-foreground text-base leading-tight">SIG ACTIVA</h2><p className="text-[11px] text-muted-foreground leading-tight mt-0.5">Sistem Informasi<br />Akuntansi</p></div>
          </div>
        </div>

        <ScrollArea className="flex-1">
          <nav ref={navRef} className="px-3 py-4 space-y-4" aria-label="Menu utama">
            {menuGroups.map((group, groupIndex) => (
              <section key={group.label} aria-label={group.label} className={cn('space-y-1', groupIndex > 0 && 'pt-3 border-t border-sidebar-border')}>
                <h3 className="px-3 pb-1 text-[10px] uppercase tracking-wider font-bold text-sidebar-accent-foreground">
                  {group.label}
                </h3>
                <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = item.href === HPP_ROUTE ? isHppPath(pathname) : pathname === item.href;
                const hasChildren = !!item.children?.length;
                const menuOpen = openMenus.has(item.href);
                const isParentActive = isActive || (hasChildren && item.children!.some(c => navigationContainsPath(c as CostNavigationItem, pathname)));
                return <li key={item.href}>
                  {hasChildren ? (
                    <div className={cn(ENTRY_CLASS, 'flex items-center rounded-lg relative', isParentActive ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}>
                      {isParentActive && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-primary rounded-r-full" />}
                      <Link href={item.href} onClick={() => { handleLinkClick(); setOpenMenus(prev => new Set([...prev, item.href])); }} className={cn(FOCUS_CLASS, 'flex items-center gap-3 rounded-lg px-3 py-2.5 flex-1 min-w-0 text-sm font-medium')}>
                        <Icon size={17} className={cn(ICON_CLASS, isParentActive ? 'text-primary' : '')} />
                        <span className={cn(LABEL_CLASS, 'whitespace-normal break-words')}>{item.label}</span>{item.badge && <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">{item.badge}</Badge>}
                      </Link>
                      <button type="button" onClick={() => toggleMenu(item.href)} aria-label={menuOpen ? 'Tutup submenu ' + item.label : 'Buka submenu ' + item.label} aria-expanded={menuOpen} className={cn(FOCUS_CLASS, 'rounded-lg px-2 py-2.5 shrink-0 opacity-60 hover:opacity-100 transition-opacity motion-reduce:transition-none')}>{menuOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
                    </div>
                  ) : (
                    <Tooltip><TooltipTrigger asChild><Link href={item.href} aria-current={isActive ? 'page' : undefined} onClick={handleLinkClick} className={cn(ENTRY_CLASS, FOCUS_CLASS, 'flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium relative', isActive ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}>
                      {isActive && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-primary rounded-r-full" />}<Icon size={17} className={cn(ICON_CLASS, isActive ? 'text-primary' : '')} /><span className={cn(LABEL_CLASS, 'truncate')}>{item.label}</span>{item.badge && <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">{item.badge}</Badge>}{isActive && <ChevronRight size={14} className="text-primary opacity-60 shrink-0" />}
                    </Link></TooltipTrigger><TooltipContent side="right" className="text-xs">{item.label}</TooltipContent></Tooltip>
                  )}
                  {hasChildren && menuOpen && renderChildren(item.children!)}
                </li>;
              })}
                </ul>
              </section>
            ))}
          </nav>
        </ScrollArea>

        <Separator />
        <div ref={footerRef} className="p-4"><div className="flex items-center gap-2 px-2 py-2"><div className="w-7 h-7 rounded-full bg-white border border-sidebar-border flex items-center justify-center shrink-0 overflow-hidden"><img src="/logo-aplikasi.png" alt="SIG ACTIVA Footer Logo" className="w-6 h-6 object-contain" /></div><div className="min-w-0"><p className="text-[11px] font-medium text-foreground truncate">PT Semen Indonesia Grup</p><p className="text-[10px] text-muted-foreground">v2.0.0</p></div></div></div>
      </div>
    </TooltipProvider>
  );
}
