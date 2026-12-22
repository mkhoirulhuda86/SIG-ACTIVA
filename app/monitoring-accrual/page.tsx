'use client';

import { toast } from 'sonner';
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { parseReviewScope, accrualReviewKey, accrualNeedsReview } from '@/lib/ui/dashboard-monitoring-review';
import SettlementPreview from './SettlementPreview';
import { groupedRealisasiRows, realisasiLineText, realisasiPostingDate, isHandak, isHandakGL, HANDAK_GL_ACCOUNTS, HANDAK_GL_TEXT, handakDetailError, handakAccrualDetails, accrualJournalCostCenter, realisasiJournalCostCenter } from '@/lib/accrual-journal-text';
import { accrualJournalDetails, costCenterAllocationLabel, MAX_COST_CENTERS, parseAllocationDraft, percentageBasisPoints, type CostCenterAllocation, type CostCenterAllocationDraft } from '@/lib/accrual-cost-center-allocation';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Search, Download, Plus, MoreVertical, X, Edit2, Trash2, Upload, ChevronDown, ChevronRight, TrendingDown, Activity, DollarSign, AlertTriangle } from 'lucide-react';
import { gsap } from 'gsap';
import { animate } from 'animejs';
import { Skeleton } from '../components/ui/skeleton';
import { WorkspaceFeedback } from '../components/ui/workspace-feedback';
import { initialWorkspaceLoad, nextWorkspaceLoad } from '@/lib/ui/workspace-load-state';
import dynamic from 'next/dynamic';
import { exportToCSV } from '../utils/exportUtils';
import { KODE_AKUN_KLASIFIKASI } from '../utils/accrualKlasifikasi';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';
import TableColumnFilter, { matchesColumnFilters, EMPTY_COLUMN_FILTERS, type ColumnFilters } from '../components/TableColumnFilter';

// Lazy load components yang tidak critical untuk initial render
const Sidebar = dynamic(() => import('../components/Sidebar'), { 
  ssr: false,
  loading: () => <div className="w-64 bg-gray-900 animate-pulse" />
});
const Header = dynamic(() => import('../components/Header'), {
  ssr: false,
  loading: () => <div className="h-20 bg-white border-b animate-pulse" />
});

// Lazy load Excel libraries untuk mengurangi bundle size awal
let XLSX: any = null;
let ExcelJS: any = null;

const loadExcelLibraries = async () => {
  if (!XLSX) {
    XLSX = (await import('xlsx')).default;
  }
  if (!ExcelJS) {
    ExcelJS = (await import('exceljs')).default;
  }
  return { XLSX, ExcelJS };
};

interface AccrualPeriode {
  id?: number;
  periodeKe: number;
  bulan: string;
  tahun: number;
  amountAccrual: number;
  totalRealisasi?: number;
  saldo?: number;
  realisasis?: RealisasiData[];
  costcenters?: CostCenterEntry[];
}

interface CostCenterEntry {
  id: number;
  costCenter?: string;
  kdAkunBiaya?: string;
  amount: number;
  headerText?: string;
  lineText?: string;
  keterangan?: string;
}

interface Accrual {
  id: number;
  companyCode?: string;
  noPo?: string;
  kdAkr: string;
  alokasi?: string;
  kdAkunBiaya: string;
  vendor: string;
  deskripsi: string;
  headerText?: string;
  klasifikasi?: string;
  totalAmount: number;
  saldoAwal?: number | null;
  costCenter?: string;
  costCenterAllocations?: CostCenterAllocation[];
  startDate: string;
  jumlahPeriode: number;
  pembagianType: string;
  periodes?: AccrualPeriode[];
}

interface AccrualFormData {
  companyCode: string;
  noPo: string;
  assignment: string;
  kdAkr: string;
  kdAkunBiaya: string;
  vendor: string;
  deskripsi: string;
  headerText: string;
  klasifikasi: string;
  totalAmount: string;
  saldoAwal: string;
  costCenter: string;
  costCenterAllocations: CostCenterAllocationDraft[];
  startDate: string;
  jumlahPeriode: string;
  pembagianType: string;
  periodeAmounts: string[];
}

interface RealisasiFormData {
  tanggalRealisasi: string;
  amount: string;
  headerText: string;
  lineText: string;
  keterangan: string;
  kdAkunBiaya: string;
  costCenter: string;
}

interface RealisasiData {
  id: number;
  tanggalRealisasi: string;
  amount: number;
  headerText?: string;
  lineText?: string;
  keterangan?: string;
  kdAkunBiaya?: string;
  costCenter?: string;
}

function expenseAccountLabel(item: Accrual): string {
  return isHandak(item) ? HANDAK_GL_TEXT : item.kdAkunBiaya;
}

function checkHandakDetails(item: Accrual, details: (CostCenterEntry | RealisasiData)[], expected?: number): boolean {
  const error = handakDetailError(item, details, expected);
  if (error) { toast.error(error); return false; }
  return true;
}

function HandakGLSelect({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <select id={id} name="kdAkunBiaya" required value={isHandakGL(value) ? value.trim() : ''} onChange={e => onChange(e.target.value)}
      className="w-full min-h-11 px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-red-500">
      <option value="">Pilih akun biaya HANDAK</option>
      {HANDAK_GL_ACCOUNTS.map(gl => <option key={gl.code} value={gl.code}>{gl.code} - {gl.name}</option>)}
    </select>
  );
}

function HandakGLList() {
  return <div className="space-y-0.5">{HANDAK_GL_ACCOUNTS.map(gl => <div key={gl.code} title={gl.name} className="whitespace-nowrap font-mono">{gl.code}</div>)}</div>;
}

// Saldo awal: nilai tetap dari import (saldo akhir/outstanding). Tidak ada logika periode – tidak berubah saat periode berganti.
function getSaldoAwal(item: Accrual): number {
  if (item.saldoAwal != null && item.saldoAwal !== undefined) return Math.abs(Number(item.saldoAwal));
  return Math.abs(item.totalAmount ?? 0);
}

const BULAN_NAMES = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];

// Calendar-month keys avoid timezone shifts at the first/last day of a month.
function dateMonthKey(date: string): number {
  const match = /^(\d{4})-(\d{2})/.exec(date ?? '');
  if (!match) return Number.POSITIVE_INFINITY;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? Number(match[1]) * 100 + month : Number.POSITIVE_INFINITY;
}

function allocationMonthKey(periode: AccrualPeriode): number {
  const [month, year] = periode.bulan.trim().split(/\s+/);
  const index = BULAN_NAMES.indexOf(month);
  const y = Number(year || periode.tahun);
  return index >= 0 && Number.isInteger(y) && y > 0 ? y * 100 + index + 1 : Number.POSITIVE_INFINITY;
}

function actualRealisasiThrough(periode: AccrualPeriode, cutoff: number): number {
  return (periode.realisasis ?? []).reduce((sum, r) =>
    dateMonthKey(r.tanggalRealisasi) <= cutoff ? sum + Number(r.amount) : sum, 0);
}

function accrualSnapshot(item: Accrual, cutoff: number) {
  const opened = dateMonthKey(item.startDate) <= cutoff;
  const periodes = item.periodes ?? [];
  const accrual = periodes.reduce((sum, p) =>
    allocationMonthKey(p) <= cutoff ? sum + Math.abs(p.amountAccrual) : sum, 0);
  const realisasi = periodes.reduce((sum, p) => sum + actualRealisasiThrough(p, cutoff), 0);
  const saldoAwal = opened ? getSaldoAwal(item) : 0;
  // Preserve early actual transactions even if their allocation belongs to a later month.
  const included = opened || periodes.some(p => allocationMonthKey(p) <= cutoff ||
    (p.realisasis ?? []).some(r => dateMonthKey(r.tanggalRealisasi) <= cutoff));
  return { included, saldoAwal, accrual, realisasi, saldo: saldoAwal + accrual - realisasi };
}

// Total Accrual: logika lama – hanya periode yang sudah jatuh tempo ATAU yang punya realisasi efektif (dengan rollover) yang diakui
function calculateAccrualAmount(item: Accrual): number {
  if (!item.periodes || item.periodes.length === 0) return 0;

  if (item.pembagianType === 'manual') {
    return item.periodes.reduce((sum, p) => sum + Math.abs(p.amountAccrual), 0);
  }

  const today = new Date();
  const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const bulanMap: Record<string, number> = {
    'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5,
    'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11
  };

  let totalAccrual = 0;
  let rollover = 0;

  for (let i = 0; i < item.periodes.length; i++) {
    const p = item.periodes[i];
    const [bulanName, tahunStr] = p.bulan.split(' ');
    const periodeBulan = bulanMap[bulanName];
    const periodeTahun = parseInt(tahunStr);
    const periodeDateOnly = new Date(periodeTahun, periodeBulan, 1);

    const realisasiPeriode = p.totalRealisasi ?? 0;
    const totalAvailable = realisasiPeriode + rollover;
    const capAccrual = Math.abs(p.amountAccrual);
    const effectiveRealisasi = Math.min(totalAvailable, capAccrual);
    const newRollover = Math.max(0, totalAvailable - capAccrual);

    const isPeriodDue = todayDate >= periodeDateOnly;
    const hasEffectiveRealisasi = effectiveRealisasi > 0;
    const shouldRecognize = isPeriodDue || hasEffectiveRealisasi;

    if (shouldRecognize) {
      totalAccrual += Math.abs(p.amountAccrual);
    }

    rollover = newRollover;
  }

  return totalAccrual;
}

export default function MonitoringAccrualPage() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Memuat monitoring…</p>}><ScopedMonitoringView /></Suspense>;
}

function ScopedMonitoringView() {
  const query = useSearchParams();
  return <MonitoringView key={query.toString()} />;
}

function MonitoringView() {
  const query = useSearchParams();
  const reviewRequested = query.has('review');
  const reviewScope = useMemo(() => parseReviewScope(query, accrualReviewKey), [query]);

  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilters>>({});
  const [filterCollapsedGroups, setFilterCollapsedGroups] = useState<Set<string>>(new Set());
  const toggleFilteredGroup = (key: string) => setFilterCollapsedGroups(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const mainFilters = columnFilters.main ?? EMPTY_COLUMN_FILTERS;
  const mainFilterActive = Object.values(mainFilters).some(value => value.trim());
  useEffect(() => { setFilterCollapsedGroups(new Set()); }, [mainFilters]);
  const updateColumnFilter = useCallback((scope: string, label: string, value: string) => {
    setColumnFilters(prev => {
      const next = { ...(prev[scope] ?? {}) };
      if (value) next[label] = value; else delete next[label];
      const all = { ...prev };
      if (Object.keys(next).length) all[scope] = next; else delete all[scope];
      return all;
    });
  }, []);
  const clearColumnFilterScope = useCallback((prefix: string) => {
    setColumnFilters(prev => Object.fromEntries(Object.entries(prev).filter(([scope]) => !scope.startsWith(prefix))));
  }, []);
  const renderColumnFilter = (scope: string, label: string) => (
    <TableColumnFilter label={label} value={columnFilters[scope]?.[label] ?? ''}
      onChange={value => updateColumnFilter(scope, label, value)} />
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [filterPeriod, setFilterPeriod] = useState(reviewScope?.value ?? '');
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterType, setFilterType] = useState('All');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [accrualData, setAccrualData] = useState<Accrual[]>([]);
  const [accrualLoad, setAccrualLoad] = useState(initialWorkspaceLoad);
  const accrualRequest = useRef<AbortController | null>(null);
  const loading = accrualLoad.phase === 'pending' && !accrualLoad.hasSnapshot;
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [userRole, setUserRole] = useState<string>('');
  const [isRoleLoaded, setIsRoleLoaded] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<number | string>>(new Set());
  const [expandedKodeAkun, setExpandedKodeAkun] = useState<Set<string>>(new Set());
  const [expandedVendor, setExpandedVendor] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [formData, setFormData] = useState<AccrualFormData>({
    companyCode: '',
    noPo: '',
    assignment: '',
    kdAkr: '',
    kdAkunBiaya: '',
    vendor: '',
    deskripsi: '',
    headerText: '',
    klasifikasi: '',
    totalAmount: '',
    saldoAwal: '',
    costCenter: '',
    costCenterAllocations: [],
    startDate: '',
    jumlahPeriode: '12',
    pembagianType: 'otomatis',
    periodeAmounts: [],
  });
  const [allocationAttempted, setAllocationAttempted] = useState(false);
  const allocationTotal = formData.costCenterAllocations.reduce((sum, row) => sum + (percentageBasisPoints(row.percentage) ?? 0), 0);
  let allocationError = '';
  if (allocationAttempted) {
    try { parseAllocationDraft(formData.costCenterAllocations); } catch (error) {
      allocationError = error instanceof Error ? error.message : 'Periksa pembagian Cost Center.';
    }
  }
  useEffect(() => { if (!showModal) setAllocationAttempted(false); }, [showModal]);
  const [submitting, setSubmitting] = useState(false);
  const [deletingSelected, setDeletingSelected] = useState(false);
  const [showRealisasiModal, setShowRealisasiModal] = useState(false);
  const [selectedPeriode, setSelectedPeriode] = useState<AccrualPeriode | null>(null);
  const [realisasiViewOnly, setRealisasiViewOnly] = useState(false);
  const [realisasiData, setRealisasiData] = useState<RealisasiData[]>([]);
  const [loadingRealisasiData, setLoadingRealisasiData] = useState(false);
  const [realisasiReadFailed, setRealisasiReadFailed] = useState(false);
  const realisasiRead = useRef<AbortController | null>(null);
  const [currentAccrualItem, setCurrentAccrualItem] = useState<Accrual | null>(null);
  const [realisasiForm, setRealisasiForm] = useState<RealisasiFormData>({
    tanggalRealisasi: new Date().toISOString().split('T')[0],
    amount: '',
    headerText: '',
    lineText: '',
    keterangan: '',
    kdAkunBiaya: '',
    costCenter: '',
  });
  const [submittingRealisasi, setSubmittingRealisasi] = useState(false);
  const [editingRealisasiId, setEditingRealisasiId] = useState<number | null>(null);
  const [editingPeriodeId, setEditingPeriodeId] = useState<number | null>(null);
  const [editPeriodeAmount, setEditPeriodeAmount] = useState<string>('');
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [showImportGlobalModal, setShowImportGlobalModal] = useState(false);
  const [uploadingGlobalExcel, setUploadingGlobalExcel] = useState(false);
  const [globalImportError, setGlobalImportError] = useState('');
  const [showImportExcelModal, setShowImportExcelModal] = useState(false);
  const [showSettlement, setShowSettlement] = useState(false);
  const [uploadingImportExcel, setUploadingImportExcel] = useState(false);
  const [expandedCostElements, setExpandedCostElements] = useState<Set<string>>(new Set());
  const [selectedRealisasiIds, setSelectedRealisasiIds] = useState<Set<number>>(new Set());
  const [deletingBulkRealisasi, setDeletingBulkRealisasi] = useState(false);
  // State untuk modal Rincian Accrual per Cost Center
  const [showCostCenterModal, setShowCostCenterModal] = useState(false);
  const [costCenterModalPeriode, setCostCenterModalPeriode] = useState<AccrualPeriode | null>(null);
  const [costCenterModalAccrual, setCostCenterModalAccrual] = useState<Accrual | null>(null);
  const [costCenterData, setCostCenterData] = useState<CostCenterEntry[]>([]);
  const [loadingCostCenterData, setLoadingCostCenterData] = useState(false);
  const [costCenterReadFailed, setCostCenterReadFailed] = useState(false);
  const costCenterRead = useRef<AbortController | null>(null);
  useEffect(() => () => {
    realisasiRead.current?.abort();
    costCenterRead.current?.abort();
  }, []);
  const [costCenterForm, setCostCenterForm] = useState({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
  const [editingCostCenterId, setEditingCostCenterId] = useState<number | null>(null);
  const [submittingCostCenter, setSubmittingCostCenter] = useState(false);
  const [selectedCostCenterIds, setSelectedCostCenterIds] = useState<Set<number>>(new Set());
  const [deletingBulkCostCenter, setDeletingBulkCostCenter] = useState(false);
  const [uploadingCostCenterFile, setUploadingCostCenterFile] = useState(false);
  const [expandedCostCenterGroups, setExpandedCostCenterGroups] = useState<Set<string>>(new Set());
  // Portal dropdown untuk jurnal group rincian accrual
  const [openCostCenterGroupDropdown, setOpenCostCenterGroupDropdown] = useState<{
    key: string;
    items: CostCenterEntry[];
    accrualItem: Accrual;
    rect: { top: number; right: number };
  } | null>(null);
  // Quick input rincian accrual (input langsung tanpa buka modal Rincian)
  const [showQuickRincianModal, setShowQuickRincianModal] = useState(false);
  const [quickRincianPeriode, setQuickRincianPeriode] = useState<AccrualPeriode | null>(null);
  const [quickRincianAccrual, setQuickRincianAccrual] = useState<Accrual | null>(null);
  const [quickRincianForm, setQuickRincianForm] = useState({ kdAkunBiaya: '', costCenter: '', amount: '', headerText: '', lineText: '', keterangan: '' });
  const [submittingQuickRincian, setSubmittingQuickRincian] = useState(false);
  // Portal dropdown jurnal per periode (Accrual Excel/TXT, Realisasi Excel/TXT)
  const [openPeriodeJurnalDropdown, setOpenPeriodeJurnalDropdown] = useState<{
    periodeId: number;
    item: Accrual;
    periode: AccrualPeriode;
    rect: { top: number; right: number; flipUp?: boolean; buttonTop?: number };
  } | null>(null);
  // Dialog header/line text untuk jurnal realisasi
  const [showJurnalHeaderModal, setShowJurnalHeaderModal] = useState(false);
  const [jurnalHeaderInput, setJurnalHeaderInput] = useState('');
  const [jurnalLineInput, setJurnalLineInput] = useState('');
  const [jurnalPendingCallback, setJurnalPendingCallback] = useState<((h: string, l: string) => void) | null>(null);
  const [jurnalPendingItems, setJurnalPendingItems] = useState<Accrual[]>([]);

  // Custom confirm dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    message: string;
    subMessage?: string;
    onConfirm: () => void;
  } | null>(null);

  const showConfirm = useCallback((message: string, subMessage: string, onConfirm: () => void) => {
    setConfirmDialog({ message, subMessage, onConfirm });
  }, []);

  // -- Animation refs ----------------------------------------------
  const pageRef                   = useRef<HTMLDivElement>(null);
  const skeletonRef               = useRef<HTMLDivElement>(null);
  const filterBarRef              = useRef<HTMLDivElement>(null);
  const metricCard1Ref            = useRef<HTMLDivElement>(null);
  const tableContainerRef         = useRef<HTMLDivElement>(null);
  const tableBodyRef              = useRef<HTMLTableSectionElement>(null);
  const modalPanelRef             = useRef<HTMLDivElement>(null);
  const realisasiModalPanelRef    = useRef<HTMLDivElement>(null);
  const costCenterModalPanelRef   = useRef<HTMLDivElement>(null);
  const jurnalHeaderModalPanelRef = useRef<HTMLDivElement>(null);
  const importGlobalModalPanelRef = useRef<HTMLDivElement>(null);
  const importExcelModalPanelRef  = useRef<HTMLDivElement>(null);
  const quickRincianModalPanelRef = useRef<HTMLDivElement>(null);

  // -- Display states for animated metric counters -----------------
  const [displayCount,    setDisplayCount]    = useState(0);
  const [displayPeriodes, setDisplayPeriodes] = useState(0);

  // Portal dropdown Jurnal SAP (agar tidak tertutup header tabel)
  const [openJurnalRect, setOpenJurnalRect] = useState<{ top: number; right: number; bottom: number; left: number } | null>(null);
  const [openJurnalItem, setOpenJurnalItem] = useState<Accrual | null>(null);
  // State untuk dropdown jurnal per kode akun
  const [openKodeAkunDropdown, setOpenKodeAkunDropdown] = useState<{
    key: string;
    items: Accrual[];
    rect: { top: number; right: number; flipUp?: boolean; buttonTop?: number };
  } | null>(null);
  // Portal dropdown untuk jurnal group cost element (agar tidak terclip overflow-hidden)
  const [openGroupDropdown, setOpenGroupDropdown] = useState<{
    key: string;
    items: RealisasiData[];
    accrualItem: Accrual;
    rect: { top: number; right: number };
  } | null>(null);

  const closeJurnalDropdown = useCallback(() => {
    setOpenJurnalRect(null);
    setOpenJurnalItem(null);
    setExpandedRows(prev => {
      const next = new Set(prev);
      next.forEach(id => { if (typeof id === 'string' && id.startsWith('jurnal-')) next.delete(id); });
      return next;
    });
  }, []);

  // Get available klasifikasi based on selected kode akun
  const availableKlasifikasi = useMemo(() => {
    if (!formData.kdAkr) return [];
    return KODE_AKUN_KLASIFIKASI[formData.kdAkr] || [];
  }, [formData.kdAkr]);

  // Debounce search term for better performance
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Close dropdowns when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      
      // Close all jurnal dropdowns
      document.querySelectorAll('[id^="jurnal-dropdown-"]').forEach(dropdown => {
        if (!dropdown.contains(target) && !target.closest('button')) {
          dropdown.classList.add('hidden');
        }
      });
      
      document.querySelectorAll('[id^="jurnal-realisasi-dropdown-"]').forEach(dropdown => {
        if (!dropdown.contains(target) && !target.closest('button')) {
          dropdown.classList.add('hidden');
        }
      });
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Load user role from localStorage
  useEffect(() => {
    const role = localStorage.getItem('userRole') || '';
    setUserRole(role);
    setIsRoleLoaded(true);
  }, []);

  // Check if user can edit (only ADMIN_SYSTEM and STAFF_ACCOUNTING)
  const canEdit = userRole === 'ADMIN_SYSTEM' || userRole === 'STAFF_ACCOUNTING';

  // Helper function to calculate accrual (memoized for better performance)
  const calculateItemAccrual = useCallback((item: Accrual) => {
    return calculateAccrualAmount(item);
  }, []);

  // Helper function to calculate periode allocations with rollover
  const calculatePeriodeAllocations = useCallback((periodes: AccrualPeriode[]) => {
    if (!periodes || periodes.length === 0) return [];
    
    let rollover = 0;
    const capAccrual = (p: AccrualPeriode) => Math.abs(p.amountAccrual);
    return periodes.map((periode) => {
      const realisasiPeriode = periode.totalRealisasi || 0;
      const totalAvailable = realisasiPeriode + rollover;
      const effectiveRealisasi = Math.min(totalAvailable, capAccrual(periode));
      const accrualAbs = Math.abs(periode.amountAccrual);
      const saldo = accrualAbs - effectiveRealisasi; // Saldo = accrual dikurangi realisasi (semua positif)
      const rolloverOut = Math.max(0, totalAvailable - capAccrual(periode));
      
      const result = {
        ...periode,
        totalRealisasi: effectiveRealisasi,
        saldo
      };
      
      rollover = rolloverOut;
      return result;
    });
  }, []);

  // Helper function to calculate realisasi (memoized) - uses effective realisasi with rollover
  const calculateItemRealisasi = useCallback((item: Accrual) => {
    if (!item.periodes || item.periodes.length === 0) return 0;
    let rollover = 0;
    let total = 0;
    for (const periode of item.periodes) {
      const realisasiPeriode = periode.totalRealisasi || 0;
      const totalAvailable = realisasiPeriode + rollover;
      const capAccrual = Math.abs(periode.amountAccrual);
      const effectiveRealisasi = Math.min(totalAvailable, capAccrual);
      total += effectiveRealisasi;
      rollover = Math.max(0, totalAvailable - capAccrual);
    }
    return total;
  }, []);

  // Helper function to calculate actual realisasi (sum of all realisasi amounts without rollover)
  const calculateActualRealisasi = useCallback((item: Accrual) => {
    if (!item.periodes || item.periodes.length === 0) return 0;
    
    return item.periodes.reduce((total, periode) => {
      // Sum all realisasi amounts from database (already positive)
      return total + (periode.totalRealisasi || 0);
    }, 0);
  }, []);

  // The first read and inline retry use the same endpoint and leave filters in place.
  const fetchAccrualData = useCallback(async () => {
    accrualRequest.current?.abort();
    const controller = new AbortController();
    accrualRequest.current = controller;
    setAccrualLoad(previous => nextWorkspaceLoad(previous, 'start'));
    try {
      const response = await fetch('/api/accrual', { signal: controller.signal });
      if (!response.ok) throw new Error('Failed to fetch accrual data');
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('Unexpected accrual response');
      if (controller.signal.aborted) return;
      setAccrualData(data);
      setAccrualLoad(previous => nextWorkspaceLoad(previous, 'success'));
    } catch {
      if (!controller.signal.aborted) setAccrualLoad(previous => nextWorkspaceLoad(previous, 'failure'));
    } finally {
      if (accrualRequest.current === controller) accrualRequest.current = null;
    }
  }, []);

  useEffect(() => {
    void fetchAccrualData();
    return () => accrualRequest.current?.abort();
  }, [fetchAccrualData]);

  // Realtime: targeted update when another user mutates accrual data
  useRealtimeUpdates(['accrual'], async (_evt, data) => {
    const { id, ids, action } = (data ?? {}) as { id?: number; ids?: number[]; action?: string };
    if (action === 'delete') {
      if (ids?.length) {
        setAccrualData(prev => prev.filter(a => !ids.includes(a.id)));
      } else if (id) {
        setAccrualData(prev => prev.filter(a => a.id !== id));
      }
      return;
    }
    if (id) {
      // Targeted: hanya fetch item yang berubah, merge ke state tanpa re-render semua
      try {
        const res = await fetch(`/api/accrual?id=${id}`);
        if (!res.ok) {
          fetchAccrualData();
          return;
        }
        const records = await res.json();
        const updated = records[0];
        if (!updated) {
          fetchAccrualData();
          return;
        }
        setAccrualData(prev => {
          const idx = prev.findIndex(a => a.id === updated.id);
          if (idx >= 0) { const next = [...prev]; next[idx] = updated; return next; }
          return [updated, ...prev]; // item baru
        });
      } catch {
        fetchAccrualData();
      }
      return;
    }
    // Fallback (import bulk / no id): full refresh
    fetchAccrualData();
  });

  // -- Skeleton entrance animation (runs when loading === true) ----------
  useEffect(() => {
    if (!loading || !skeletonRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cards = skeletonRef.current.querySelectorAll('.sk-card');
    if (!cards.length) return;
    const animation = gsap.fromTo(cards,
      { opacity: 0, y: 10 },
      { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', stagger: 0.04 }
    );
    return () => { animation.kill(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // -- Page entrance animation -----------------------------------------
  useEffect(() => {
    if (loading) return;
    if (filterBarRef.current) {
      gsap.fromTo(filterBarRef.current, { opacity: 0, y: -14 }, { opacity: 1, y: 0, duration: 0.48, ease: 'power3.out', delay: 0.05 });
    }
    if (metricCard1Ref.current) {
      gsap.fromTo(metricCard1Ref.current, { opacity: 0, scale: 0.93 }, { opacity: 1, scale: 1, duration: 0.45, ease: 'power3.out', delay: 0.15 });
    }
    if (tableContainerRef.current) {
      gsap.fromTo(tableContainerRef.current, { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', delay: 0.22 });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // -- Animated metric counters and table rows animation are placed after useMemo declarations below --

  // -- Modal open animations ---------------------------------------------
  useEffect(() => {
    if (showModal && modalPanelRef.current) {
      gsap.fromTo(modalPanelRef.current, { opacity: 0, scale: 0.93, y: 28 }, { opacity: 1, scale: 1, y: 0, duration: 0.36, ease: 'back.out(1.5)' });
    }
  }, [showModal]);

  useEffect(() => {
    if (showRealisasiModal && realisasiModalPanelRef.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const tween = gsap.fromTo(realisasiModalPanelRef.current, { opacity: 0, y: 5 },
        { opacity: 1, y: 0, duration: 0.2, clearProps: 'opacity,transform' });
      return () => { tween.kill(); tween.revert(); };
    }
  }, [showRealisasiModal]);

  useEffect(() => {
    if (showCostCenterModal && costCenterModalPanelRef.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const tween = gsap.fromTo(costCenterModalPanelRef.current, { opacity: 0, y: 5 },
        { opacity: 1, y: 0, duration: 0.2, clearProps: 'opacity,transform' });
      return () => { tween.kill(); tween.revert(); };
    }
  }, [showCostCenterModal]);

  useEffect(() => {
    if (showJurnalHeaderModal && jurnalHeaderModalPanelRef.current) {
      gsap.fromTo(jurnalHeaderModalPanelRef.current, { opacity: 0, scale: 0.93, y: 20 }, { opacity: 1, scale: 1, y: 0, duration: 0.3, ease: 'back.out(1.5)' });
    }
  }, [showJurnalHeaderModal]);

  useEffect(() => {
    if (showQuickRincianModal && quickRincianModalPanelRef.current) {
      gsap.fromTo(quickRincianModalPanelRef.current, { opacity: 0, scale: 0.93, y: 28 }, { opacity: 1, scale: 1, y: 0, duration: 0.36, ease: 'back.out(1.5)' });
    }
  }, [showQuickRincianModal]);

  useEffect(() => {
    if (showImportGlobalModal && importGlobalModalPanelRef.current) {
      gsap.fromTo(importGlobalModalPanelRef.current, { opacity: 0, scale: 0.93, y: 28 }, { opacity: 1, scale: 1, y: 0, duration: 0.36, ease: 'back.out(1.5)' });
    }
  }, [showImportGlobalModal]);

  useEffect(() => {
    if (showImportExcelModal && importExcelModalPanelRef.current) {
      gsap.fromTo(importExcelModalPanelRef.current, { opacity: 0, scale: 0.93, y: 28 }, { opacity: 1, scale: 1, y: 0, duration: 0.36, ease: 'back.out(1.5)' });
    }
  }, [showImportExcelModal]);

  // Format currency: tanda negatif langsung di depan angka (Rp -11.045.599.003) agar tidak membingungkan
  const formatCurrency = useCallback((amount: number) => {
    const isNegative = amount < 0;
    const absAmount = Math.abs(amount);
    const numberPart = new Intl.NumberFormat('id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(absAmount);
    return isNegative ? `Rp\u00a0-${numberPart}` : `Rp\u00a0${numberPart}`;
  }, []);

  const formatDate = useCallback((dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' });
  }, []);

  // Calculate totals (optimized with useMemo)
  const totalAccrual = useMemo(() => {
    return accrualData.reduce((sum, item) => sum + item.totalAmount, 0);
  }, [accrualData]);
  
  const totalPeriodes = useMemo(() => {
    return accrualData.reduce((sum, item) => sum + (item.periodes?.length || 0), 0);
  }, [accrualData]);

  const cutoff = filterPeriod ? dateMonthKey(filterPeriod) : null;
  const periodLabel = filterPeriod
    ? `${BULAN_NAMES[Number(filterPeriod.slice(5)) - 1]} ${filterPeriod.slice(0, 4)}`
    : 'Semua Periode';
  const exportPeriod = filterPeriod || 'Semua_Periode';

  const availableYears = useMemo(() => {
    const years = new Set<number>([new Date().getFullYear()]);
    const add = (key: number) => {
      if (Number.isFinite(key)) years.add(Math.floor(key / 100));
    };
    accrualData.forEach(item => {
      add(dateMonthKey(item.startDate));
      item.periodes?.forEach(p => {
        add(allocationMonthKey(p));
        p.realisasis?.forEach(r => add(dateMonthKey(r.tanggalRealisasi)));
      });
    });
    const sorted = [...years].sort((a, b) => a - b);
    return Array.from({ length: sorted[sorted.length - 1] - sorted[0] + 1 }, (_, i) => sorted[0] + i);
  }, [accrualData]);

  // One snapshot is shared by every monitoring level and both Excel reports.
  const itemTotalsCache = useMemo(() => {
    const cache = new Map<number, { accrual: number; realisasi: number; saldoAwal: number; saldo: number }>();
    accrualData.forEach(item => {
      if (cutoff !== null) {
        const snapshot = accrualSnapshot(item, cutoff);
        if (snapshot.included) cache.set(item.id, snapshot);
      } else {
        // Preserve existing unfiltered accrual recognition and actual realization.
        const saldoAwal = getSaldoAwal(item);
        const accrual = calculateItemAccrual(item);
        const realisasi = calculateActualRealisasi(item);
        cache.set(item.id, { saldoAwal, accrual, realisasi, saldo: saldoAwal + accrual - realisasi });
      }
    });
    return cache;
  }, [accrualData, cutoff, calculateItemAccrual, calculateActualRealisasi]);

  const numberSearch = useCallback((amount: number) => [formatCurrency(amount), String(amount), String(Math.round(amount))], [formatCurrency]);
  const filteredData = useMemo(() => {
    const searchLower = debouncedSearchTerm.toLowerCase();
    return accrualData.filter(item => itemTotalsCache.has(item.id) &&
      (!reviewRequested || (reviewScope != null && accrualNeedsReview({ ...item, periodes: item.periodes ?? [] }, reviewScope))) && (
      !searchLower ||
      [item.kdAkr, expenseAccountLabel(item), item.vendor, item.deskripsi, item.klasifikasi, item.noPo]
        .some(value => (value ?? '').toLowerCase().includes(searchLower))
    ) && matchesColumnFilters(mainFilters, column => {
      const totals = itemTotalsCache.get(item.id)!;
      switch (column) {
        case 'Company Code': return item.companyCode;
        case 'No PO': return item.noPo;
        case 'Assignment/Order': return item.alokasi;
        case 'Kode Akun Accrual': return item.kdAkr;
        case 'Kode Akun Biaya': return expenseAccountLabel(item);
        case 'Vendor': return item.vendor;
        case 'Deskripsi': return item.deskripsi;
        case 'Header Text': return item.headerText;
        case 'Klasifikasi': return item.klasifikasi;
        case 'Amount': return numberSearch(Math.abs(item.totalAmount));
        case 'Cost Center': return item.costCenterAllocations?.length ? item.costCenterAllocations.map(row => row.costCenter) : item.costCenter;
        case 'Start Date': return [formatDate(item.startDate), item.startDate];
        case 'Periode': return [item.jumlahPeriode, `${item.jumlahPeriode} bln`];
        case 'Saldo Awal': return numberSearch(totals.saldoAwal);
        case 'Total Accrual': return numberSearch(totals.accrual);
        case 'Total Realisasi': return numberSearch(totals.realisasi);
        case 'Saldo': return numberSearch(totals.saldo);
        default: return '';
      }
    }));
  }, [accrualData, debouncedSearchTerm, itemTotalsCache, mainFilters, numberSearch, formatDate, reviewRequested, reviewScope]);

  // Each detail table keeps its own filters. Select-all uses only matching rows.
  const matchesRealisasi = useCallback((row: RealisasiData) =>
    matchesColumnFilters(columnFilters[`real:${row.kdAkunBiaya || 'N/A'}`] ?? EMPTY_COLUMN_FILTERS, column => {
      switch (column) {
        case 'Tanggal': return [formatDate(row.tanggalRealisasi), row.tanggalRealisasi];
        case 'Amount': return numberSearch(Math.abs(row.amount));
        case 'Cost Center': return row.costCenter;
        case 'Header Text': return row.headerText;
        case 'Line Text': return row.lineText;
        default: return '';
      }
    }), [columnFilters, numberSearch, formatDate]);
  const matchesCostCenter = useCallback((row: CostCenterEntry) =>
    matchesColumnFilters(columnFilters[`cc:${row.kdAkunBiaya || '-'}`] ?? EMPTY_COLUMN_FILTERS, column => {
      switch (column) {
        case 'Amount': return numberSearch(row.amount);
        case 'Cost Center': return row.costCenter;
        case 'Header Text': return row.headerText;
        case 'Line Text': return row.lineText;
        default: return '';
      }
    }), [columnFilters, numberSearch]);
  const visibleRealisasi = useMemo(() => realisasiData.filter(matchesRealisasi), [realisasiData, matchesRealisasi]);
  const visibleCostCenters = useMemo(() => costCenterData.filter(matchesCostCenter), [costCenterData, matchesCostCenter]);
  useEffect(() => {
    const ids = new Set(visibleRealisasi.map(row => row.id));
    setSelectedRealisasiIds(prev => {
      const next = new Set([...prev].filter(id => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleRealisasi]);
  useEffect(() => {
    const ids = new Set(visibleCostCenters.map(row => row.id));
    setSelectedCostCenterIds(prev => {
      const next = new Set([...prev].filter(id => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleCostCenters]);

  // Changing report scope must not leave hidden items selected for bulk deletion.
  useEffect(() => {
    const visibleIds = new Set(filteredData.map(item => item.id));
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => visibleIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [filteredData]);

  // Group only the items included in the selected snapshot and search.
  const groupedByKodeAkun = useMemo(() => {
    const groups: Record<string, Record<string, Accrual[]>> = {};
    filteredData.forEach(item => {
      if (!groups[item.kdAkr]) groups[item.kdAkr] = {};
      if (!groups[item.kdAkr][item.vendor]) groups[item.kdAkr][item.vendor] = [];
      groups[item.kdAkr][item.vendor].push(item);
    });
    return groups;
  }, [filteredData]);

  const totalSaldo = useMemo(() =>
    filteredData.reduce((sum, item) => sum + itemTotalsCache.get(item.id)!.saldo, 0),
  [filteredData, itemTotalsCache]);

  // -- Animated metric counters (placed here after useMemo) -------------
  useEffect(() => {
    if (loading) return;
    const proxy2 = { value: 0 };
    animate(proxy2, { value: accrualData.length, duration: 900, ease: 'easeOutExpo', onUpdate: () => setDisplayCount(Math.round(proxy2.value)) } as any);
    const proxy3 = { value: 0 };
    animate(proxy3, { value: totalPeriodes, duration: 1050, ease: 'easeOutExpo', onUpdate: () => setDisplayPeriodes(Math.round(proxy3.value)) } as any);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, accrualData.length, totalPeriodes]);

  // -- Table rows animation (placed here after useMemo) -----------------
  useEffect(() => {
    if (!tableBodyRef.current || mainFilterActive) return;
    const rows = tableBodyRef.current.querySelectorAll('tr');
    if (!rows.length) return;
    gsap.fromTo(rows, { opacity: 0, x: -10 }, { opacity: 1, x: 0, duration: 0.26, ease: 'expo.out', stagger: 0.018 });
  }, [groupedByKodeAkun, mainFilterActive]);

  const handleExport = () => {
    const headers = ['kdAkr', 'namaAkun', 'vendor', 'deskripsi', 'amount', 'accrDate', 'status'];
    exportToCSV(filteredData, 'Monitoring_Accrual.csv', headers);
  };

  const handleDownloadAllItemsReport = async () => {
    try {
      // Load ExcelJS on demand
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Detail All Accruals');
    
    // Headers
    worksheet.getRow(1).height = 30;
    const headers = ['KODE AKUN', 'KLASIFIKASI', 'PEKERJAAN', 'VENDOR', 'PO/PR', 'ORDER', 'KETERANGAN', 'NILAI PO', 'DOC DATE', 'DELIV DATE', 'OUSTANDING'];
    
    worksheet.getRow(1).values = headers;
    worksheet.getRow(1).eachCell((cell: any) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF404040' }
      };
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    });
    
    // Column widths
    worksheet.columns = [
      { width: 12 },  // KODE AKUN
      { width: 15 },  // KLASIFIKASI
      { width: 12 },  // PEKERJAAN
      { width: 35 },  // VENDOR
      { width: 15 },  // PO/PR
      { width: 15 },  // ORDER
      { width: 45 },  // KETERANGAN
      { width: 15 },  // NILAI PO
      { width: 12 },  // DOC DATE
      { width: 12 },  // DELIV DATE
      { width: 15 }   // OUSTANDING
    ];
    
    let currentRow = 2;
    
    // Loop through all items
    Object.entries(groupedByKodeAkun).forEach(([kodeAkun, vendorGroups]) => {
      Object.entries(vendorGroups).forEach(([vendor, items]) => {
        items.forEach((item) => {
          // Saldo = saldo awal + total accrual - realisasi (outstanding)
          const totalOutstanding = itemTotalsCache.get(item.id)!.saldo;
          
          const row = worksheet.getRow(currentRow);
          
          row.getCell(1).value = item.kdAkr;
          row.getCell(2).value = item.klasifikasi?.toUpperCase() || 'TRANSPORTATION';
          row.getCell(3).value = item.klasifikasi || 'OA';
          row.getCell(4).value = item.vendor;
          row.getCell(5).value = item.noPo || '';
          row.getCell(6).value = item.alokasi || '';
          row.getCell(7).value = item.deskripsi;
          row.getCell(8).value = item.totalAmount;
          row.getCell(8).numFmt = '#,##0';
          
          // DOC DATE
          const docDate = new Date(item.startDate);
          row.getCell(9).value = `${docDate.getDate().toString().padStart(2, '0')}/${(docDate.getMonth() + 1).toString().padStart(2, '0')}/${docDate.getFullYear()}`;
          
          // DELIV DATE
          const endDate = new Date(item.startDate);
          endDate.setMonth(endDate.getMonth() + item.jumlahPeriode);
          row.getCell(10).value = `${endDate.getDate().toString().padStart(2, '0')}/${(endDate.getMonth() + 1).toString().padStart(2, '0')}/${endDate.getFullYear()}`;
          
          // OUTSTANDING
          row.getCell(11).value = totalOutstanding;
          row.getCell(11).numFmt = '#,##0';
          
          // Apply borders and styling
          for (let col = 1; col <= 11; col++) {
            const cell = row.getCell(col);
            cell.border = {
              top: { style: 'thin' },
              left: { style: 'thin' },
              bottom: { style: 'thin' },
              right: { style: 'thin' }
            };
            
            if (col === 8 || col === 11) {
              cell.alignment = { horizontal: 'right', vertical: 'middle' };
            } else {
              cell.alignment = { horizontal: 'left', vertical: 'middle' };
            }
          }
          
          currentRow++;
        });
      });
    });
    
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { 
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Detail_All_Accruals_${exportPeriod}_${new Date().toISOString().split('T')[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating report:', error);
      toast.error('Gagal membuat laporan. Silakan coba lagi.');
    }
  };

  const handleDownloadGlobalReport = async () => {
    try {
      // Load ExcelJS on demand
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const workbook = new ExcelJSLib.Workbook();
    const worksheet = workbook.addWorksheet('Rekap Akrual');
    
    // Title - "Kebutuhan lain rekon akru utang AU exclude 21600001 dan 21600020 (SDM)"
    worksheet.mergeCells('A1:C1');
    const titleCell = worksheet.getCell('A1');
    titleCell.value = `Rekap Akru Utang AU — ${periodLabel}`;
    titleCell.font = { name: 'Calibri', size: 11, bold: true };
    titleCell.alignment = { horizontal: 'left', vertical: 'middle' };
    titleCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF92D050' }
    };
    
    // Headers
    worksheet.getRow(2).height = 30;
    const headers = ['GL ACCOUNT', 'VENDOR', 'SUM OF AMOUNT IN LOC. CURR.'];
    
    worksheet.getRow(2).values = headers;
    worksheet.getRow(2).eachCell((cell: any) => {
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF00B0F0' }
      };
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    });
    
    // Column widths
    worksheet.columns = [
      { width: 15 },  // GL ACCOUNT
      { width: 40 },  // VENDOR
      { width: 25 }   // SUM OF AMOUNT
    ];
    
    let currentRow = 3;
    
    // Calculate summary data grouped by kdAkr (GL Account) and vendor
    const summaryData: Record<string, Record<string, number>> = {};
    
    Object.entries(groupedByKodeAkun).forEach(([kodeAkun, vendorGroups]) => {
      Object.entries(vendorGroups).forEach(([vendor, items]) => {
        items.forEach((item) => {
          const glAccount = item.kdAkr; // Using kode akun accrual
          const vendorName = item.vendor;
          
          // Saldo = saldo awal + total accrual - realisasi
          const totalSaldo = itemTotalsCache.get(item.id)!.saldo;
          
          // Group by GL Account and Vendor
          if (!summaryData[glAccount]) {
            summaryData[glAccount] = {};
          }
          if (!summaryData[glAccount][vendorName]) {
            summaryData[glAccount][vendorName] = 0;
          }
          summaryData[glAccount][vendorName] += totalSaldo;
        });
      });
    });
    
    // Sort GL Accounts
    const sortedGLAccounts = Object.keys(summaryData).sort();
    
    let totalGrandTotal = 0;
    
    // Loop through sorted GL Accounts
    sortedGLAccounts.forEach((glAccount) => {
      const vendors = summaryData[glAccount];
      const sortedVendors = Object.keys(vendors).sort();
      
      sortedVendors.forEach((vendor, index) => {
        const amount = vendors[vendor];
        totalGrandTotal += amount;
        
        const row = worksheet.getRow(currentRow);
        
        // Only show GL Account on first vendor row
        if (index === 0) {
          row.getCell(1).value = parseFloat(glAccount);
          row.getCell(1).numFmt = '0';
        } else {
          row.getCell(1).value = '';
        }
        
        row.getCell(2).value = vendor;
        row.getCell(3).value = amount;
        row.getCell(3).numFmt = '#,##0';
        
        // Add borders
        for (let col = 1; col <= 3; col++) {
          const cell = row.getCell(col);
          cell.border = {
            top: { style: 'thin' },
            left: { style: 'thin' },
            bottom: { style: 'thin' },
            right: { style: 'thin' }
          };
          
          if (col === 1) {
            cell.alignment = { horizontal: 'left', vertical: 'middle' };
          } else if (col === 2) {
            cell.alignment = { horizontal: 'left', vertical: 'middle' };
          } else {
            cell.alignment = { horizontal: 'right', vertical: 'middle' };
          }
        }
        
        currentRow++;
      });
    });
    
    // Add TOTAL row
    const totalRow = worksheet.getRow(currentRow);
    worksheet.mergeCells(currentRow, 1, currentRow, 2);
    const totalLabelCell = totalRow.getCell(1);
    totalLabelCell.value = 'TOTAL';
    totalLabelCell.font = { name: 'Calibri', size: 11, bold: true };
    totalLabelCell.alignment = { horizontal: 'center', vertical: 'middle' };
    totalLabelCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF00B0F0' }
    };
    totalLabelCell.font = { ...totalLabelCell.font, color: { argb: 'FFFFFFFF' } };
    
    const totalAmountCell = totalRow.getCell(3);
    totalAmountCell.value = totalGrandTotal;
    totalAmountCell.numFmt = '#,##0';
    totalAmountCell.font = { name: 'Calibri', size: 11, bold: true };
    totalAmountCell.alignment = { horizontal: 'right', vertical: 'middle' };
    totalAmountCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF00B0F0' }
    };
    totalAmountCell.font = { ...totalAmountCell.font, color: { argb: 'FFFFFFFF' } };
    
    for (let col = 1; col <= 3; col++) {
      const cell = totalRow.getCell(col);
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' }
      };
    }
    
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { 
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Rekap_Akrual_Global_${exportPeriod}_${new Date().toISOString().split('T')[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating global report:', error);
      toast.error('Gagal membuat laporan global. Silakan coba lagi.');
    }
  };

  // Tampilkan dialog header/line text sebelum download jurnal realisasi
  const promptJurnalTexts = (callback: (headerText: string, lineText: string) => void, items?: Accrual | Accrual[]) => {
    const itemArr = items ? (Array.isArray(items) ? items : [items]) : [];
    // If every item already has headerText saved in DB ? skip modal entirely
    if (itemArr.length > 0 && itemArr.every(i => i.headerText)) {
      callback('', '');
      return;
    }
    setJurnalPendingItems(itemArr);
    setJurnalPendingCallback(() => callback);
    // Pre-fill: pakai headerText item jika ada, kalau tidak jaga nilai terakhir yang diketik
    setJurnalHeaderInput(prev => itemArr.find(i => i.headerText)?.headerText || prev);
    setShowJurnalHeaderModal(true);
  };

  // Download Jurnal SAP per Kode Akun
  const handleDownloadJurnalSAPPerKodeAkun = async (kodeAkun: string, items: Accrual[], format: 'excel' | 'txt', companyCode: string, jenis: 'accrual' | 'realisasi', headerText = '', lineText = '') => {
    // HANDAK is only mapped for company 7000; never export it under company 2000.
    items = items.filter(item => !isHandak(item) || item.companyCode === companyCode);
    try {
      const resolveFallbackAccrualAmount = (item: Accrual): number => {
        const totalPeriode = (item.periodes || []).reduce((sum, p) => sum + Math.abs(Number(p.amountAccrual || 0)), 0);
        if (totalPeriode > 0) return totalPeriode;
        return getSaldoAwal(item);
      };

      if (jenis === 'accrual') {
        // Download Jurnal Accrual untuk semua item dalam kode akun
        if (format === 'excel') {
          const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
          const workbook = new ExcelJSLib.Workbook();
          const worksheet = workbook.addWorksheet('Jurnal SAP Accrual');
          
          // Headers
          worksheet.getRow(1).height = 15;
          const headers1 = [
            'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt', 
            'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
          ];
          
          const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
          
          worksheet.getRow(1).values = headers1;
          worksheet.getRow(1).eachCell((cell: any) => {
            cell.fill = headerFill;
            cell.font = { name: 'Calibri', size: 11, bold: true };
            cell.alignment = { horizontal: 'center', vertical: 'bottom' };
          });
          
          // Headers row 2
          worksheet.getRow(2).height = 15;
          const headers2 = [
            'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs', 
            'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center', 
            'cost center', '', 'Network', 'order numi', 'value date', ''
          ];
          
          worksheet.getRow(2).values = headers2;
          worksheet.getRow(2).eachCell((cell: any) => {
            cell.fill = headerFill;
            cell.font = { name: 'Calibri', size: 11, bold: true };
            cell.alignment = { horizontal: 'center', vertical: 'bottom' };
          });
          
          // Column widths
          worksheet.columns = [
            { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, 
            { width: 10 }, { width: 8 }, { width: 30 }, { width: 12 }, { width: 12 }, 
            { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 3 }, 
            { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
          ];
          
          const bulanMapAcr: Record<string, number> = { 'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5, 'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11 };
          let currentRow = 3;
          
          items.forEach((item) => {
            const todayAcc = new Date();
            const activePeriode = item.periodes?.find(p => {
              const [bn, ts] = p.bulan.split(' ');
              return bulanMapAcr[bn] === todayAcc.getMonth() && parseInt(ts) === todayAcc.getFullYear();
            }) || item.periodes?.filter(p => {
              const [bn, ts] = p.bulan.split(' ');
              return new Date(parseInt(ts), bulanMapAcr[bn], 1) <= todayAcc;
            }).slice(-1)[0] || item.periodes?.[0];
            const periodAmount = activePeriode ? Math.abs(activePeriode.amountAccrual) : 0;
            // Fallback ke saldoAwal untuk item import (amountAccrual = 0 tapi saldoAwal terisi)
            const effectiveAmount = isHandak(item) ? periodAmount : periodAmount > 0 ? periodAmount : resolveFallbackAccrualAmount(item);
            if (effectiveAmount > 0) {
              const docDate = `${todayAcc.getFullYear()}${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getDate()).padStart(2, '0')}`;
              const mmyy = `${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getFullYear()).slice(-2)}`;
              const ht = item.headerText || headerText || '';
              const lt = (lineText || `pcd ${item.noPo || ''} ${item.deskripsi || ''} ${mmyy}`).trim();
              
              // Kumpulkan rincian dari periode aktif saja
              const allRincian = isHandak(item)
                ? handakAccrualDetails(item, activePeriode?.costcenters || [], effectiveAmount)
                : accrualJournalDetails(item, activePeriode?.costcenters || [], effectiveAmount);
              
              if (isHandak(item) && allRincian.length === 0) return;
              if (allRincian.length > 0) {
                // Group by kdAkunBiaya+costCenter
                const grp = new Map<string, { kdAkunBiaya: string; costCenter: string; amount: number; headerText: string; lineText: string }>();
                for (const r of allRincian) {
                  const k = `${r.kdAkunBiaya || item.kdAkunBiaya}||${accrualJournalCostCenter(item, r)}`;
                  const e = grp.get(k);
                  if (e) e.amount += Math.abs(r.amount); else grp.set(k, { kdAkunBiaya: r.kdAkunBiaya || item.kdAkunBiaya, costCenter: accrualJournalCostCenter(item, r), amount: Math.abs(r.amount), headerText: r.headerText || ht, lineText: r.lineText || ht });
                }
                const total = Array.from(grp.values()).reduce((s, g) => s + g.amount, 0);
                // KREDIT - Kode Akun Accrual (sum)
                const rowAkr = worksheet.getRow(currentRow++);
                rowAkr.getCell(1).value = ''; rowAkr.getCell(2).value = companyCode; rowAkr.getCell(3).value = 'SA';
                rowAkr.getCell(4).value = docDate; rowAkr.getCell(5).value = docDate; rowAkr.getCell(6).value = 'IDR';
                rowAkr.getCell(7).value = ''; rowAkr.getCell(8).value = ht; rowAkr.getCell(9).value = '';
                rowAkr.getCell(10).value = item.kdAkr; rowAkr.getCell(11).value = -Math.round(total); rowAkr.getCell(11).numFmt = '0';
                rowAkr.getCell(12).value = lt; rowAkr.getCell(13).value = ''; rowAkr.getCell(14).value = '';
                rowAkr.getCell(15).value = ''; rowAkr.getCell(16).value = ''; rowAkr.getCell(17).value = '';
                rowAkr.getCell(18).value = ''; rowAkr.getCell(19).value = 'G';
                // DEBIT - per rincian
                for (const [, g] of grp) {
                  const rowBiaya = worksheet.getRow(currentRow++);
                  rowBiaya.getCell(1).value = ''; rowBiaya.getCell(2).value = companyCode; rowBiaya.getCell(3).value = 'SA';
                  rowBiaya.getCell(4).value = docDate; rowBiaya.getCell(5).value = docDate; rowBiaya.getCell(6).value = 'IDR';
                  rowBiaya.getCell(7).value = ''; rowBiaya.getCell(8).value = g.headerText; rowBiaya.getCell(9).value = '';
                  rowBiaya.getCell(10).value = g.kdAkunBiaya; rowBiaya.getCell(11).value = Math.round(g.amount); rowBiaya.getCell(11).numFmt = '0';
                  rowBiaya.getCell(12).value = lt; rowBiaya.getCell(13).value = ''; rowBiaya.getCell(14).value = g.costCenter;
                  rowBiaya.getCell(15).value = ''; rowBiaya.getCell(16).value = ''; rowBiaya.getCell(17).value = '';
                  rowBiaya.getCell(18).value = ''; rowBiaya.getCell(19).value = 'G';
                }
              } else {
                // Fallback: 1 DEBIT + 1 KREDIT
                const row1 = worksheet.getRow(currentRow++);
                row1.getCell(1).value = ''; row1.getCell(2).value = companyCode; row1.getCell(3).value = 'SA';
                row1.getCell(4).value = docDate; row1.getCell(5).value = docDate; row1.getCell(6).value = 'IDR';
                row1.getCell(7).value = ''; row1.getCell(8).value = ht; row1.getCell(9).value = '';
                row1.getCell(10).value = item.kdAkunBiaya; row1.getCell(11).value = Math.round(effectiveAmount); row1.getCell(11).numFmt = '0';
                row1.getCell(12).value = lt; row1.getCell(13).value = ''; row1.getCell(14).value = accrualJournalCostCenter(item);
                row1.getCell(15).value = ''; row1.getCell(16).value = ''; row1.getCell(17).value = '';
                row1.getCell(18).value = ''; row1.getCell(19).value = 'G';
                const row2 = worksheet.getRow(currentRow++);
                row2.getCell(1).value = ''; row2.getCell(2).value = companyCode; row2.getCell(3).value = 'SA';
                row2.getCell(4).value = docDate; row2.getCell(5).value = docDate; row2.getCell(6).value = 'IDR';
                row2.getCell(7).value = ''; row2.getCell(8).value = ht; row2.getCell(9).value = '';
                row2.getCell(10).value = item.kdAkr; row2.getCell(11).value = -Math.round(effectiveAmount); row2.getCell(11).numFmt = '0';
                row2.getCell(12).value = lt; row2.getCell(13).value = ''; row2.getCell(14).value = '';
                row2.getCell(15).value = ''; row2.getCell(16).value = ''; row2.getCell(17).value = '';
                row2.getCell(18).value = ''; row2.getCell(19).value = 'G';
              }
            }
          });

          if (currentRow === 3) {
            toast.info('Tidak ada nilai accrual yang bisa dijurnal untuk kode akun ini.');
            return;
          }
          
          const buffer = await workbook.xlsx.writeBuffer();
          const blob = new Blob([buffer], { 
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
          });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Jurnal_SAP_Accrual_${companyCode}_${kodeAkun}_${new Date().toISOString().split('T')[0]}.xlsx`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        } else {
          // Format TXT
          const rows: string[][] = [];
          const bulanMapAcrTxt: Record<string, number> = { 'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5, 'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11 };
          
          items.forEach((item) => {
            const todayAcc = new Date();
            const activePeriodeTxt = item.periodes?.find(p => {
              const [bn, ts] = p.bulan.split(' ');
              return bulanMapAcrTxt[bn] === todayAcc.getMonth() && parseInt(ts) === todayAcc.getFullYear();
            }) || item.periodes?.filter(p => {
              const [bn, ts] = p.bulan.split(' ');
              return new Date(parseInt(ts), bulanMapAcrTxt[bn], 1) <= todayAcc;
            }).slice(-1)[0] || item.periodes?.[0];
            const periodAmountTxt = activePeriodeTxt ? Math.abs(activePeriodeTxt.amountAccrual) : 0;
            // Fallback ke saldoAwal untuk item import (amountAccrual = 0 tapi saldoAwal terisi)
            const effectiveAmountTxt = isHandak(item) ? periodAmountTxt : periodAmountTxt > 0 ? periodAmountTxt : resolveFallbackAccrualAmount(item);
            if (effectiveAmountTxt > 0) {
              const docDate = `${todayAcc.getFullYear()}${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getDate()).padStart(2, '0')}`;
              const mmyy = `${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getFullYear()).slice(-2)}`;
              const ht = item.headerText || headerText || '';
              const lt = (lineText || `pcd ${item.noPo || ''} ${item.deskripsi || ''} ${mmyy}`).trim();
              
              // Kumpulkan rincian dari periode aktif saja
              const allRincian = isHandak(item)
                ? handakAccrualDetails(item, activePeriodeTxt?.costcenters || [], effectiveAmountTxt)
                : accrualJournalDetails(item, activePeriodeTxt?.costcenters || [], effectiveAmountTxt);
              
              if (isHandak(item) && allRincian.length === 0) return;
              if (allRincian.length > 0) {
                // Group by kdAkunBiaya+costCenter
                const grp = new Map<string, { kdAkunBiaya: string; costCenter: string; amount: number; headerText: string; lineText: string }>();
                for (const r of allRincian) {
                  const k = `${r.kdAkunBiaya || item.kdAkunBiaya}||${accrualJournalCostCenter(item, r)}`;
                  const e = grp.get(k);
                  if (e) e.amount += Math.abs(r.amount); else grp.set(k, { kdAkunBiaya: r.kdAkunBiaya || item.kdAkunBiaya, costCenter: accrualJournalCostCenter(item, r), amount: Math.abs(r.amount), headerText: r.headerText || ht, lineText: r.lineText || ht });
                }
                const total = Array.from(grp.values()).reduce((s, g) => s + g.amount, 0);
                // KREDIT - Kode Akun Accrual (sum)
                rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
                  ht, '', item.kdAkr, (-Math.round(total)).toString(), lt, '', '', '', '', '', '', 'G']);
                // DEBIT - per rincian
                for (const [, g] of grp) {
                  rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
                    g.headerText, '', g.kdAkunBiaya, Math.round(g.amount).toString(), lt, '', g.costCenter, '', '', '', '', 'G']);
                }
              } else {
                // Fallback: 1 DEBIT + 1 KREDIT
                rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
                  ht, '', item.kdAkunBiaya, Math.round(effectiveAmountTxt).toString(),
                  lt, '', accrualJournalCostCenter(item), '', '', '', '', 'G']);
                rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
                  ht, '', item.kdAkr, (-Math.round(effectiveAmountTxt)).toString(),
                  lt, '', '', '', '', '', '', 'G']);
              }
            }
          });

          if (rows.length === 0) {
            toast.info('Tidak ada nilai accrual yang bisa dijurnal untuk kode akun ini.');
            return;
          }
          
          const txtContent = rows.map(row => row.join('\t')).join('\n');
          const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Jurnal_SAP_Accrual_${companyCode}_${kodeAkun}_${new Date().toISOString().split('T')[0]}.txt`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        }
      } else {
        // Download Jurnal Realisasi untuk semua item dalam kode akun
        const allRealisasi: { item: Accrual; realisasi: RealisasiData }[] = [];
        
        items.forEach((item) => {
          if (item.periodes) {
            item.periodes.forEach((periode) => {
              if (periode.realisasis && periode.realisasis.length > 0) {
                periode.realisasis.forEach((realisasi) => {
                  allRealisasi.push({ item, realisasi });
                });
              }
            });
          }
        });
        
        for (const { item, realisasi } of allRealisasi) {
          if (!checkHandakDetails(item, [realisasi])) return;
        }
        if (allRealisasi.length === 0) {
          toast.info('Tidak ada realisasi untuk kode akun ini.');
          return;
        }
        
        if (format === 'excel') {
          const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
          const workbook = new ExcelJSLib.Workbook();
          const worksheet = workbook.addWorksheet('Jurnal SAP Realisasi');
          
          // Headers
          worksheet.getRow(1).height = 15;
          const headers1 = [
            'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt', 
            'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
          ];
          
          const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
          
          worksheet.getRow(1).values = headers1;
          worksheet.getRow(1).eachCell((cell: any) => {
            cell.fill = headerFill;
            cell.font = { name: 'Calibri', size: 11, bold: true };
            cell.alignment = { horizontal: 'center', vertical: 'bottom' };
          });
          
          // Headers row 2
          worksheet.getRow(2).height = 15;
          const headers2 = [
            'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs', 
            'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center', 
            'cost center', '', 'Network', 'order numi', 'value date', ''
          ];
          
          worksheet.getRow(2).values = headers2;
          worksheet.getRow(2).eachCell((cell: any) => {
            cell.fill = headerFill;
            cell.font = { name: 'Calibri', size: 11, bold: true };
            cell.alignment = { horizontal: 'center', vertical: 'bottom' };
          });
          
          // Column widths
          worksheet.columns = [
            { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, 
            { width: 10 }, { width: 8 }, { width: 30 }, { width: 12 }, { width: 12 }, 
            { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 3 }, 
            { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
          ];
          
          let currentRow = 3;
          for (const entry of groupedRealisasiRows(allRealisasi)) {
            const row = worksheet.getRow(currentRow++);
            row.getCell(1).value = ''; row.getCell(2).value = companyCode; row.getCell(3).value = 'SA';
            row.getCell(4).value = entry.postingDate; row.getCell(5).value = entry.postingDate; row.getCell(6).value = 'IDR';
            row.getCell(7).value = ''; row.getCell(8).value = headerText; row.getCell(9).value = '';
            row.getCell(10).value = entry.account; row.getCell(11).value = entry.amount;
            row.getCell(11).numFmt = '0';
            row.getCell(12).value = entry.lineText; row.getCell(13).value = ''; row.getCell(14).value = entry.costCenter;
            row.getCell(15).value = ''; row.getCell(16).value = ''; row.getCell(17).value = '';
            row.getCell(18).value = ''; row.getCell(19).value = 'G';
          }
          
          const buffer = await workbook.xlsx.writeBuffer();
          const blob = new Blob([buffer], { 
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
          });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Jurnal_SAP_Realisasi_${companyCode}_${kodeAkun}_${new Date().toISOString().split('T')[0]}.xlsx`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        } else {
          // Same grouped values and posting periods as Excel.
          const rows = groupedRealisasiRows(allRealisasi).map(entry => [
            '', companyCode, 'SA', entry.postingDate, entry.postingDate, 'IDR', '',
            headerText, '', entry.account, entry.amount.toString(), entry.lineText,
            '', entry.costCenter, '', '', '', '', 'G'
          ]);
          
          const txtContent = rows.map(row => row.join('\t')).join('\n');
          const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Jurnal_SAP_Realisasi_${companyCode}_${kodeAkun}_${new Date().toISOString().split('T')[0]}.txt`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
        }
      }
    } catch (error) {
      console.error('Error generating jurnal SAP per kode akun:', error);
      toast.error(error instanceof Error && error.message.startsWith('HANDAK:') ? error.message : 'Gagal membuat jurnal SAP per kode akun. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP Excel untuk semua Realisasi dalam satu Periode
  const handleDownloadJurnalSAPRealisasiPerPeriode = async (item: Accrual, periode: AccrualPeriode, headerText = '', lineText = '') => {
    const realisasiList = periode.realisasis ?? [];
    if (realisasiList.length === 0) { toast.info('Tidak ada realisasi untuk periode ini.'); return; }
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP Realisasi');
      worksheet.getRow(1).height = 15;
      const headers1 = ['xblnr','bukrs','blart','bldat','budat','waers','kursf','bktxt','zuonr','hkont','wrbtr','sgtxt','prctr','kostl','','nplnr','aufnr','valut','flag'];
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => { cell.fill = headerFill; cell.font = { name: 'Calibri', size: 11, bold: true }; cell.alignment = { horizontal: 'center', vertical: 'bottom' }; });
      worksheet.getRow(2).height = 15;
      const headers2 = ['Reference','company','doc type','doc date','posting date','currency','kurs','header text','Vendor/cu:','account','amount','line text','profit center','cost center','','Network','order numi','value date',''];
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => { cell.fill = headerFill; cell.font = { name: 'Calibri', size: 11, bold: true }; cell.alignment = { horizontal: 'center', vertical: 'bottom' }; });
      worksheet.columns = [
        { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, { width: 10 }, { width: 8 },
        { width: 30 }, { width: 12 }, { width: 12 }, { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 },
        { width: 3 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
      ];
      const ht = headerText || item.headerText || '';
      let currentRow = 3;
      if (isHandak(item)) {
        if (!checkHandakDetails(item, realisasiList)) return;
        const entries = groupedRealisasiRows(realisasiList.map(realisasi => ({ item, realisasi })));
        if (entries.length === 0) { toast.info('Tidak ada realisasi HANDAK yang bisa dijurnal.'); return; }
        for (const entry of entries) {
          const row = worksheet.getRow(currentRow++); row.height = 15;
          row.values = ['', companyCode, 'SA', entry.postingDate, entry.postingDate, 'IDR', '', ht || item.deskripsi,
            '', entry.account, entry.amount, entry.lineText, '', entry.costCenter, '', '', '', '', 'G'];
          row.getCell(11).numFmt = '0';
        }
      } else for (const r of realisasiList) {
        const docDate = realisasiPostingDate(r.tanggalRealisasi);
        const bktxt = ht || r.keterangan || `Realisasi ${r.tanggalRealisasi}`;
        const sgtxt = realisasiLineText(item, r, docDate);
        // DEBIT: kdAkunBiaya, negative
        const rD = worksheet.getRow(currentRow++); rD.height = 15;
        rD.getCell(1).value=''; rD.getCell(2).value=companyCode; rD.getCell(3).value='SA';
        rD.getCell(4).value=docDate; rD.getCell(5).value=docDate; rD.getCell(6).value='IDR';
        rD.getCell(7).value=''; rD.getCell(8).value=bktxt; rD.getCell(9).value='';
        rD.getCell(10).value=r.kdAkunBiaya||item.kdAkunBiaya;
        rD.getCell(11).value=-Math.round(Math.abs(r.amount)); rD.getCell(11).numFmt='0';
        rD.getCell(12).value=sgtxt; rD.getCell(13).value='';
        rD.getCell(14).value=realisasiJournalCostCenter(r);
        rD.getCell(15).value=''; rD.getCell(16).value=''; rD.getCell(17).value=''; rD.getCell(18).value=''; rD.getCell(19).value='G';
        // CREDIT: kdAkr, positive
        const rC = worksheet.getRow(currentRow++); rC.height = 15;
        rC.getCell(1).value=''; rC.getCell(2).value=companyCode; rC.getCell(3).value='SA';
        rC.getCell(4).value=docDate; rC.getCell(5).value=docDate; rC.getCell(6).value='IDR';
        rC.getCell(7).value=''; rC.getCell(8).value=bktxt; rC.getCell(9).value='';
        rC.getCell(10).value=item.kdAkr;
        rC.getCell(11).value=Math.round(Math.abs(r.amount)); rC.getCell(11).numFmt='0';
        rC.getCell(12).value=sgtxt; rC.getCell(13).value=''; rC.getCell(14).value='';
        rC.getCell(15).value=''; rC.getCell(16).value=''; rC.getCell(17).value=''; rC.getCell(18).value=''; rC.getCell(19).value='G';
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_Realisasi_${companyCode}_${item.noPo||item.id}_${periode.bulan.replace(' ','_')}.xlsx`;
      document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating jurnal realisasi per periode:', error);
      toast.error('Gagal membuat jurnal realisasi per periode.');
    }
  };

  // Download Jurnal SAP TXT untuk semua Realisasi dalam satu Periode
  const handleDownloadJurnalSAPRealisasiPerPeriodeTxt = (item: Accrual, periode: AccrualPeriode, headerText = '', lineText = '') => {
    const realisasiList = periode.realisasis ?? [];
    if (realisasiList.length === 0) { toast.info('Tidak ada realisasi untuk periode ini.'); return; }
    const companyCode = item.companyCode || '2000';
    const ht = headerText || item.headerText || '';
    const rows: string[][] = [];
    if (isHandak(item)) {
      if (!checkHandakDetails(item, realisasiList)) return;
      const entries = groupedRealisasiRows(realisasiList.map(realisasi => ({ item, realisasi })));
      if (entries.length === 0) { toast.info('Tidak ada realisasi HANDAK yang bisa dijurnal.'); return; }
      for (const entry of entries) rows.push(['', companyCode, 'SA', entry.postingDate, entry.postingDate, 'IDR', '',
        ht || item.deskripsi, '', entry.account, entry.amount.toString(), entry.lineText, '', entry.costCenter, '', '', '', '', 'G']);
    } else for (const r of realisasiList) {
      const docDate = realisasiPostingDate(r.tanggalRealisasi);
      const bktxt = ht || r.keterangan || `Realisasi ${r.tanggalRealisasi}`;
      const sgtxt = realisasiLineText(item, r, docDate);
      // DEBIT: kdAkunBiaya, negative
      rows.push(['',companyCode,'SA',docDate,docDate,'IDR','',bktxt,'',r.kdAkunBiaya||item.kdAkunBiaya,(-Math.round(Math.abs(r.amount))).toString(),sgtxt,'',realisasiJournalCostCenter(r),'','','','','G']);
      // CREDIT: kdAkr, positive
      rows.push(['',companyCode,'SA',docDate,docDate,'IDR','',bktxt,'',item.kdAkr,Math.round(Math.abs(r.amount)).toString(),sgtxt,'','','','','','','G']);
    }
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_Realisasi_${companyCode}_${item.noPo||item.id}_${periode.bulan.replace(' ','_')}.txt`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
  };

  // Download Jurnal SAP TXT per Periode
  const handleDownloadJurnalSAPPerPeriodeTxt = (item: Accrual, periode: AccrualPeriode, headerText = '', lineText = '') => {
    const companyCode = item.companyCode || '2000';
    
    if (!item.companyCode) {
      toast.error('Company code tidak ditemukan untuk item ini');
      return;
    }
    
    // Gunakan tanggal hari ini sebagai doc date dan posting date jurnal accrual
    const todayAcc = new Date();
    const docDate = `${todayAcc.getFullYear()}${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getDate()).padStart(2, '0')}`;
    const mmyy = `${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getFullYear()).slice(-2)}`;
    const ht = item.headerText || headerText || '';
    const lt = (lineText || `pcd ${item.noPo || ''} ${item.deskripsi || ''} ${mmyy}`).trim();
    
    const rows: string[][] = [];
    const rawRincian = periode.costcenters || [];
    if (!checkHandakDetails(item, rawRincian, periode.amountAccrual)) return;
    const rincian = isHandak(item) ? handakAccrualDetails(item, rawRincian, periode.amountAccrual) : accrualJournalDetails(item, rawRincian, periode.amountAccrual);
    if (isHandak(item) && rincian.length === 0) { toast.info('Tidak ada accrual HANDAK yang bisa dijurnal pada periode ini.'); return; }
    
    if (rincian.length > 0) {
      // Punya rincian: N baris debit (per rincian) + 1 baris kredit (sum kdAkr)
      const total = rincian.reduce((s, r) => s + Math.abs(r.amount), 0);
      // 1 baris KREDIT - Kode Akun Accrual (sum, negatif)
      rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
        ht, '', item.kdAkr, (-Math.round(total)).toString(), lt, '', '', '', '', '', '', 'G']);
      // N baris DEBIT - per rincian
      for (const r of rincian) {
        rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
          r.headerText || ht, '', r.kdAkunBiaya || item.kdAkunBiaya, Math.round(Math.abs(r.amount)).toString(),
          lt, '', accrualJournalCostCenter(item, r), '', '', '', '', 'G']);
      }
    } else {
      // Fallback: 1 baris DEBIT + 1 baris KREDIT
      rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
        ht, '', item.kdAkunBiaya, Math.round(Math.abs(periode.amountAccrual)).toString(),
        lt, '', accrualJournalCostCenter(item), '', '', '', '', 'G']);
      rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '',
        ht, '', item.kdAkr, (-Math.round(Math.abs(periode.amountAccrual))).toString(),
        lt, '', '', '', '', '', '', 'G']);
    }
    
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_${companyCode}_${item.noPo || item.id}_${periode.bulan.replace(' ', '_')}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Download Jurnal SAP TXT per Realisasi
  const handleDownloadJurnalSAPPerRealisasiTxt = (realisasi: RealisasiData, item: Accrual) => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    const companyCode = item.companyCode || '2000';
    
    // Parse tanggal realisasi
    const docDate = realisasiPostingDate(realisasi.tanggalRealisasi);
    const sgtxt = realisasiLineText(item, realisasi, docDate);
    
    // Build TXT content (tab-separated)
    const rows: string[][] = [];
    
    // Entry 1: DEBIT - Kode Akun Biaya (negative amount untuk realisasi)
    rows.push([
      '',
      companyCode,
      'SA',
      docDate,
      docDate,
      'IDR',
      '',
      realisasi.keterangan || `Realisasi ${realisasi.tanggalRealisasi}`,
      '',
      realisasi.kdAkunBiaya || item.kdAkunBiaya,
      (-Math.round(Math.abs(realisasi.amount))).toString(),
      sgtxt,
      '',
      realisasiJournalCostCenter(realisasi),
      '',
      '',
      '',
      '',
      'G'
    ]);
    
    // Entry 2: KREDIT - Kode Akun Accrual (positive amount sebagai balancing)
    rows.push([
      '',
      companyCode,
      'SA',
      docDate,
      docDate,
      'IDR',
      '',
      realisasi.keterangan || `Realisasi ${realisasi.tanggalRealisasi}`,
      '',
      item.kdAkr,
      Math.round(Math.abs(realisasi.amount)).toString(),
      sgtxt,
      '',
      '', // Cost center kosong untuk akun accrual
      '',
      '',
      '',
      '',
      'G'
    ]);
    
    // Convert to TXT string (tab-separated)
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    
    // Create blob and download
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_Realisasi_${companyCode}_${realisasi.id}_${new Date(realisasi.tanggalRealisasi).toISOString().split('T')[0]}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Download Jurnal SAP per Periode
  const handleDownloadJurnalSAPPerPeriode = async (item: Accrual, periode: AccrualPeriode, headerText = '', lineText = '') => {
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      
      if (!item.companyCode) {
        toast.error('Company code tidak ditemukan untuk item ini');
        return;
      }
      
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP');
    
      // Headers
      worksheet.getRow(1).height = 15;
      const headers1 = [
        'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt', 
        'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
      ];
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.getRow(2).height = 15;
      const headers2 = [
        'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs', 
        'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center', 
        'cost center', '', 'Network', 'order numi', 'value date', ''
      ];
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.columns = [
        { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, 
        { width: 10 }, { width: 8 }, { width: 30 }, { width: 12 }, { width: 12 }, 
        { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 3 }, 
        { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
      ];
      
      const todayAcc = new Date();
      const docDate = `${todayAcc.getFullYear()}${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getDate()).padStart(2, '0')}`;
      const ht = item.headerText || headerText || '';
      const mmyy = `${String(todayAcc.getMonth() + 1).padStart(2, '0')}${String(todayAcc.getFullYear()).slice(-2)}`;
      const lt = (lineText || `pcd ${item.noPo || ''} ${item.deskripsi || ''} ${mmyy}`).trim();
      let currentRow = 3;
      
      const writeRow = (hkont: string, wrbtr: number, kostl: string, bktxt = ht, sgtxt = lt) => {
        const row = worksheet.getRow(currentRow++);
        row.height = 15;
        row.getCell(1).value = ''; row.getCell(2).value = companyCode; row.getCell(3).value = 'SA';
        row.getCell(4).value = docDate; row.getCell(5).value = docDate; row.getCell(6).value = 'IDR';
        row.getCell(7).value = ''; row.getCell(8).value = bktxt; row.getCell(9).value = '';
        row.getCell(10).value = hkont;
        row.getCell(11).value = Math.round(Math.abs(wrbtr)) * (wrbtr < 0 ? -1 : 1);
        row.getCell(11).numFmt = '0';
        row.getCell(12).value = sgtxt; row.getCell(13).value = ''; row.getCell(14).value = kostl;
        row.getCell(15).value = ''; row.getCell(16).value = ''; row.getCell(17).value = '';
        row.getCell(18).value = ''; row.getCell(19).value = 'G';
      };
      
      const rawRincian = periode.costcenters || [];
      if (!checkHandakDetails(item, rawRincian, periode.amountAccrual)) return;
      const rincian = isHandak(item) ? handakAccrualDetails(item, rawRincian, periode.amountAccrual) : accrualJournalDetails(item, rawRincian, periode.amountAccrual);
      if (isHandak(item) && rincian.length === 0) { toast.info('Tidak ada accrual HANDAK yang bisa dijurnal pada periode ini.'); return; }
      if (rincian.length > 0) {
        // Punya rincian: 1 baris KREDIT (kdAkr, sum negatif) + N baris DEBIT per rincian
        const total = rincian.reduce((s, r) => s + Math.abs(r.amount), 0);
        writeRow(item.kdAkr, -Math.round(total), '');
        for (const r of rincian) {
          writeRow(r.kdAkunBiaya || item.kdAkunBiaya, Math.round(Math.abs(r.amount)), accrualJournalCostCenter(item, r), r.headerText || ht, lt);
        }
      } else {
        // Fallback: 1 baris DEBIT + 1 baris KREDIT
        writeRow(item.kdAkunBiaya, Math.round(Math.abs(periode.amountAccrual)), accrualJournalCostCenter(item));
        writeRow(item.kdAkr, -Math.round(Math.abs(periode.amountAccrual)), '');
      }
      
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_${companyCode}_${item.noPo || item.id}_${periode.bulan.replace(' ', '_')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating jurnal SAP per periode:', error);
      toast.error('Gagal membuat jurnal SAP per periode. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP per Realisasi
  const handleDownloadJurnalSAPPerRealisasi = async (realisasi: RealisasiData, item: Accrual) => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP');
    
      // Headers
      worksheet.getRow(1).height = 15;
      const headers1 = [
        'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt', 
        'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
      ];
      
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      
      // Headers row 2
      worksheet.getRow(2).height = 15;
      const headers2 = [
        'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs', 
        'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center', 
        'cost center', '', 'Network', 'order numi', 'value date', ''
      ];
      
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      
      // Column widths
      worksheet.columns = [
        { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, 
        { width: 10 }, { width: 8 }, { width: 30 }, { width: 12 }, { width: 12 }, 
        { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 3 }, 
        { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
      ];
      
      // Parse tanggal realisasi
      const docDate = realisasiPostingDate(realisasi.tanggalRealisasi);
      const sgtxt = realisasiLineText(item, realisasi, docDate);
      
      // Entry 1: DEBIT - Kode Akun Biaya (dari realisasi)
      const row1 = worksheet.getRow(3);
      row1.height = 15;
      
      row1.getCell(1).value = ''; // xblnr
      row1.getCell(2).value = companyCode; // bukrs
      row1.getCell(3).value = 'SA'; // blart
      row1.getCell(4).value = docDate; // bldat
      row1.getCell(5).value = docDate; // budat
      row1.getCell(6).value = 'IDR'; // waers
      row1.getCell(7).value = ''; // kursf
      row1.getCell(8).value = realisasi.keterangan || `Realisasi ${realisasi.tanggalRealisasi}`; // bktxt
      row1.getCell(9).value = ''; // zuonr
      row1.getCell(10).value = realisasi.kdAkunBiaya || item.kdAkunBiaya; // hkont
      row1.getCell(11).value = -Math.round(Math.abs(realisasi.amount)); // wrbtr - NEGATIF untuk kode akun biaya
      row1.getCell(11).numFmt = '0';
      row1.getCell(12).value = sgtxt; // sgtxt
      row1.getCell(13).value = ''; // prctr
      row1.getCell(14).value = realisasiJournalCostCenter(realisasi); // kostl
      row1.getCell(15).value = ''; // empty
      row1.getCell(16).value = ''; // nplnr
      row1.getCell(17).value = ''; // aufnr
      row1.getCell(18).value = ''; // valut
      row1.getCell(19).value = 'G'; // flag
      
      // Entry 2: CREDIT - Kode Akun Accrual
      const row2 = worksheet.getRow(4);
      row2.height = 15;
      
      row2.getCell(1).value = ''; // xblnr
      row2.getCell(2).value = companyCode; // bukrs
      row2.getCell(3).value = 'SA'; // blart
      row2.getCell(4).value = docDate; // bldat
      row2.getCell(5).value = docDate; // budat
      row2.getCell(6).value = 'IDR'; // waers
      row2.getCell(7).value = ''; // kursf
      row2.getCell(8).value = realisasi.keterangan || `Realisasi ${realisasi.tanggalRealisasi}`; // bktxt
      row2.getCell(9).value = ''; // zuonr
      row2.getCell(10).value = item.kdAkr; // hkont
      row2.getCell(11).value = Math.round(Math.abs(realisasi.amount)); // wrbtr - POSITIF untuk kode akun accrual
      row2.getCell(11).numFmt = '0';
      row2.getCell(12).value = sgtxt; // sgtxt
      row2.getCell(13).value = ''; // prctr
      row2.getCell(14).value = ''; // kostl
      row2.getCell(15).value = ''; // empty
      row2.getCell(16).value = ''; // nplnr
      row2.getCell(17).value = ''; // aufnr
      row2.getCell(18).value = ''; // valut
      row2.getCell(19).value = 'G'; // flag
      
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { 
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_Realisasi_${companyCode}_${realisasi.id}_${new Date(realisasi.tanggalRealisasi).toISOString().split('T')[0]}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating jurnal SAP per realisasi:', error);
      toast.error('Gagal membuat jurnal SAP per realisasi. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP Excel untuk Group Cost Element (semua realisasi dalam group)
  const handleDownloadJurnalSAPPerCostElementGroup = async (realisasiItems: RealisasiData[], item: Accrual, costElement: string, headerText = '', lineText = '') => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP');
    
      // Headers
      worksheet.getRow(1).height = 15;
      const headers1 = [
        'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt', 
        'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
      ];
      
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      
      // Headers row 2
      worksheet.getRow(2).height = 15;
      const headers2 = [
        'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs', 
        'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center', 
        'cost center', '', 'Network', 'order numi', 'value date', ''
      ];
      
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      
      // Column widths
      worksheet.columns = [
        { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, 
        { width: 10 }, { width: 8 }, { width: 30 }, { width: 12 }, { width: 12 }, 
        { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 }, { width: 3 }, 
        { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
      ];
      
      let currentRow = 3;
      for (const entry of groupedRealisasiRows(realisasiItems.map(realisasi => ({ item, realisasi })))) {
        const row = worksheet.getRow(currentRow++);
        row.height = 15;
        row.getCell(1).value = ''; row.getCell(2).value = companyCode; row.getCell(3).value = 'SA';
        row.getCell(4).value = entry.postingDate; row.getCell(5).value = entry.postingDate; row.getCell(6).value = 'IDR';
        row.getCell(7).value = ''; row.getCell(8).value = headerText; row.getCell(9).value = '';
        row.getCell(10).value = entry.account; row.getCell(11).value = entry.amount;
        row.getCell(11).numFmt = '0';
        row.getCell(12).value = entry.lineText; row.getCell(13).value = ''; row.getCell(14).value = entry.costCenter;
        row.getCell(15).value = ''; row.getCell(16).value = ''; row.getCell(17).value = '';
        row.getCell(18).value = ''; row.getCell(19).value = 'G';
      }
      
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { 
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_CostElement_${costElement}_${companyCode}_${realisasiItems.length}items.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating grouped jurnal SAP:', error);
      toast.error('Gagal membuat jurnal SAP untuk group. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP TXT untuk Group Cost Element (semua realisasi dalam group)
  const handleDownloadJurnalSAPPerCostElementGroupTxt = (realisasiItems: RealisasiData[], item: Accrual, costElement: string, headerText = '', lineText = '') => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    const companyCode = item.companyCode || '2000';
    
    const rows = groupedRealisasiRows(realisasiItems.map(realisasi => ({ item, realisasi }))).map(entry => [
      '', companyCode, 'SA', entry.postingDate, entry.postingDate, 'IDR', '',
      headerText, '', entry.account, entry.amount.toString(), entry.lineText,
      '', entry.costCenter, '', '', '', '', 'G'
    ]);
    
    // Convert to TXT string (tab-separated)
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    
    // Create blob and download
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_CostElement_${costElement}_${companyCode}_${realisasiItems.length}items.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Download Jurnal SAP Excel untuk Group Rincian Accrual (per kdAkunBiaya)
  const handleDownloadJurnalSAPPerRincianGroup = async (entries: CostCenterEntry[], item: Accrual, kdAkunBiaya: string, headerText = '', lineText = '') => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP');
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      const headers1 = ['xblnr','bukrs','blart','bldat','budat','waers','kursf','bktxt','zuonr','hkont','wrbtr','sgtxt','prctr','kostl','','nplnr','aufnr','valut','flag'];
      const headers2 = ['Reference','company','doc type','doc date','posting date','currency','kurs','header text','Vendor/cu:','account','amount','line text','profit center','cost center','','Network','order numi','value date',''];
      worksheet.getRow(1).height = 15; worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => { cell.fill = headerFill; cell.font = { name: 'Calibri', size: 11, bold: true }; cell.alignment = { horizontal: 'center', vertical: 'bottom' }; });
      worksheet.getRow(2).height = 15; worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => { cell.fill = headerFill; cell.font = { name: 'Calibri', size: 11, bold: true }; cell.alignment = { horizontal: 'center', vertical: 'bottom' }; });
      worksheet.columns = [{width:12},{width:10},{width:9},{width:9},{width:12},{width:10},{width:8},{width:30},{width:12},{width:12},{width:15},{width:30},{width:12},{width:12},{width:3},{width:10},{width:12},{width:12},{width:5}];
      const today = new Date();
      const docDate = `${today.getFullYear()}${String(today.getMonth()+1).padStart(2,'0')}${String(today.getDate()).padStart(2,'0')}`;
      const total = entries.reduce((s,e) => s + Math.abs(e.amount), 0);
      let currentRow = 3;
      const writeRow = (hkont: string, wrbtr: number, kostl: string, bktxt: string, sgtxt: string) => {
        const row = worksheet.getRow(currentRow++);
        row.height = 15;
        row.getCell(1).value=''; row.getCell(2).value=companyCode; row.getCell(3).value='SA';
        row.getCell(4).value=docDate; row.getCell(5).value=docDate; row.getCell(6).value='IDR';
        row.getCell(7).value=''; row.getCell(8).value=bktxt; row.getCell(9).value='';
        row.getCell(10).value=hkont;
        row.getCell(11).value=Math.round(Math.abs(wrbtr))*(wrbtr<0?-1:1);
        row.getCell(11).numFmt='0';
        row.getCell(12).value=sgtxt; row.getCell(13).value=''; row.getCell(14).value=kostl;
        row.getCell(15).value=''; row.getCell(16).value=''; row.getCell(17).value='';
        row.getCell(18).value=''; row.getCell(19).value='G';
      };
      // 1 baris KREDIT: kdAkr, -total
      writeRow(item.kdAkr, -Math.round(total), '', headerText, lineText);
      // N baris DEBIT: per entry
      for (const e of entries) {
        writeRow(e.kdAkunBiaya || item.kdAkunBiaya, Math.round(Math.abs(e.amount)), accrualJournalCostCenter(item, e), e.headerText || headerText, e.lineText || lineText);
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_Accrual_${kdAkunBiaya}_${companyCode}_${entries.length}entri.xlsx`;
      document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating jurnal rincian accrual group:', error);
      toast.error('Gagal membuat jurnal SAP. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP TXT untuk Group Rincian Accrual (per kdAkunBiaya)
  const handleDownloadJurnalSAPPerRincianGroupTxt = (entries: CostCenterEntry[], item: Accrual, kdAkunBiaya: string, headerText = '', lineText = '') => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    const companyCode = item.companyCode || '2000';
    const today = new Date();
    const docDate = `${today.getFullYear()}${String(today.getMonth()+1).padStart(2,'0')}${String(today.getDate()).padStart(2,'0')}`;
    const total = entries.reduce((s,e) => s + Math.abs(e.amount), 0);
    const rows: string[][] = [];
    // 1 baris KREDIT: kdAkr, -total
    rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '', headerText, '', item.kdAkr, (-Math.round(total)).toString(), lineText, '', '', '', '', '', '', 'G']);
    // N baris DEBIT: per entry
    for (const e of entries) {
      rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '', e.headerText || headerText, '', e.kdAkunBiaya || item.kdAkunBiaya, Math.round(Math.abs(e.amount)).toString(), e.lineText || lineText, '', accrualJournalCostCenter(item, e), '', '', '', '', 'G']);
    }
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_Accrual_${kdAkunBiaya}_${companyCode}_${entries.length}entri.txt`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
  };

  
  const handleDownloadJurnalSAPTxt = (item: Accrual, headerText = '', lineText = '') => {
    if (isHandak(item)) { toast.info('Download jurnal gabungan HANDAK dari menu jurnal pada baris periode.'); return; }
    // Use company code from item
    const companyCode = item.companyCode || '2000';
    
    if (!item.companyCode) {
      toast.error('Company code tidak ditemukan untuk item ini');
      return;
    }
    
    // Build TXT content (tab-separated)
    const rows: string[][] = [];
    
    // Calculate total accrual for this specific item
    const eligiblePeriods = (item.periodes || []).filter(p => {
      if (item.pembagianType === 'manual') return true;
      
      // Untuk otomatis, cek tanggal periode saja
      // Parse bulan periode (format: "Jan 2026")
      const [bulanName, tahunStr] = p.bulan.split(' ');
      const bulanMap: Record<string, number> = {
        'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5,
        'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11
      };
      const periodeBulan = bulanMap[bulanName];
      const periodeTahun = parseInt(tahunStr);
      
      // Tanggal 1 bulan periode tersebut
      const today = new Date();
      const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const periodeDateOnly = new Date(periodeTahun, periodeBulan, 1);
      
      // Akui accrual jika sudah jatuh tempo ATAU jika sudah ada realisasi
      const totalRealisasi = p.totalRealisasi ?? 0;
      const hasRealisasi = totalRealisasi > 0;
      return todayDate >= periodeDateOnly || hasRealisasi;
    });
    const totalAccrual = eligiblePeriods.reduce((sum,p) => sum + (item.pembagianType === 'manual' ? p.amountAccrual : Math.abs(p.amountAccrual)), 0);
    
    const absTotalAccrual = totalAccrual;
    if (absTotalAccrual > 0) {
      const todayDoc = new Date();
      const docDate = `${todayDoc.getFullYear()}${String(todayDoc.getMonth() + 1).padStart(2, '0')}${String(todayDoc.getDate()).padStart(2, '0')}`;
      const year = todayDoc.getFullYear();
      
      // Entry 1: DEBIT - Kode Akun Biaya (positive amount)
      const masterRows = item.costCenterAllocations?.length
        ? eligiblePeriods.flatMap(p => accrualJournalDetails(item, p.costcenters || [], p.amountAccrual))
        : [];
      const creditAmount = masterRows.length
        ? masterRows.reduce((sum, detail) => sum + Math.round(Math.abs(detail.amount)), 0)
        : Math.round(absTotalAccrual);
      if (masterRows.length) {
        for (const detail of masterRows) rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '', headerText, '', detail.kdAkunBiaya || item.kdAkunBiaya, Math.round(Math.abs(detail.amount)).toString(), lineText, '', accrualJournalCostCenter(item, detail), '', '', '', '', 'G']);
      } else rows.push([
        '',
        companyCode,
        'SA',
        docDate,
        docDate,
        'IDR',
        '',
        headerText,
        '',
        item.kdAkunBiaya,
        Math.round(absTotalAccrual).toString(),
        lineText,
        '',
        accrualJournalCostCenter(item),
        '',
        '',
        '',
        '',
        'G'
      ]);
      
      // Entry 2: KREDIT - Kode Akun Accrual (negative amount)
      rows.push([
        '',
        companyCode,
        'SA',
        docDate,
        docDate,
        'IDR',
        '',
        headerText,
        '',
        item.kdAkr,
        (-creditAmount).toString(),
        lineText,
        '',
        '', // Cost center kosong untuk akun accrual
        '',
        '',
        '',
        '',
        'G'
      ]);
      
      // Convert to TXT string (tab-separated)
      const txtContent = rows.map(row => row.join('\t')).join('\n');
      
      // Create blob and download
      const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_${companyCode}_${item.noPo || item.id}_${year}.txt`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  // Jurnal SAP untuk Realisasi: template sama, kode akun biaya di bawah kode akun accrual (row1 = accrual, row2 = biaya)
  const handleDownloadJurnalSAPRealisasiPerItem = async (item: Accrual, headerText = '', lineText = '') => {
    try {
      const { ExcelJS: ExcelJSLib } = await loadExcelLibraries();
      const companyCode = item.companyCode || '2000';
      if (!item.companyCode) {
        toast.error('Company code tidak ditemukan untuk item ini');
        return;
      }
      const totalRealisasi = calculateItemRealisasi(item);
      if (totalRealisasi <= 0) {
        toast.info('Tidak ada realisasi untuk item ini.');
        return;
      }
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP Realisasi');
      worksheet.getRow(1).height = 15;
      const headers1 = [
        'xblnr', 'bukrs', 'blart', 'bldat', 'budat', 'waers', 'kursf', 'bktxt',
        'zuonr', 'hkont', 'wrbtr', 'sgtxt', 'prctr', 'kostl', '', 'nplnr', 'aufnr', 'valut', 'flag'
      ];
      const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFFE699' } };
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.getRow(2).height = 15;
      const headers2 = [
        'Reference', 'company', 'doc type', 'doc date', 'posting date', 'currency', 'kurs',
        'header text', 'Vendor/cu:', 'account', 'amount', 'line text', 'profit center',
        'cost center', '', 'Network', 'order numi', 'value date', ''
      ];
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any) => {
        cell.fill = headerFill;
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.columns = [
        { width: 12 }, { width: 10 }, { width: 9 }, { width: 9 }, { width: 12 }, { width: 10 }, { width: 8 },
        { width: 30 }, { width: 12 }, { width: 12 }, { width: 15 }, { width: 30 }, { width: 12 }, { width: 12 },
        { width: 3 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 5 }
      ];
      const year = new Date(item.startDate).getFullYear();
      const entries = (item.periodes ?? []).flatMap(periode => (periode.realisasis ?? []).map(realisasi => ({ item, realisasi })));
      if (!checkHandakDetails(item, entries.map(entry => entry.realisasi))) return;
      let currentRow = 3;
      for (const entry of groupedRealisasiRows(entries)) {
        const row = worksheet.getRow(currentRow++);
        row.height = 15;
        row.getCell(1).value = ''; row.getCell(2).value = companyCode; row.getCell(3).value = 'SA';
        row.getCell(4).value = entry.postingDate; row.getCell(5).value = entry.postingDate; row.getCell(6).value = 'IDR';
        row.getCell(7).value = ''; row.getCell(8).value = headerText; row.getCell(9).value = '';
        row.getCell(10).value = entry.account; row.getCell(11).value = entry.amount;
        row.getCell(11).numFmt = '0';
        row.getCell(12).value = entry.lineText; row.getCell(13).value = ''; row.getCell(14).value = entry.costCenter;
        row.getCell(15).value = ''; row.getCell(16).value = ''; row.getCell(17).value = '';
        row.getCell(18).value = ''; row.getCell(19).value = 'G';
      }

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_Realisasi_${companyCode}_${item.noPo || item.id}_${year}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating Jurnal SAP Realisasi:', error);
      toast.error('Gagal membuat jurnal SAP realisasi. Silakan coba lagi.');
    }
  };

  // Download Jurnal Detail per Cost Center (grouped by Kode Akun)
  const handleDownloadJurnalDetail = async (kodeAkun?: string, periode?: string) => {
    try {
      // Build query parameters
      const params = new URLSearchParams();
      params.append('detail', 'true');
      params.append('format', 'txt');
      
      if (periode) {
        params.append('periode', periode);
      }
      
      // Note: Backend akan auto-group by kode akun, tidak perlu filter by kodeAkun disini
      // Karena kita ingin lihat semua breakdown

      const response = await fetch(`/api/accrual/jurnal/download?${params.toString()}`);
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to download jurnal');
      }

      // Download file
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      
      const timestamp = new Date().toISOString().split('T')[0];
      link.download = `jurnal_detail_${kodeAkun || 'all'}_${timestamp}.txt`;
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error downloading jurnal detail:', error);
      toast.error('Gagal download jurnal detail. Silakan coba lagi.');
    }
  };

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    
    // If kode akun changes, reset klasifikasi
    if (name === 'kdAkr') {
      setFormData(prev => ({ ...prev, [name]: value, klasifikasi: '' }));
    } else if (name === 'jumlahPeriode') {
      // Tambah/kurangi slot periode; manual = isi sendiri per periode, tidak dibagi dari Amount
      const newCount = parseInt(value) || 0;
      setFormData(prev => {
        const prevAmounts = prev.periodeAmounts || [];
        let newPeriodeAmounts: string[];
        if (newCount > prevAmounts.length) {
          newPeriodeAmounts = [...prevAmounts, ...Array(newCount - prevAmounts.length).fill('')];
        } else if (newCount < prevAmounts.length) {
          newPeriodeAmounts = prevAmounts.slice(0, newCount);
        } else {
          newPeriodeAmounts = prevAmounts.length ? [...prevAmounts] : Array(newCount).fill('');
        }
        return { ...prev, [name]: value, periodeAmounts: newPeriodeAmounts };
      });
    } else if (name === 'pembagianType') {
      if (editingId !== null) {
        // Edit mode: preserve existing periodeAmounts — just change the type
        setFormData(prev => ({ ...prev, [name]: value }));
      } else {
        // Add mode: initialize slots for manual, clear for otomatis
        if (value === 'manual') {
          const count = parseInt(formData.jumlahPeriode) || 12;
          const newPeriodeAmounts = Array(count).fill('');
          setFormData(prev => ({ ...prev, [name]: value, periodeAmounts: newPeriodeAmounts }));
        } else {
          setFormData(prev => ({ ...prev, [name]: value, periodeAmounts: [] }));
        }
      }
    } else {
      setFormData(prev => ({ ...prev, [name]: value }));
    }
  }, [formData.jumlahPeriode, editingId]);

  const handlePeriodeAmountChange = (index: number, value: string) => {
    setFormData(prev => {
      const newAmounts = [...prev.periodeAmounts];
      newAmounts[index] = value;
      const newSum = newAmounts.reduce((s, a) => s + (parseFloat(a) || 0), 0);
      return { ...prev, periodeAmounts: newAmounts, totalAmount: newSum.toFixed(2) };
    });
  };

  const handleEdit = useCallback((item: Accrual) => {
    setEditingId(item.id);
    
    // Always load periodeAmounts from existing periods (supports type switching without data loss)
    const periodeAmounts = item.periodes
      ? item.periodes.map(p => Math.abs(p.amountAccrual).toString())
      : [];
    
    setFormData({
      companyCode: item.companyCode || '',
      noPo: item.noPo || '',
      assignment: item.alokasi || '',
      kdAkr: item.kdAkr,
      kdAkunBiaya: item.kdAkunBiaya,
      vendor: item.vendor,
      deskripsi: item.deskripsi,
      headerText: item.headerText || '',
      klasifikasi: item.klasifikasi || '',
      totalAmount: Math.abs(item.totalAmount).toString(),
      saldoAwal: item.saldoAwal != null ? String(item.saldoAwal) : '',
      costCenter: item.costCenter || '',
      costCenterAllocations: (item.costCenterAllocations || []).map(row => ({costCenter: row.costCenter, percentage: String(row.basisPoints / 100)})),
      startDate: item.startDate.split('T')[0],
      jumlahPeriode: item.jumlahPeriode.toString(),
      pembagianType: item.pembagianType,
      periodeAmounts: periodeAmounts,
    });
    setShowModal(true);
  }, []);

  const handleDelete = useCallback((id: number) => {
    showConfirm(
      'Hapus data accrual?',
      'Aksi ini tidak dapat dibatalkan. Semua periode dan realisasi terkait akan ikut terhapus.',
      async () => {
        try {
          const response = await fetch(`/api/accrual?id=${id}`, { method: 'DELETE' });
          if (!response.ok) throw new Error('Failed to delete accrual');
          fetchAccrualData();
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          toast.success('Data berhasil dihapus!');
        } catch (error) {
          console.error('Error deleting accrual:', error);
          toast.error('Gagal menghapus data');
        }
      }
    );
  }, [showConfirm, fetchAccrualData]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    showConfirm(
      `Hapus ${selectedIds.size} data accrual?`,
      'Semua data yang dipilih beserta periode dan realisasinya akan dihapus permanen.',
      async () => {
        setDeletingSelected(true);
        try {
          const ids = Array.from(selectedIds).join(',');
          const response = await fetch(`/api/accrual?ids=${ids}`, { method: 'DELETE' });
          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || 'Gagal menghapus');
          }
          const data = await response.json();
          setSelectedIds(new Set());
          fetchAccrualData();
          toast.success(data.count != null ? `${data.count} data berhasil dihapus.` : 'Data berhasil dihapus.');
        } catch (error) {
          console.error('Error bulk delete:', error);
          toast.error('Gagal menghapus data terpilih');
        } finally {
          setDeletingSelected(false);
        }
      }
    );
  }, [selectedIds, showConfirm, fetchAccrualData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let costCenterAllocations: CostCenterAllocation[];
    try {
      costCenterAllocations = isHandak(formData) ? [] : parseAllocationDraft(formData.costCenterAllocations);
    } catch {
      setAllocationAttempted(true);
      requestAnimationFrame(() => document.getElementById('master-cc-error')?.focus());
      return;
    }
    setSubmitting(true);

    try {
      const isEditing = editingId !== null;
      const url = isEditing ? `/api/accrual?id=${editingId}` : '/api/accrual';
      const method = isEditing ? 'PUT' : 'POST';
      // Manual: tambah = user isi Amount saja, periode 0; edit = kirim nilai periode yang sudah ada
      const totalAmountToSend = parseFloat(formData.totalAmount) || 0;
      const saldoAwalToSend = formData.saldoAwal.trim() !== '' ? parseFloat(formData.saldoAwal) : null;
      const periodeCount = Math.max(1, parseInt(formData.jumlahPeriode) || 12);
      const periodeAmountsToSend = formData.pembagianType === 'manual'
        ? (isEditing && formData.periodeAmounts?.length ? formData.periodeAmounts : Array(periodeCount).fill('0'))
        : null;
      const startDateToSend = formData.startDate || new Date().toISOString().split('T')[0];

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          companyCode: formData.companyCode || null,
          noPo: formData.noPo || null,
          kdAkr: formData.kdAkr || '-',
          alokasi: formData.assignment || null,
          kdAkunBiaya: isHandak(formData) ? '-' : formData.kdAkunBiaya || '-',
          vendor: formData.vendor || '-',
          deskripsi: formData.deskripsi || '-',
          headerText: formData.headerText || null,
          klasifikasi: formData.klasifikasi || null,
          totalAmount: totalAmountToSend,
          saldoAwal: saldoAwalToSend,
          costCenter: costCenterAllocations.length ? costCenterAllocations[0].costCenter : formData.costCenter || null,
          costCenterAllocations,
          startDate: startDateToSend,
          jumlahPeriode: periodeCount,
          pembagianType: formData.pembagianType,
          periodeAmounts: periodeAmountsToSend,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.details || (isEditing ? 'Failed to update accrual' : 'Failed to create accrual'));
      }

      // Reset form dan tutup modal lebih dulu, lalu alert, lalu background refresh
      setFormData({
        companyCode: '',
        noPo: '',
        assignment: '',
        kdAkr: '',
        kdAkunBiaya: '',
        vendor: '',
        deskripsi: '',
        headerText: '',
        klasifikasi: '',
        totalAmount: '',
        saldoAwal: '',
        costCenter: '',
        costCenterAllocations: [],
        startDate: '',
        jumlahPeriode: '12',
        pembagianType: 'otomatis',
        periodeAmounts: [],
      });
      setEditingId(null);
      setShowModal(false);

      toast.success(isEditing ? 'Data accrual berhasil diupdate!' : 'Data accrual berhasil ditambahkan!');

      // Background refresh tanpa full-page loading spinner
      const accrualRes = await fetch('/api/accrual');
      if (accrualRes.ok) setAccrualData(await accrualRes.json());
    } catch (error) {
      console.error('Error creating accrual:', error);
      toast.error('Gagal menambahkan data accrual. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  const loadRealisasi = async (id: number | undefined) => {
    realisasiRead.current?.abort();
    if (id == null) { setLoadingRealisasiData(false); setRealisasiReadFailed(true); return; }
    const controller = new AbortController();
    realisasiRead.current = controller;
    setLoadingRealisasiData(true);
    setRealisasiReadFailed(false);
    try {
      const response = await fetch(`/api/accrual/realisasi?periodeId=${id}`, { signal: controller.signal });
      if (!response.ok) throw new Error('Realisasi read failed');
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('Invalid realisasi response');
      if (!controller.signal.aborted) setRealisasiData(data);
    } catch {
      if (!controller.signal.aborted) setRealisasiReadFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoadingRealisasiData(false);
    }
  };

  const handleOpenRealisasiModal = async (periode: AccrualPeriode, viewOnly = false) => {
    clearColumnFilterScope('real:');
    setSelectedRealisasiIds(new Set());
    setSelectedPeriode(periode);
    setRealisasiViewOnly(viewOnly);
    setShowRealisasiModal(true);
    setRealisasiData([]);
    const parent = accrualData.find(item => item.periodes?.some(p => p.id === periode.id));
    setCurrentAccrualItem(parent || null);
    await loadRealisasi(periode.id);
  };

  const handleRealisasiInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setRealisasiForm(prev => ({ ...prev, [name]: value }));
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedPeriode) return;

    const periodeId = selectedPeriode.id;
    if (periodeId == null) {
      toast.error('Periode belum memiliki id. Tidak bisa import realisasi.');
      return;
    }

    setUploadingExcel(true);
    try {
      // Kirim ke batch import API (support XML & Excel) - satu request, bukan N request
      const formData = new FormData();
      formData.append('file', file);
      formData.append('periodeId', periodeId.toString());

      const response = await fetch('/api/accrual/realisasi/import', {
        method: 'POST',
        body: formData,
      });

      const result = await response.json();

      if (!response.ok) {
        toast.error(`Gagal import realisasi: ${result.error}`, { description: result.details || '' });
        return;
      }

      // Tampilkan hasil langsung tanpa menunggu refresh
      const isXml = file.name.toLowerCase().endsWith('.xml');
      let message = `Import ${isXml ? 'XML' : 'Excel'} selesai!\nBerhasil: ${result.successCount} data\nGagal: ${result.errorCount} data\nDiabaikan (total/kosong): ${result.skippedCount ?? 0} baris`;
      if (result.errors && result.errors.length > 0) {
        message += '\n\nDetail Error:\n' + result.errors.slice(0, 10).join('\n');
        if (result.errors.length > 10) {
          message += `\n... dan ${result.errors.length - 10} error lainnya`;
        }
      }
      if (result.successCount === 0 && result.errorCount > 0) toast.error(message);
      else toast.info(message);

      // Background: refresh realisasi & accrual secara paralel (tanpa full-page loading)
      const [realisasiRes, accrualRes] = await Promise.all([
        fetch(`/api/accrual/realisasi?periodeId=${periodeId}`),
        fetch('/api/accrual'),
      ]);
      if (realisasiRes.ok) setRealisasiData(await realisasiRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        const updatedAccrual = accruals.find((acc: Accrual) =>
          acc.periodes?.some(p => p.id === periodeId)
        );
        if (updatedAccrual) {
          const updatedPeriode = updatedAccrual.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
          if (updatedPeriode) setSelectedPeriode(updatedPeriode);
        }
      }
    } catch (error) {
      console.error('Error uploading file:', error);
      toast.error('Gagal mengupload file. Silakan coba lagi.');
    } finally {
      setUploadingExcel(false);
      e.target.value = '';
    }
  };

  const handleRealisasiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeriode) return;
    if (isHandak(currentAccrualItem) && !isHandakGL(realisasiForm.kdAkunBiaya)) {
      toast.error('Pilih salah satu dari tiga GL HANDAK.'); return;
    }
    setSubmittingRealisasi(true);
    try {
      const isEditing = editingRealisasiId !== null;
      const url = isEditing ? `/api/accrual/realisasi?id=${editingRealisasiId}` : '/api/accrual/realisasi';
      const method = isEditing ? 'PUT' : 'POST';
      
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accrualPeriodeId: selectedPeriode.id,
          tanggalRealisasi: realisasiForm.tanggalRealisasi,
          amount: parseFloat(realisasiForm.amount),
          headerText: realisasiForm.headerText || null,
          lineText: realisasiForm.lineText || null,
          keterangan: realisasiForm.keterangan || null,
          kdAkunBiaya: realisasiForm.kdAkunBiaya || null,
          costCenter: realisasiForm.costCenter || null,
        }),
      });

      if (!response.ok) throw new Error('Failed to save realisasi');

      // Reset form and editing state
      setRealisasiForm({
        tanggalRealisasi: new Date().toISOString().split('T')[0],
        amount: '',
        headerText: '',
        lineText: '',
        keterangan: '',
        kdAkunBiaya: '',
        costCenter: '',
      });
      setEditingRealisasiId(null);

      toast.success(isEditing ? 'Realisasi berhasil diupdate!' : 'Realisasi berhasil ditambahkan!');

      // Background: parallel refresh tanpa full-page loading
      const periodeId = selectedPeriode.id;
      const [realisasiRes, accrualRes] = await Promise.all([
        fetch(`/api/accrual/realisasi?periodeId=${periodeId}`),
        fetch('/api/accrual'),
      ]);
      if (realisasiRes.ok) setRealisasiData(await realisasiRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        const updatedAccrual = accruals.find((acc: Accrual) =>
          acc.periodes?.some(p => p.id === periodeId)
        );
        if (updatedAccrual) {
          const updatedPeriode = updatedAccrual.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
          if (updatedPeriode) setSelectedPeriode(updatedPeriode);
        }
      }
    } catch (error) {
      console.error('Error saving realisasi:', error);
      toast.error('Gagal menyimpan realisasi');
    } finally {
      setSubmittingRealisasi(false);
    }
  };

  const handleDeleteRealisasi = (id: number) => {
    showConfirm(
      'Hapus realisasi ini?',
      'Data realisasi ini akan dihapus permanen dan tidak dapat dikembalikan.',
      async () => {
        try {
          const response = await fetch(`/api/accrual/realisasi?id=${id}`, { method: 'DELETE' });
          if (!response.ok) throw new Error('Failed to delete realisasi');
          setRealisasiData(prev => prev.filter(r => r.id !== id));
          toast.success('Realisasi berhasil dihapus!');
          const periodeId = selectedPeriode?.id;
          const [realisasiRes, accrualRes] = await Promise.all([
            periodeId ? fetch(`/api/accrual/realisasi?periodeId=${periodeId}`) : Promise.resolve(null),
            fetch('/api/accrual'),
          ]);
          if (realisasiRes?.ok) setRealisasiData(await realisasiRes.json());
          if (accrualRes.ok) {
            const accruals = await accrualRes.json();
            setAccrualData(accruals);
            if (periodeId) {
              const updatedAccrual = accruals.find((acc: Accrual) =>
                acc.periodes?.some(p => p.id === periodeId)
              );
              if (updatedAccrual) {
                const updatedPeriode = updatedAccrual.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
                if (updatedPeriode) setSelectedPeriode(updatedPeriode);
              }
            }
          }
        } catch (error) {
          console.error('Error deleting realisasi:', error);
          toast.error('Gagal menghapus realisasi');
        }
      }
    );
  };

  // Toggle selection realisasi
  const handleToggleRealisasiSelection = (id: number) => {
    setSelectedRealisasiIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  };

  // Toggle select all realisasi
  const handleToggleSelectAllRealisasi = () => {
    if (visibleRealisasi.every(row => selectedRealisasiIds.has(row.id))) {
      setSelectedRealisasiIds(new Set());
    } else {
      setSelectedRealisasiIds(new Set(visibleRealisasi.map(r => r.id)));
    }
  };

  // Bulk delete realisasi
  const handleBulkDeleteRealisasi = async () => {
    if (selectedRealisasiIds.size === 0) {
      toast.info('Pilih minimal satu realisasi untuk dihapus');
      return;
    }

    const count = selectedRealisasiIds.size;
    showConfirm(
      `Hapus ${count} realisasi yang dipilih?`,
      'Semua realisasi yang dipilih akan dihapus permanen.',
      async () => {
        setDeletingBulkRealisasi(true);
        try {
      const ids = Array.from(selectedRealisasiIds);

      // Single batch delete request instead of N sequential requests
      const response = await fetch(`/api/accrual/realisasi?ids=${ids.join(',')}`, {
        method: 'DELETE',
      });

      if (!response.ok) throw new Error('Failed to delete realisasi');
      const data = await response.json();

      // Update local state immediately
      const deletedSet = new Set(ids);
      setRealisasiData(prev => prev.filter(r => !deletedSet.has(r.id)));
      setSelectedRealisasiIds(new Set());

      toast.success(`Berhasil menghapus ${data.count ?? ids.length} realisasi!`);

      // Background: refresh in parallel for accurate computed values
      const periodeId = selectedPeriode?.id;
      const [realisasiRes, accrualRes] = await Promise.all([
        periodeId ? fetch(`/api/accrual/realisasi?periodeId=${periodeId}`) : Promise.resolve(null),
        fetch('/api/accrual'),
      ]);
      if (realisasiRes?.ok) setRealisasiData(await realisasiRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        if (periodeId) {
          const updatedAccrual = accruals.find((acc: Accrual) =>
            acc.periodes?.some(p => p.id === periodeId)
          );
          if (updatedAccrual) {
            const updatedPeriode = updatedAccrual.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
            if (updatedPeriode) setSelectedPeriode(updatedPeriode);
          }
        }
      }
    } catch (error) {
      console.error('Error bulk deleting realisasi:', error);
      toast.error('Gagal menghapus realisasi');
    } finally {
      setDeletingBulkRealisasi(false);
    }
      }
    );
  };

  // -------------------------------------------------------------------------

  const handleOpenQuickRincianModal = (accrual: Accrual, periode: AccrualPeriode) => {
    setQuickRincianAccrual(accrual);
    setQuickRincianPeriode(periode);
    setQuickRincianForm({
      kdAkunBiaya: isHandak(accrual) ? '' : accrual.kdAkunBiaya || '',
      costCenter: accrual.costCenter || '',
      amount: isHandak(accrual) ? '' : Math.abs(periode.amountAccrual).toString(),
      headerText: accrual.headerText || '',
      lineText: '',
      keterangan: '',
    });
    setShowQuickRincianModal(true);
  };

  const handleQuickRincianSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickRincianPeriode || !quickRincianAccrual) return;
    if (isHandak(quickRincianAccrual) && !isHandakGL(quickRincianForm.kdAkunBiaya)) {
      toast.error('Pilih salah satu dari tiga GL HANDAK.'); return;
    }
    setSubmittingQuickRincian(true);
    try {
      const response = await fetch('/api/accrual/periode-costcenter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accrualPeriodeId: quickRincianPeriode.id,
          costCenter: quickRincianForm.costCenter || null,
          kdAkunBiaya: quickRincianForm.kdAkunBiaya || null,
          amount: parseFloat(quickRincianForm.amount),
          headerText: quickRincianForm.headerText || null,
          lineText: quickRincianForm.lineText || null,
          keterangan: quickRincianForm.keterangan || null,
        }),
      });
      if (!response.ok) throw new Error('Failed to save');
      toast.success('Rincian berhasil ditambahkan!');
      setShowQuickRincianModal(false);

      // Hindari full refresh (yang memicu loading/skeleton): cukup update item accrual terkait.
      try {
        const updatedRes = await fetch(`/api/accrual?id=${quickRincianAccrual.id}`);
        if (updatedRes.ok) {
          const records = await updatedRes.json();
          const updated = records?.[0];
          if (updated) {
            setAccrualData(prev => {
              const idx = prev.findIndex(a => a.id === updated.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = updated;
                return next;
              }
              return [updated, ...prev];
            });
          }
        }
      } catch {
        // no-op: realtime update fallback dari SSE tetap akan sinkronkan data
      }
    } catch (error) {
      console.error('Error saving quick rincian:', error);
      toast.error('Gagal menyimpan rincian');
    } finally {
      setSubmittingQuickRincian(false);
    }
  };

  const loadAccrualCostCenter = async (id: number | undefined) => {
    costCenterRead.current?.abort();
    if (id == null) { setLoadingCostCenterData(false); setCostCenterReadFailed(true); return; }
    const controller = new AbortController();
    costCenterRead.current = controller;
    setLoadingCostCenterData(true);
    setCostCenterReadFailed(false);
    try {
      const res = await fetch(`/api/accrual/periode-costcenter?periodeId=${id}`, { signal: controller.signal });
      if (!res.ok) throw new Error('Accrual cost center read failed');
      const data: unknown = await res.json();
      if (!Array.isArray(data)) throw new Error('Invalid accrual cost center response');
      if (!controller.signal.aborted) setCostCenterData(data);
    } catch {
      if (!controller.signal.aborted) setCostCenterReadFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoadingCostCenterData(false);
    }
  };

  const handleOpenCostCenterModal = async (accrual: Accrual, periode: AccrualPeriode) => {
    clearColumnFilterScope('cc:');
    setCostCenterModalAccrual(accrual);
    setCostCenterModalPeriode(periode);
    setShowCostCenterModal(true);
    setCostCenterData([]);
    setEditingCostCenterId(null);
    setSelectedCostCenterIds(new Set());
    setCostCenterForm({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
    await loadAccrualCostCenter(periode.id);
  };

  const handleCostCenterInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setCostCenterForm(prev => ({ ...prev, [name]: value }));
  };

  const handleCostCenterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!costCenterModalPeriode) return;
    if (isHandak(costCenterModalAccrual) && !isHandakGL(costCenterForm.kdAkunBiaya)) {
      toast.error('Pilih salah satu dari tiga GL HANDAK.'); return;
    }
    const periodeId = costCenterModalPeriode.id;
    if (periodeId == null) {
      toast.error('Periode belum memiliki id. Tidak bisa simpan cost center.');
      return;
    }
    setSubmittingCostCenter(true);
    try {
      const isEditing = editingCostCenterId !== null;
      const url = isEditing
        ? `/api/accrual/periode-costcenter?id=${editingCostCenterId}`
        : '/api/accrual/periode-costcenter';
      const method = isEditing ? 'PUT' : 'POST';

      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accrualPeriodeId: periodeId,
          costCenter: costCenterForm.costCenter || null,
          kdAkunBiaya: costCenterForm.kdAkunBiaya || null,
          amount: parseFloat(costCenterForm.amount),
          headerText: costCenterForm.headerText || null,
          lineText: costCenterForm.lineText || null,
          keterangan: costCenterForm.keterangan || null,
        }),
      });

      if (!response.ok) throw new Error('Failed to save entry');

      setCostCenterForm({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
      setEditingCostCenterId(null);
      toast.success(isEditing ? 'Rincian berhasil diupdate!' : 'Rincian berhasil ditambahkan!');

      // Refresh list + accrual data in parallel
      const [listRes, accrualRes] = await Promise.all([
        fetch(`/api/accrual/periode-costcenter?periodeId=${periodeId}`),
        fetch('/api/accrual'),
      ]);
      if (listRes.ok) setCostCenterData(await listRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        // Update modal periode with fresh amountAccrual
        const updatedAccrual = accruals.find((a: Accrual) => a.periodes?.some(p => p.id === periodeId));
        if (updatedAccrual) {
          const updatedPeriode = updatedAccrual.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
          if (updatedPeriode) setCostCenterModalPeriode(updatedPeriode);
        }
      }
    } catch (error) {
      console.error('Error saving cost center entry:', error);
      toast.error('Gagal menyimpan rincian');
    } finally {
      setSubmittingCostCenter(false);
    }
  };

  const handleDeleteCostCenter = (id: number) => {
    showConfirm(
      'Hapus rincian ini?',
      'Entri rincian cost center ini akan dihapus permanen.',
      async () => {
        try {
          const res = await fetch(`/api/accrual/periode-costcenter?id=${id}`, { method: 'DELETE' });
          if (!res.ok) throw new Error('Failed to delete');
          setCostCenterData(prev => prev.filter(c => c.id !== id));
          toast.success('Rincian berhasil dihapus!');
          const periodeId = costCenterModalPeriode?.id;
          const [listRes, accrualRes] = await Promise.all([
            periodeId ? fetch(`/api/accrual/periode-costcenter?periodeId=${periodeId}`) : Promise.resolve(null),
            fetch('/api/accrual'),
          ]);
          if (listRes?.ok) setCostCenterData(await listRes.json());
          if (accrualRes.ok) {
            const accruals = await accrualRes.json();
            setAccrualData(accruals);
            if (periodeId) {
              const updatedAccrual = accruals.find((a: Accrual) => a.periodes?.some(p => p.id === periodeId));
              const updatedPeriode = updatedAccrual?.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
              if (updatedPeriode) setCostCenterModalPeriode(updatedPeriode);
            }
          }
        } catch (error) {
          console.error('Error deleting cost center entry:', error);
          toast.error('Gagal menghapus rincian');
        }
      }
    );
  };

  const handleToggleCostCenterSelection = (id: number) => {
    setSelectedCostCenterIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllCostCenter = () => {
    if (visibleCostCenters.every(row => selectedCostCenterIds.has(row.id))) {
      setSelectedCostCenterIds(new Set());
    } else {
      setSelectedCostCenterIds(new Set(visibleCostCenters.map(c => c.id)));
    }
  };

  const handleBulkDeleteCostCenter = () => {
    if (selectedCostCenterIds.size === 0) return;
    showConfirm(
      `Hapus ${selectedCostCenterIds.size} rincian terpilih?`,
      'Semua rincian yang dipilih akan dihapus permanen.',
      async () => {
        setDeletingBulkCostCenter(true);
        try {
      const ids = Array.from(selectedCostCenterIds);
      const res = await fetch(`/api/accrual/periode-costcenter?ids=${ids.join(',')}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete');
      const data = await res.json();

      const deletedSet = new Set(ids);
      setCostCenterData(prev => prev.filter(c => !deletedSet.has(c.id)));
      setSelectedCostCenterIds(new Set());
      toast.success(`Berhasil menghapus ${data.count ?? ids.length} rincian!`);

      const periodeId = costCenterModalPeriode?.id;
      const [listRes, accrualRes] = await Promise.all([
        periodeId ? fetch(`/api/accrual/periode-costcenter?periodeId=${periodeId}`) : Promise.resolve(null),
        fetch('/api/accrual'),
      ]);
      if (listRes?.ok) setCostCenterData(await listRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        if (periodeId) {
          const updatedAccrual = accruals.find((a: Accrual) => a.periodes?.some(p => p.id === periodeId));
          const updatedPeriode = updatedAccrual?.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
          if (updatedPeriode) setCostCenterModalPeriode(updatedPeriode);
        }
      }
    } catch (error) {
      console.error('Error bulk deleting cost center:', error);
      toast.error('Gagal menghapus rincian');
    } finally {
      setDeletingBulkCostCenter(false);
    }
      }
    );
  };

  // -------------------------------------------------------------------------

  const handleCostCenterFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !costCenterModalPeriode) return;

    const periodeId = costCenterModalPeriode.id;
    if (periodeId == null) {
      toast.error('Periode belum memiliki id. Tidak bisa import cost center.');
      return;
    }

    setUploadingCostCenterFile(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('periodeId', periodeId.toString());
      const response = await fetch('/api/accrual/periode-costcenter/import', {
        method: 'POST',
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) {
        toast.error(`Gagal import: ${result.error}`, { description: result.details || '' });
        return;
      }
      let message = `Import selesai!\nBerhasil: ${result.successCount} data\nGagal: ${result.errorCount} data`;
      if (result.errors && result.errors.length > 0) {
        message += `\n\nDetail error:\n${result.errors.slice(0, 5).join('\n')}`;
        if (result.errors.length > 5) message += `\n...dan ${result.errors.length - 5} error lainnya`;
      }
      toast.info(message);

      const [listRes, accrualRes] = await Promise.all([
        fetch(`/api/accrual/periode-costcenter?periodeId=${periodeId}`),
        fetch('/api/accrual'),
      ]);
      if (listRes.ok) setCostCenterData(await listRes.json());
      if (accrualRes.ok) {
        const accruals = await accrualRes.json();
        setAccrualData(accruals);
        const updatedAccrual = accruals.find((a: Accrual) => a.periodes?.some((p: AccrualPeriode) => p.id === periodeId));
        const updatedPeriode = updatedAccrual?.periodes?.find((p: AccrualPeriode) => p.id === periodeId);
        if (updatedPeriode) setCostCenterModalPeriode(updatedPeriode);
      }
    } catch (error) {
      console.error('Error uploading cost center file:', error);
      toast.error('Gagal mengupload file. Silakan coba lagi.');
    } finally {
      setUploadingCostCenterFile(false);
      e.target.value = '';
    }
  };

  const handleGlobalExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setGlobalImportError('');
    setUploadingGlobalExcel(true);
    try {
      // Kirim file ke backend untuk parsing (support XML dan Excel)
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/accrual/realisasi/import', {
        method: 'POST',
        body: formData,
      });

      const result = await response.json();

      if (!response.ok) {
        setGlobalImportError(result.error || 'Import realisasi gagal.');
        toast.error(`Gagal import realisasi: ${result.error}`, { description: result.details || '' });
        return;
      }

      // Tampilkan hasil langsung, lalu refresh di background
      let message = `Import selesai!\nBerhasil: ${result.successCount} data\nGagal: ${result.errorCount} data\nDiabaikan (total/kosong): ${result.skippedCount ?? 0} baris`;
      if (result.errors && result.errors.length > 0) {
        message += '\n\nDetail Error:\n' + result.errors.slice(0, 10).join('\n');
        if (result.errors.length > 10) {
          message += `\n... dan ${result.errors.length - 10} error lainnya`;
        }
      }
      if (result.successCount === 0 && result.errorCount > 0) {
        setGlobalImportError(message);
        toast.error('Tidak ada data realisasi yang berhasil diimport.');
        return;
      }
      toast.info(message);
      setShowImportGlobalModal(false);

      // Background: refresh tanpa full-page loading
      const accrualRes = await fetch('/api/accrual');
      if (accrualRes.ok) setAccrualData(await accrualRes.json());
    } catch (error) {
      console.error('Error uploading file:', error);
      toast.error('Gagal mengupload file. Silakan coba lagi.');
    } finally {
      setUploadingGlobalExcel(false);
      if (e.target) {
        e.target.value = '';
      }
    }
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadingImportExcel(true);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/accrual/import', {
        method: 'POST',
        body: formData,
      });

      let errorData: any = null;
      let errorText = '';

      if (!response.ok) {
        // Coba parse sebagai JSON, jika gagal ambil sebagai text
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
          try {
            errorData = await response.json();
          } catch (jsonError) {
            errorText = await response.text();
          }
        } else {
          errorText = await response.text();
        }

        const warningText =
          errorData?.warnings && Array.isArray(errorData.warnings) && errorData.warnings.length > 0
            ? `\n\nDetail:\n${errorData.warnings.slice(0, 10).join('\n')}${errorData.warnings.length > 10 ? `\n... dan ${errorData.warnings.length - 10} info lainnya` : ''}`
            : '';
        throw new Error((errorData?.error || errorText || 'Failed to import Excel file') + warningText);
      }

      const result = await response.json();
      
      const created = result.createdCount ?? 0;
      const updated = result.updatedCount ?? 0;
      let message = `Import Excel selesai!\n\nBaris diproses: ${result.results.length}`;
      if (created > 0 || updated > 0) {
        message += `\n• Dibuat baru: ${created}\n• Di-update: ${updated}`;
      }
      message += `\n\n(Jika ada baris yang match kode akun + klasifikasi / no PO + vendor, data di-update bukan dibuat baru – total baris di tabel = jumlah accrual unik.)`;
      
      if (result.errors && result.errors.length > 0) {
        message += `\n\nError (${result.errors.length}):\n${result.errors.slice(0, 5).map((e: any) => `${e.kdAkr || 'N/A'}: ${e.error}`).join('\n')}`;
        if (result.errors.length > 5) {
          message += `\n... dan ${result.errors.length - 5} error lainnya`;
        }
      }

      if (result.warnings && result.warnings.length > 0) {
        message += `\n\nWarnings:\n${result.warnings.slice(0, 3).join('\n')}`;
      }

      toast.info(message);
      setShowImportExcelModal(false);

      // Background refresh tanpa full-page loading spinner
      const accrualRes = await fetch('/api/accrual');
      if (accrualRes.ok) setAccrualData(await accrualRes.json());
    } catch (error) {
      console.error('Error importing Excel file:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      // Jika error message terlalu panjang atau mengandung HTML, potong
      const displayError = errorMessage.length > 200 
        ? errorMessage.substring(0, 200) + '...' 
        : errorMessage.replace(/<[^>]*>/g, ''); // Remove HTML tags
      toast.error(`Gagal mengimport file Excel: ${displayError}`);
    } finally {
      setUploadingImportExcel(false);
      e.target.value = '';
    }
  };

  const handleUpdatePeriodeAmount = async (periodeId: number, newAmount: string) => {
    try {
      const response = await fetch(`/api/accrual/periode?id=${periodeId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountAccrual: Math.abs(parseFloat(newAmount)), // accrual disimpan positif
        }),
      });

      if (!response.ok) throw new Error('Failed to update periode amount');

      setEditingPeriodeId(null);
      setEditPeriodeAmount('');
      toast.success('Amount periode berhasil diupdate!');

      // Background refresh tanpa full-page loading spinner
      const accrualRes = await fetch('/api/accrual');
      if (accrualRes.ok) setAccrualData(await accrualRes.json());
    } catch (error) {
      console.error('Error updating periode amount:', error);
      toast.error('Gagal mengupdate amount periode');
    }
  };

  const getStatusBadgeColor = (status: string) => {
    switch (status) {
      case 'Pending':
        return 'bg-orange-100 text-orange-700';
      case 'Approved':
        return 'bg-green-100 text-green-700';
      case 'Reversed':
        return 'bg-red-100 text-red-700';
      default:
        return 'bg-gray-100 text-gray-700';
    }
  };

  return (
    <div className="flex min-h-screen bg-gradient-to-br from-slate-50 to-red-50/20">
      {/* Mobile Sidebar Overlay */}
      {isMobileSidebarOpen && (
        <div 
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}
      
      {/* Sidebar - Always rendered, controlled by transform */}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 ease-in-out ${
        isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
      }`}>
        <Sidebar onClose={() => setIsMobileSidebarOpen(false)} />
      </div>

      {/* Main Content */}
      <div className="flex-1 bg-transparent lg:ml-64 overflow-x-hidden">
        {/* Content area - no z-index needed as overlay is conditionally rendered */}
        
        {/* Header */}
        <Header
          title="Monitoring Accrual"
          subtitle="Monitoring dan input data accrual dengan export laporan SAP"
          onMenuClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
        />

        {/* Content Area */}
        <div className="p-4 sm:p-6 md:p-8">
          {process.env.NEXT_PUBLIC_SETTLEMENT_PREVIEW === "1" && <SettlementPreview open={showSettlement} onClose={() => setShowSettlement(false)} />}
          {/* Loading State */}
          {loading ? (
            <div className="space-y-4">
              <WorkspaceFeedback kind="loading" title="Memuat data accrual" />
              <div ref={skeletonRef} className="space-y-5 motion-reduce:[&>div_*]:animate-none" aria-hidden="true">
              {/* Filter bar skeleton */}
              <div className="sk-card bg-white rounded-xl border border-gray-200 shadow-sm p-3 flex flex-wrap gap-3">
                <Skeleton className="h-9 flex-1 min-w-[200px] rounded-lg" />
                {[1,2,3,4].map(i => <Skeleton key={i} className="h-9 w-28 rounded-lg" />)}
              </div>
              {/* Metric card skeletons */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[1,2,3].map(i => (
                  <div key={i} className="sk-card bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-3.5 w-24 rounded" />
                      <Skeleton className="h-9 w-9 rounded-lg" />
                    </div>
                    <Skeleton className="h-7 w-40 rounded" />
                    <Skeleton className="h-2.5 w-28 rounded" />
                  </div>
                ))}
              </div>
              {/* Table skeleton */}
              <div className="sk-card bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="bg-gray-50 border-b border-gray-200 px-4 py-3.5">
                  <div className="flex gap-3">{[1,2,3,4,5,6,7].map(i => <Skeleton key={i} className="h-4 flex-1 rounded" />)}</div>
                </div>
                {[...Array(9)].map((_,i) => (
                  <div key={i} className={`border-b border-gray-100 px-4 py-3.5 flex gap-3 items-center ${i % 3 === 0 ? 'bg-blue-50/40' : ''}`}>
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-4 w-6 rounded" />
                    {[...Array(8)].map((_,j) => <Skeleton key={j} className="h-4 flex-1 rounded" style={{ opacity: Math.max(0.2, 1 - j * 0.1) }} />)}
                  </div>
                ))}
              </div>
              </div>
            </div>
          ) : !accrualLoad.hasSnapshot ? (
            <WorkspaceFeedback
              kind="error"
              title="Data accrual gagal dimuat"
              description="Coba lagi untuk memuat data. Tidak ada data yang diubah."
              action={{ label: 'Coba lagi', onClick: () => void fetchAccrualData() }}
            />
          ) : (
            <>
              {accrualLoad.phase === 'failed' && (
                <WorkspaceFeedback
                  kind="error"
                  title="Data accrual gagal diperbarui"
                  description="Data terakhir yang berhasil dimuat masih ditampilkan. Coba lagi untuk memeriksa pembaruan."
                  action={{ label: 'Coba lagi', onClick: () => void fetchAccrualData() }}
                  className="mb-5"
                />
              )}
              {accrualLoad.phase === 'pending' && (
                <WorkspaceFeedback kind="loading" title="Memperbarui data accrual" className="mb-5" />
              )}
              {/* Filter Bar */}
              <div ref={filterBarRef} className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-4 mb-5" style={{ opacity: 0 }}>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Search */}
                  <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                    <input
                      type="search"
                      aria-label="Cari accrual"
                      placeholder="Cari akun, vendor, deskripsi..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-transparent text-xs transition-all"
                    />
                  </div>

                {reviewRequested && (
                  <div className="w-full rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" role="status">
                    {reviewScope ? <span><strong>Belum ada realisasi tercatat</strong> · {reviewScope.label}{reviewScope.company ? ' · CoCd ' + reviewScope.company : ''}</span> : <span>Tautan filter tindak lanjut tidak valid.</span>}
                    <Link href="/monitoring-accrual" className="ml-3 inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Tampilkan semua</Link>
                  </div>
                )}
                  {/* As-of month-end filter */}
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                    Periode saldo
                    <select
                      value={filterPeriod}
                      onChange={(e) => setFilterPeriod(e.target.value)}
                      className="px-3 py-2 border border-gray-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-red-400 text-xs transition-all"
                    >
                      <option value="">Semua Periode</option>
                      {availableYears.flatMap(y => BULAN_NAMES.map((m, i) => {
                        const value = `${y}-${String(i + 1).padStart(2, '0')}`;
                        return <option key={value} value={value}>{m} {y}</option>;
                      }))}
                    </select>
                  </label>
                  {filterPeriod && (
                    <button type="button" onClick={() => setFilterPeriod('')} className="px-2 py-2 text-xs text-slate-600 hover:text-red-600">
                      Reset Periode
                    </button>
                  )}

                  {/* Outstanding Saldo inline */}
                  <div ref={metricCard1Ref} className="flex items-center gap-2 px-3 py-2 bg-white border border-gray-200 rounded-lg shadow-sm shrink-0" style={{ opacity: 0 }}>
                    <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                    <div className="leading-tight">
                      <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">
                        Outstanding Saldo{filterPeriod ? ` – Akhir ${periodLabel}` : ''}
                      </p>
                      <p className="text-xs font-bold text-slate-800 font-mono">{formatCurrency(totalSaldo)}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 ml-auto">
                    {[
                      ...(canEdit ? [
                        { label: 'Import Accrual',    icon: <Upload size={13}/>,   onClick: () => setShowImportExcelModal(true) },
                        { label: 'Import Realisasi',  icon: <Upload size={13}/>,   onClick: () => { setGlobalImportError(''); setShowImportGlobalModal(true); } },
                        ...(process.env.NEXT_PUBLIC_SETTLEMENT_PREVIEW === "1" ? [
                          { label: 'Settlement SAP', icon: <Activity size={13}/>, onClick: () => setShowSettlement(true) },
                        ] : []),
                      ] : []),
                      { label: 'Per Item',          icon: <Download size={13}/>, onClick: handleDownloadAllItemsReport },
                      { label: 'Export Global',     icon: <Download size={13}/>, onClick: handleDownloadGlobalReport },
                    ].map((btn, i) => (
                      <button key={i}
                        aria-label={btn.label}
                        title={btn.label}
                        onClick={btn.onClick}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all duration-200 active:scale-95"
                        style={{ backgroundColor: '#dc2626', color: 'white' }}
                        onMouseEnter={e => gsap.to(e.currentTarget, { scale: 1.05, duration: 0.15, ease: 'power2.out' })}
                        onMouseLeave={e => gsap.to(e.currentTarget, { scale: 1,    duration: 0.15, ease: 'power2.out' })}
                      >
                        {btn.icon}
                        <span className="hidden sm:inline">{btn.label}</span>
                      </button>
                    ))}

                    {canEdit && selectedIds.size > 0 && (
                      <button
                        onClick={handleDeleteSelected}
                        disabled={deletingSelected}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all duration-200 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                        style={{ backgroundColor: '#b91c1c', color: 'white' }}
                        onMouseEnter={e => gsap.to(e.currentTarget, { scale: 1.05, duration: 0.15 })}
                        onMouseLeave={e => gsap.to(e.currentTarget, { scale: 1,    duration: 0.15 })}
                      >
                        <Trash2 size={13} />
                        <span>{deletingSelected ? 'Menghapus...' : `Hapus (${selectedIds.size})`}</span>
                      </button>
                    )}

                    {canEdit && (
                      <button
                        onClick={() => setShowModal(true)}
                        className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[11px] font-semibold transition-all duration-200 active:scale-95"
                        style={{ backgroundColor: '#dc2626', color: 'white' }}
                        onMouseEnter={e => gsap.to(e.currentTarget, { scale: 1.05, duration: 0.15 })}
                        onMouseLeave={e => gsap.to(e.currentTarget, { scale: 1,    duration: 0.15 })}
                      >
                        <Plus size={13} />
                        <span className="hidden sm:inline">Tambah Accrual</span>
                        <span className="sm:hidden">Tambah</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

          {/* Table */}
          <div ref={tableContainerRef} className="bg-white rounded-2xl border border-gray-200/80 shadow-sm overflow-hidden" style={{ maxWidth: '100%' }}>
            <style jsx>{`
              .custom-scrollbar::-webkit-scrollbar { height: 8px; width: 8px; }
              .custom-scrollbar::-webkit-scrollbar-track { background: #f8fafc; border-radius: 4px; }
              .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
              .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
              .table-container {
                min-height: calc(100vh - 320px);
                max-height: calc(100vh - 260px);
                overflow: auto;
              }
              @keyframes slideDown {
                from { opacity: 0; transform: translateY(-6px); }
                to   { opacity: 1; transform: translateY(0); }
              }
              .animate-slide-down { animation: slideDown 0.22s ease-out forwards; }
              .tr-item:hover td { background-color: #f8fafc !important; transition: background 0.15s ease; }
            `}</style>

            {/* Table caption bar */}
            <div className="px-4 py-3 border-b border-gray-100 bg-gradient-to-r from-slate-50 to-red-50/30 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-5 bg-gradient-to-b from-red-500 to-rose-600 rounded-full" />
                <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">Data Accrual</span>
                <span className="ml-1 px-2 py-0.5 bg-red-50 border border-red-100 text-red-700 text-[10px] font-bold rounded-full">
                  {filteredData.length} item
                </span>
              </div>
              {mainFilterActive && <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => clearColumnFilterScope('main')}>Reset filter kolom</button>}
              {debouncedSearchTerm && (
                <span className="text-[10px] text-slate-400 italic">Filter aktif: &quot;{debouncedSearchTerm}&quot;</span>
              )}
            </div>

            <div className="table-container custom-scrollbar">
              <table className="w-full text-sm" style={{ minWidth: '1900px', borderCollapse: 'collapse' }}>
                <thead style={{ background: 'linear-gradient(90deg,#7f1d1d,#dc2626)', position: 'sticky', top: 0, zIndex: 10 }}>
                  <tr>
                    {canEdit && (
                      <th className="px-3 py-3 text-center w-10">
                        <input
                          type="checkbox"
                          className="w-3.5 h-3.5 rounded cursor-pointer accent-white"
                          checked={filteredData.length > 0 && filteredData.every((item) => selectedIds.has(item.id))}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds(new Set(filteredData.map((item) => item.id)));
                            else setSelectedIds(new Set());
                          }}
                        />
                      </th>
                    )}
                    {[
                      { label: '',                align: 'center' },
                      { label: 'Company Code',     align: 'left' },
                      { label: 'No PO',            align: 'left' },
                      { label: 'Assignment/Order', align: 'left' },
                      { label: 'Kode Akun Accrual',align: 'left' },
                      { label: 'Kode Akun Biaya',  align: 'left' },
                      { label: 'Vendor',           align: 'left' },
                      { label: 'Deskripsi',        align: 'left' },
                      { label: 'Header Text',      align: 'left' },
                      { label: 'Klasifikasi',      align: 'center' },
                      { label: 'Amount',           align: 'right' },
                      { label: 'Cost Center',      align: 'left' },
                      { label: 'Start Date',       align: 'center' },
                      { label: 'Periode',          align: 'center' },
                      { label: 'Saldo Awal',       align: 'right' },
                      { label: 'Total Accrual',    align: 'right' },
                      { label: 'Total Realisasi',  align: 'right' },
                      { label: 'Saldo',            align: 'right' },
                      { label: 'Actions',          align: 'center' },
                    ].map(h => (
                      <th key={h.label} className="px-3 py-3 whitespace-nowrap"
                        style={{ textAlign: h.align as any, color: '#fecaca', fontSize: 9, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                        {h.label && h.label !== 'Actions' ? renderColumnFilter('main', h.label) : h.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody ref={tableBodyRef} className="divide-y divide-gray-100">
                  {Object.entries(groupedByKodeAkun).map(([kodeAkun, vendorGroups]) => {
                    const isKodeAkunExpanded = mainFilterActive ? !filterCollapsedGroups.has(`account:${kodeAkun}`) : expandedKodeAkun.has(kodeAkun);
                    const allItems = Object.values(vendorGroups).flat();
                    
                    // Calculate totals using cache untuk performa lebih baik; saldo = saldo awal + total accrual - realisasi
                    const totalAmountKodeAkun = allItems.reduce((sum, item) => sum + Math.abs(item.totalAmount || 0), 0);
                    const totalSaldoAwalKodeAkun = allItems.reduce((sum, item) => {
                      const cached = itemTotalsCache.get(item.id);
                      return sum + (cached?.saldoAwal ?? getSaldoAwal(item));
                    }, 0);
                    const totalAccrualKodeAkun = allItems.reduce((sum, item) => {
                      const cached = itemTotalsCache.get(item.id);
                      return sum + (cached?.accrual || 0);
                    }, 0);
                    const totalRealisasiKodeAkun = allItems.reduce((sum, item) => {
                      const cached = itemTotalsCache.get(item.id);
                      return sum + (cached?.realisasi || 0);
                    }, 0);
                    const totalSaldoKodeAkun = allItems.reduce((sum, item) => sum + itemTotalsCache.get(item.id)!.saldo, 0);

                    return (
                      <React.Fragment key={kodeAkun}>
                        {/* Kode Akun Group Header */}
                        <tr className="bg-gradient-to-r from-blue-600/10 to-blue-50 font-semibold border-l-4 border-l-blue-500">
                          {canEdit && <td className="px-2 py-3.5" />}
                          <td className="px-3 py-3.5 text-center">
                            <button type="button"
                                    aria-label={`Grup akun accrual ${kodeAkun}`} aria-expanded={isKodeAkunExpanded}
                              onClick={() => {
                                if (mainFilterActive) { toggleFilteredGroup(`account:${kodeAkun}`); return; }
                                    const newExpanded = new Set(expandedKodeAkun);
                                if (isKodeAkunExpanded) {
                                  newExpanded.delete(kodeAkun);

                                } else {
                                  newExpanded.add(kodeAkun);
                                }
                                setExpandedKodeAkun(newExpanded);
                              }}
                              className="w-6 h-6 rounded-md bg-blue-200/60 hover:bg-blue-300/60 text-blue-800 flex items-center justify-center transition-colors"
                            >
                              {isKodeAkunExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                          </td>
                          <td colSpan={9} className="px-4 py-3.5 text-left">
                            <span className="inline-flex items-center gap-2">
                              <span className="px-2 py-0.5 bg-blue-200/50 text-blue-900 text-[11px] font-bold rounded tracking-wide">KODE AKUN</span>
                              <span className="text-blue-900 font-bold text-sm">{kodeAkun}</span>
                              <span className="text-blue-600/60 text-xs font-medium">({allItems.length} item)</span>
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-blue-900">
                            {formatCurrency(totalAmountKodeAkun)}
                          </td>
                          <td></td><td></td><td></td>
                          <td className="px-3 py-3.5 text-right font-bold text-blue-900">
                            {formatCurrency(totalSaldoAwalKodeAkun)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-bold text-blue-900">
                            {formatCurrency(totalAccrualKodeAkun)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-bold text-blue-900">
                            {formatCurrency(totalRealisasiKodeAkun)}
                          </td>
                          <td className="px-3 py-3.5 text-right font-bold text-blue-900">
                            {formatCurrency(totalSaldoKodeAkun)}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex items-center justify-center gap-1">
                              <div>
                                <button
                                  onClick={(e) => {
                                    const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                                    const items = Object.values(vendorGroups).flat();
                                    if (openKodeAkunDropdown?.key === kodeAkun) {
                                      setOpenKodeAkunDropdown(null);
                                    } else {
                                      const DROPDOWN_H = 180;
                                      const flipUp = rect.bottom + DROPDOWN_H + 8 > window.innerHeight;
                                      setOpenKodeAkunDropdown({ key: kodeAkun, items, rect: { top: rect.bottom, right: window.innerWidth - rect.right, flipUp, buttonTop: rect.top } });
                                    }
                                  }}
                                  className="text-xs bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded transition-colors flex items-center gap-1"
                                  title="Download Jurnal SAP Kode Akun"
                                >
                                  <Download size={12} />
                                  <ChevronDown size={10} />
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>

                        {isKodeAkunExpanded && Object.entries(vendorGroups).map(([vendor, items]) => {
                          const vendorKey = `${kodeAkun}-${vendor}`;
                          const isVendorExpanded = mainFilterActive ? !filterCollapsedGroups.has(`vendor:${vendorKey}`) : expandedVendor.has(vendorKey);
                          
                          // Calculate totals using cache untuk performa
                          const totalAmountVendor = items.reduce((sum, item) => sum + Math.abs(item.totalAmount || 0), 0);
                          const totalAccrualVendor = items.reduce((sum, item) => {
                            const cached = itemTotalsCache.get(item.id);
                            return sum + (cached?.accrual || 0);
                          }, 0);
                          const totalRealisasiVendor = items.reduce((sum, item) => {
                            const cached = itemTotalsCache.get(item.id);
                            return sum + (cached?.realisasi || 0);
                          }, 0);
                          const totalSaldoAwalVendor = items.reduce((sum, item) => {
                            const cached = itemTotalsCache.get(item.id);
                            return sum + (cached?.saldoAwal ?? getSaldoAwal(item));
                          }, 0);
                          const totalSaldoVendor = items.reduce((sum, item) => sum + itemTotalsCache.get(item.id)!.saldo, 0);

                          return (
                            <React.Fragment key={vendorKey}>
                              <tr className="bg-gradient-to-r from-emerald-500/10 to-emerald-50 font-semibold animate-slide-down border-l-4 border-l-emerald-400">
                                {canEdit && <td className="px-2 py-3" />}
                                <td className="px-3 py-3 text-center">
                                  <button type="button"
                                    aria-label={`Grup vendor accrual ${vendor}`} aria-expanded={isVendorExpanded}
                                    onClick={() => {
                                      if (mainFilterActive) { toggleFilteredGroup(`vendor:${vendorKey}`); return; }
                                      const newExpanded = new Set(expandedVendor);
                                      if (isVendorExpanded) {
                                        newExpanded.delete(vendorKey);
                                      } else {
                                        newExpanded.add(vendorKey);
                                      }
                                      setExpandedVendor(newExpanded);
                                    }}
                                    className="w-6 h-6 rounded-md bg-emerald-200/60 hover:bg-emerald-300/60 text-emerald-800 flex items-center justify-center transition-colors ml-4"
                                  >
                                    {isVendorExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                  </button>
                                </td>
                                <td colSpan={9} className="px-4 py-3 text-left">
                                  <span className="inline-flex items-center gap-2">
                                    <span className="px-2 py-0.5 bg-emerald-200/50 text-emerald-900 text-[11px] font-bold rounded tracking-wide">VENDOR</span>
                                    <span className="text-emerald-900 font-bold text-sm">{vendor}</span>
                                    <span className="text-emerald-600/60 text-xs font-medium">({items.length} item)</span>
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right font-bold text-emerald-900">{formatCurrency(totalAmountVendor)}</td>
                                <td></td><td></td><td></td>
                                <td className="px-3 py-3 text-right font-bold text-emerald-900">{formatCurrency(totalSaldoAwalVendor)}</td>
                                <td className="px-3 py-3 text-right font-bold text-emerald-900">{formatCurrency(totalAccrualVendor)}</td>
                                <td className="px-3 py-3 text-right font-bold text-emerald-900">{formatCurrency(totalRealisasiVendor)}</td>
                                <td className="px-3 py-3 text-right font-bold text-emerald-900">{formatCurrency(totalSaldoVendor)}</td>
                                <td></td>
                              </tr>

                              {isVendorExpanded && items.map((item, idx) => {
                          const isExpanded = expandedRows.has(item.id);
                          const periodScope = `period:${item.id}`;
                          const visiblePeriodes = (item.periodes ?? []).filter(p =>
                            cutoff === null || allocationMonthKey(p) <= cutoff ||
                            (p.realisasis ?? []).some(r => dateMonthKey(r.tanggalRealisasi) <= cutoff));
                          const filteredPeriodes = visiblePeriodes.filter(periode => matchesColumnFilters(columnFilters[periodScope] ?? EMPTY_COLUMN_FILTERS, column => {
                            const accrual = cutoff === null || allocationMonthKey(periode) <= cutoff ? Math.abs(periode.amountAccrual) : 0;
                            const realisasi = cutoff === null ? (periode.totalRealisasi ?? 0) : actualRealisasiThrough(periode, cutoff);
                            switch (column) {
                              case 'Periode': return [periode.periodeKe, `Periode ${periode.periodeKe}`];
                              case 'Bulan': return periode.bulan;
                              case 'Accrual': return numberSearch(accrual);
                              case 'Total Realisasi': return numberSearch(realisasi);
                              case 'Saldo': return numberSearch(cutoff === null ? (periode.saldo ?? 0) : accrual - realisasi);
                              default: return '';
                            }
                          }));
                          return (
                            <React.Fragment key={item.id}>
                              <tr className={`tr-item transition-colors duration-100 ${mainFilterActive ? '' : 'animate-slide-down'} ${idx % 2 === 0 ? 'bg-white hover:bg-red-50/20' : 'bg-slate-50/50 hover:bg-red-50/30'}`}>
                                {canEdit && (
                                  <td className="px-2 py-3.5 text-center">
                                    <input
                                      type="checkbox"
                                      checked={selectedIds.has(item.id)}
                                      onChange={() => {
                                        setSelectedIds((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(item.id)) next.delete(item.id);
                                          else next.add(item.id);
                                          return next;
                                        });
                                      }}
                                      className="rounded border-gray-300 text-red-600 focus:ring-red-500"
                                      onClick={(e) => e.stopPropagation()}
                                    />
                                  </td>
                                )}
                                <td className="px-3 py-3.5 text-center">
                                  <button
                                    onClick={() => {
                                      const newExpanded = new Set(expandedRows);
                                      if (isExpanded) {
                                        newExpanded.delete(item.id);
                                      } else {
                                        newExpanded.add(item.id);
                                      }
                                      setExpandedRows(newExpanded);
                                    }}
                                    type="button"
                                    aria-label={`Detail periode accrual ${item.kdAkr}`}
                                    aria-expanded={isExpanded}
                                    className="grid min-h-11 min-w-11 place-items-center rounded-md hover:bg-slate-100 text-slate-600 hover:text-red-600 focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                                  </button>
                                </td>
                          <td className="px-4 py-3.5 text-slate-700 text-xs whitespace-nowrap">{item.companyCode || '-'}</td>
                          <td className="px-4 py-3.5 text-slate-700 text-xs whitespace-nowrap">{item.noPo || '-'}</td>
                          <td className="px-4 py-3.5 text-slate-700 text-xs whitespace-nowrap">{item.alokasi || '-'}</td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span className="text-slate-800 font-semibold text-xs">{item.kdAkr}</span>
                          </td>
                          <td className="px-4 py-3.5 text-slate-700 text-xs">{isHandak(item) ? <HandakGLList /> : item.kdAkunBiaya}</td>
                          <td className="px-4 py-3.5 text-slate-600 text-xs">{item.vendor}</td>
                          <td className="px-4 py-3.5 text-slate-600 text-xs max-w-xs truncate" title={item.deskripsi}>{item.deskripsi}</td>
                          <td className="px-4 py-3.5 text-slate-500 text-xs max-w-xs truncate" title={item.headerText || '-'}>{item.headerText || '-'}</td>
                          <td className="px-4 py-3.5 text-center">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100/80 text-blue-700 border border-blue-200/50">
                              {item.klasifikasi || '-'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right font-semibold text-slate-700 text-xs whitespace-nowrap">
                            {formatCurrency(Math.abs(item.totalAmount))}
                          </td>
                          <td className="px-4 py-3.5 text-slate-700 text-xs min-w-[130px] max-w-[240px] break-words">{costCenterAllocationLabel(item)}</td>
                          <td className="px-4 py-3.5 text-center text-slate-500 text-xs whitespace-nowrap">
                            {formatDate(item.startDate)}
                          </td>
                          <td className="px-4 py-3.5 text-center text-xs whitespace-nowrap">
                            <span className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded text-[10px] font-medium">{item.jumlahPeriode} bln</span>
                          </td>
                          <td className="px-2 py-3.5 text-right text-slate-600 text-xs whitespace-nowrap">
                            
                              {formatCurrency(itemTotalsCache.get(item.id)!.saldoAwal)}
                            
                          </td>
                          <td className="px-2 py-3.5 text-right text-slate-600 text-xs whitespace-nowrap">
                            
                              {formatCurrency(itemTotalsCache.get(item.id)!.accrual)}
                            
                          </td>
                          <td className="px-2 py-3.5 text-right text-blue-600 text-xs whitespace-nowrap">
                            
                              {formatCurrency(itemTotalsCache.get(item.id)!.realisasi)}
                            
                          </td>
                          <td className="px-2 py-3.5 text-right text-xs whitespace-nowrap">
                            {(() => {
                              const saldo = itemTotalsCache.get(item.id)!.saldo;
                              return (
                                <span className={`font-bold ${saldo > 0 ? 'text-amber-600' : saldo < 0 ? 'text-red-600' : 'text-slate-400'}`}>
                                  {formatCurrency(saldo)}
                                </span>
                              );
                            })()}
                          </td>
                          <td className="px-4 py-3.5 text-center">
                            <div className="flex items-center justify-center gap-1">
                              {canEdit && (
                                <>
                                  <button
                                    onClick={() => handleEdit(item)}
                                    className="text-blue-500 hover:text-blue-700 transition-all p-1.5 hover:bg-blue-50 rounded-lg active:scale-90"
                                    title="Edit"
                                  >
                                    <Edit2 size={14} />
                                  </button>
                                  <button
                                    onClick={() => handleDelete(item.id)}
                                    className="text-rose-500 hover:text-rose-700 transition-all p-1.5 hover:bg-rose-50 rounded-lg active:scale-90"
                                    title="Hapus"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                        
                        {/* Expanded Row - Periode Details */}
                        {isExpanded && visiblePeriodes.length > 0 && (
                          <tr className="bg-gray-50 animate-slide-down">
                            <td colSpan={canEdit ? 20 : 19} className="px-4 py-4 bg-gray-50">
                              <div className="ml-8">
                                <h4 className="text-sm font-semibold text-gray-700 mb-3">Detail Periode{filterPeriod ? ` — hingga akhir ${periodLabel} (realisasi berdasarkan tanggal transaksi)` : ''}</h4>
                                <div className="border border-gray-200 rounded-lg overflow-hidden">
                                <div className="overflow-y-auto max-h-[400px]">
                                <table className="w-full text-sm">
                                  <thead className="bg-white" style={{ position: 'sticky', top: 0, zIndex: 10, boxShadow: '0 1px 0 #e5e7eb' }}>
                                    <tr>
                                      <th className="px-4 py-3 text-left font-semibold text-gray-700 bg-white" style={{ width: '90px' }}>{renderColumnFilter(periodScope, 'Periode')}</th>
                                      <th className="px-4 py-3 text-left font-semibold text-gray-700 bg-white" style={{ width: '120px' }}>{renderColumnFilter(periodScope, 'Bulan')}</th>
                                      <th className="px-4 py-3 text-right font-semibold text-gray-700 bg-white" style={{ maxWidth: '150px' }}>{renderColumnFilter(periodScope, 'Accrual')}</th>
                                      <th className="px-4 py-3 text-right font-semibold text-blue-700 bg-white" style={{ maxWidth: '150px' }}>{renderColumnFilter(periodScope, 'Total Realisasi')}</th>
                                      <th className="px-4 py-3 text-right font-semibold text-gray-700 bg-white" style={{ maxWidth: '150px' }}>{renderColumnFilter(periodScope, 'Saldo')}</th>
                                      <th className="px-4 py-3 text-center font-semibold text-gray-700 bg-white" style={{ minWidth: '220px' }}>Action</th>
                                    </tr>
                                  </thead>
                                  <tbody className="bg-white divide-y divide-gray-200">
                                    {filteredPeriodes.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-gray-500">Tidak ada data yang sesuai filter</td></tr>}
                                    {filteredPeriodes.map((periode) => {
                                      const shownAccrual = cutoff === null || allocationMonthKey(periode) <= cutoff ? Math.abs(periode.amountAccrual) : 0;
                                      const shownRealisasi = cutoff === null ? (periode.totalRealisasi ?? 0) : actualRealisasiThrough(periode, cutoff);
                                      const shownSaldo = cutoff === null ? (periode.saldo ?? 0) : shownAccrual - shownRealisasi;
                                      return (
                                      <React.Fragment key={periode.id}>
                                      <tr className="hover:bg-gray-50">
                                        <td className="px-4 py-3 text-gray-700 bg-white">Periode {periode.periodeKe}</td>
                                        <td className="px-4 py-3 text-gray-700 bg-white">{periode.bulan}</td>
                                        <td className="px-4 py-3 text-right text-gray-800 font-medium bg-white">
                                          {formatCurrency(shownAccrual)}
                                        </td>
                                        <td className="px-4 py-3 text-right text-blue-700 bg-white">
                                          {formatCurrency(shownRealisasi)}
                                        </td>
                                        <td className={`px-4 py-3 text-right font-semibold bg-white ${shownSaldo < 0 ? 'text-red-600' : 'text-gray-800'}`}>
                                          {formatCurrency(shownSaldo)}
                                        </td>
                                        <td className="px-4 py-3 text-center bg-white">
                                          <div className="flex items-center justify-center gap-1 flex-wrap">
                                            <button
                                              onClick={() => handleOpenCostCenterModal(item, periode)}
                                              className="text-xs bg-amber-500 hover:bg-amber-600 text-white px-3 py-1 rounded transition-colors"
                                              title="Rincian accrual per cost center"
                                            >
                                              Rincian Accrual
                                            </button>
                                            {canEdit && (
                                            <button
                                              onClick={() => handleOpenQuickRincianModal(item, periode)}
                                              className="text-xs bg-teal-600 hover:bg-teal-700 text-white px-3 py-1 rounded transition-colors"
                                              title="Input rincian accrual langsung (kode akun & cost center dari data accrual)"
                                            >
                                              + Input Rincian
                                            </button>
                                            )}
                                            {canEdit && (
                                            <button
                                              onClick={() => handleOpenRealisasiModal(periode, false)}
                                              className="text-xs bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded transition-colors"
                                              title="Input realisasi baru"
                                            >
                                              Input Realisasi
                                            </button>
                                            )}
                                            <button
                                              onClick={(e) => {
                                                const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                                                if (periode.id == null) return;
                                                if (openPeriodeJurnalDropdown?.periodeId === periode.id) {
                                                  setOpenPeriodeJurnalDropdown(null);
                                                } else {
                                                  const dropdownH = 130;
                                                  const flipUp = rect.bottom + dropdownH > window.innerHeight;
                                                  setOpenPeriodeJurnalDropdown({ periodeId: periode.id, item, periode, rect: { top: rect.bottom, right: window.innerWidth - rect.right, flipUp, buttonTop: rect.top } });
                                                }
                                              }}
                                              className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1 rounded transition-colors flex items-center gap-1"
                                              title="Download jurnal periode ini"
                                            >
                                              ↓ Jurnal <ChevronDown size={11} />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                      </React.Fragment>
                                    ); })}
                                  </tbody>
                                </table>
                                </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                            </React.Fragment>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Empty State */}
            {accrualLoad.phase === 'ready' && Object.keys(groupedByKodeAkun).length === 0 && (
              <WorkspaceFeedback
                kind="empty"
                title={accrualData.length ? 'Tidak ada data yang sesuai filter' : 'Belum ada data accrual'}
                description={accrualData.length ? 'Sesuaikan pencarian atau filter untuk melihat data lainnya.' : 'Data accrual akan muncul setelah tersedia.'}
                className="m-4"
              />
            )}
          </div>
            </>
          )}
        </div>
      </div>

      {/* Modal Form Tambah Data Accrual */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div ref={modalPanelRef} className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-4xl w-full max-h-[95vh] sm:max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="sticky top-0 bg-gradient-to-r from-red-600 to-red-700 px-6 py-5 flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">{editingId ? 'Edit Data Accrual' : 'Tambah Data Accrual'}</h2>
              <button
                onClick={() => {
                  setShowModal(false);
                  setEditingId(null);
                  setFormData({
                    companyCode: '',
                    noPo: '',
                    assignment: '',
                    kdAkr: '',
                    kdAkunBiaya: '',
                    vendor: '',
                    deskripsi: '',
                    headerText: '',
                    klasifikasi: '',
                    totalAmount: '',
                    saldoAwal: '',
                    costCenter: '',
                    costCenterAllocations: [],
                    startDate: '',
                    jumlahPeriode: '12',
                    pembagianType: 'otomatis',
                    periodeAmounts: [],
                  });
                }}
                className="text-white hover:text-red-100 transition-colors rounded-full hover:bg-white/10 p-1"
              >
                <X size={24} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="overflow-y-auto" style={{ maxHeight: 'calc(95vh - 120px)' }}>
              <form onSubmit={handleSubmit} className="p-3 sm:p-6 bg-gray-50">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-6 mb-4 sm:mb-6">
                {/* Company Code */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Company Code</label>
                  <select
                    name="companyCode"
                    value={formData.companyCode}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                  >
                    <option value="">Pilih Company Code</option>
                    <option value="2000">2000</option>
                    <option value="7000">7000</option>
                  </select>
                </div>

                {/* No PO */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">No PO</label>
                  <input
                    type="text"
                    name="noPo"
                    value={formData.noPo}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Masukkan nomor PO"
                  />
                </div>

                {/* Assignment/Order */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Assignment/Order</label>
                  <input
                    type="text"
                    name="assignment"
                    value={formData.assignment}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Masukkan assignment/order"
                  />
                </div>

                {/* Kode Akun Accrual */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Kode Akun Accrual</label>
                  <select
                    name="kdAkr"
                    value={formData.kdAkr}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                  >
                    <option value="">Pilih Kode Akun</option>
                    {Object.keys(KODE_AKUN_KLASIFIKASI).map((kodeAkun) => (
                      <option key={kodeAkun} value={kodeAkun}>
                        {kodeAkun}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Kode Akun Biaya */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Kode Akun Biaya</label>
                  {isHandak(formData) ? <div className="border border-gray-300 rounded-lg px-4 py-2.5 text-sm text-gray-700"><HandakGLList /><p className="text-xs text-gray-600 mt-1">Nominal masing-masing GL diisi pada rincian periode.</p></div> : <input
                    type="text"
                    name="kdAkunBiaya"
                    value={formData.kdAkunBiaya}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Masukkan kode akun biaya"
                  />}
                </div>

                {/* Vendor */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Vendor</label>
                  <input
                    type="text"
                    name="vendor"
                    value={formData.vendor}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Masukkan nama vendor"
                  />
                </div>

                {/* Klasifikasi */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Klasifikasi</label>
                  <input
                    type="text"
                    name="klasifikasi"
                    value={formData.klasifikasi}
                    onChange={handleInputChange}
                    list="klasifikasi-list"
                    disabled={!formData.kdAkr}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all disabled:bg-gray-100 disabled:cursor-not-allowed"
                    placeholder={!formData.kdAkr ? 'Pilih Kode Akun terlebih dahulu' : 'Pilih atau ketik klasifikasi baru'}
                  />
                  <datalist id="klasifikasi-list">
                    {availableKlasifikasi.map((klasifikasi) => (
                      <option key={klasifikasi} value={klasifikasi} />
                    ))}
                  </datalist>
                  {formData.kdAkr && availableKlasifikasi.length > 0 && (
                    <p className="text-xs text-gray-500 mt-1">
                      Pilih dari daftar atau ketik klasifikasi baru
                    </p>
                  )}
                </div>

                {/* Amount */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Amount</label>
                  {formData.pembagianType === 'manual' && (
                    <p className="text-xs text-gray-500 mb-1">Total accrual bisa diisi per periode di bawah</p>
                  )}
                  <input
                    type="number"
                    name="totalAmount"
                    value={formData.totalAmount}
                    onChange={handleInputChange}
                    step="0.01"
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Contoh: 50000000"
                  />
                </div>

                {/* Saldo Awal - sesuai kolom tabel */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Saldo Awal</label>
                  <p className="text-xs text-gray-500 mb-1">Nilai tetap dari import (saldo akhir/outstanding)</p>
                  <input
                    type="number"
                    name="saldoAwal"
                    value={formData.saldoAwal}
                    onChange={handleInputChange}
                    step="0.01"
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Opsional"
                  />
                </div>

                {/* Jumlah Periode */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Jumlah Periode</label>
                  <input
                    type="number"
                    name="jumlahPeriode"
                    value={formData.jumlahPeriode}
                    onChange={handleInputChange}
                    min="1"
                    max="36"
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Contoh: 12 (bulan)"
                  />
                </div>

                {/* Master Cost Center */}
                <fieldset className={formData.costCenterAllocations.length && !isHandak(formData) ? 'md:col-span-2 rounded-lg border border-gray-200 bg-white p-3 sm:p-4' : ''}>
                  <legend className="text-sm font-semibold text-gray-700 mb-2">Cost Center</legend>
                  {formData.costCenterAllocations.length && !isHandak(formData) ? (
                    <div className="space-y-3">
                      <p className="text-xs text-gray-600">Persentase master digunakan pada jurnal accrual jika rincian periode belum diisi. Total wajib 100%.</p>
                      {formData.costCenterAllocations.map((row, index) => (
                        <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,100px)_44px] gap-2 items-end">
                          <div>
                            <label htmlFor={`master-cc-${index}`} className="block text-xs font-semibold text-gray-700 mb-1">Cost Center {index + 1} *</label>
                            <input id={`master-cc-${index}`} value={row.costCenter} maxLength={10} onChange={e => setFormData(prev => ({...prev, costCenterAllocations: prev.costCenterAllocations.map((entry,i) => i === index ? {...entry, costCenter:e.target.value} : entry)}))}
                              className="w-full min-h-11 px-3 text-sm border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500" autoComplete="off" />
                          </div>
                          <div>
                            <label htmlFor={`master-percent-${index}`} className="block text-xs font-semibold text-gray-700 mb-1">Alokasi (%) *</label>
                            <input id={`master-percent-${index}`} inputMode="decimal" value={row.percentage} onChange={e => setFormData(prev => ({...prev, costCenterAllocations: prev.costCenterAllocations.map((entry,i) => i === index ? {...entry, percentage:e.target.value} : entry)}))}
                              className="w-full min-h-11 px-3 text-sm tabular-nums border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500" placeholder="0" />
                          </div>
                          <button type="button" aria-label={`Hapus Cost Center ${index + 1}`} onClick={() => setFormData(prev => {
                            const remaining = prev.costCenterAllocations.filter((_,i) => i !== index);
                            return remaining.length === 1 ? {...prev, costCenter: remaining[0].costCenter, costCenterAllocations: []} : {...prev, costCenterAllocations: remaining};
                          })} className="min-h-11 flex items-center justify-center rounded-lg text-red-700 hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-red-500"><Trash2 size={17} /></button>
                        </div>
                      ))}
                      <div className="flex flex-wrap gap-2 items-center justify-between">
                        <button type="button" disabled={formData.costCenterAllocations.length >= MAX_COST_CENTERS} onClick={() => setFormData(prev => ({...prev, costCenterAllocations: [...prev.costCenterAllocations,{costCenter:'',percentage:''}]}))}
                          className="min-h-11 inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 px-2 rounded-lg hover:bg-red-50 focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50"><Plus size={16}/> Tambah Cost Center</button>
                        <span aria-live="polite" className={`text-sm font-semibold tabular-nums ${allocationTotal === 10000 ? 'text-emerald-700' : 'text-gray-700'}`}>Total: {(allocationTotal / 100).toLocaleString('id-ID')}% / 100%</span>
                      </div>
                      {allocationError && <p id="master-cc-error" tabIndex={-1} role="alert" className="text-sm font-medium text-red-700">{allocationError}</p>}
                    </div>
                  ) : (
                    <>
                      <label htmlFor="master-single-cc" className="sr-only">Cost Center</label>
                      <input id="master-single-cc" type="text" name="costCenter" value={formData.costCenter} onChange={handleInputChange}
                        className="w-full min-h-11 px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 text-sm" placeholder="Masukkan cost center" />
                      {!isHandak(formData) && <button type="button" onClick={() => setFormData(prev => ({...prev, costCenterAllocations: [{costCenter:prev.costCenter,percentage:'100'},{costCenter:'',percentage:''}]}))}
                        className="mt-1 min-h-11 inline-flex items-center gap-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 rounded-lg px-2 focus-visible:ring-2 focus-visible:ring-red-500"><Plus size={16}/> Tambah Cost Center</button>}
                      {isHandak(formData) && <p className="mt-1 text-xs text-gray-600">HANDAK: pembagian GL dan Cost Center diisi melalui rincian periode.</p>}
                    </>
                  )}
                </fieldset>

                {/* Start Date */}
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Start Date</label>
                  <input
                    type="date"
                    name="startDate"
                    value={formData.startDate}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                  />
                </div>

                {/* Pembagian Type - Full Width */}
                <div className="md:col-span-2">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Tipe Pembagian Periode</label>
                  <div className="flex gap-6">
                    <label className="flex items-center cursor-pointer">
                      <input
                        type="radio"
                        name="pembagianType"
                        value="otomatis"
                        checked={formData.pembagianType === 'otomatis'}
                        onChange={handleInputChange}
                        className="w-4 h-4 text-red-600 focus:ring-red-500"
                      />
                      <span className="ml-2 text-sm text-gray-700">
                        <strong>Otomatis</strong> - Dibagi rata per periode
                      </span>
                    </label>
                    <label className="flex items-center cursor-pointer">
                      <input
                        type="radio"
                        name="pembagianType"
                        value="manual"
                        checked={formData.pembagianType === 'manual'}
                        onChange={handleInputChange}
                        className="w-4 h-4 text-red-600 focus:ring-red-500"
                      />
                      <span className="ml-2 text-sm text-gray-700">
                        <strong>Manual</strong> - Isi amount per periode di bawah
                      </span>
                    </label>
                  </div>
                </div>

                {/* Deskripsi - Full Width */}
                <div className="md:col-span-2">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Deskripsi</label>
                  <textarea
                    name="deskripsi"
                    value={formData.deskripsi}
                    onChange={handleInputChange}
                    rows={3}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all resize-none"
                    placeholder="Masukkan deskripsi accrual"
                  />
                </div>

                {/* Header Text - Full Width */}
                <div className="md:col-span-2">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Header Text
                  </label>
                  <input
                    type="text"
                    name="headerText"
                    value={formData.headerText}
                    onChange={handleInputChange}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    placeholder="Masukkan header text untuk jurnal SAP (opsional)"
                  />
                </div>
              </div>

              {/* Form Actions */}
              <div className="flex items-center justify-end gap-3 pt-6 border-t border-gray-200 bg-white px-6 py-4 -mx-6 -mb-6 rounded-b-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setShowModal(false);
                    setEditingId(null);
                    setFormData({
                      companyCode: '',
                      noPo: '',
                      assignment: '',
                      kdAkr: '',
                      kdAkunBiaya: '',
                      vendor: '',
                      deskripsi: '',
                      headerText: '',
                      klasifikasi: '',
                      totalAmount: '',
                      saldoAwal: '',
                      costCenter: '',
                      costCenterAllocations: [],
                      startDate: '',
                      jumlahPeriode: '12',
                      pembagianType: 'otomatis',
                      periodeAmounts: [],
                    });
                  }}
                  className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors"
                  disabled={submitting}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-red-500/30"
                >
                  {submitting ? 'Menyimpan...' : editingId ? 'Update Data' : 'Simpan Data'}
                </button>
              </div>
            </form>
            </div>
          </div>
        </div>
      )}

      {/* Modal Input Realisasi */}
      {showRealisasiModal && selectedPeriode && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div ref={realisasiModalPanelRef} className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-3xl w-full max-h-[95vh] sm:max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="sticky top-0 bg-gradient-to-r from-red-600 to-red-700 px-6 py-5 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-white">
                  {realisasiViewOnly ? 'History Realisasi' : 'Input Realisasi'}
                </h2>
                <p className="text-sm text-red-100 mt-1">
                  {selectedPeriode.bulan} - Periode {selectedPeriode.periodeKe}
                  {realisasiViewOnly && ' (Sudah Terpenuhi)'}
                </p>
              </div>
              <button aria-label="Tutup riwayat realisasi"
                onClick={() => {
                  realisasiRead.current?.abort();
                  setShowRealisasiModal(false);
                  setSelectedPeriode(null);
                  setRealisasiViewOnly(false);
                  setRealisasiData([]);
                  setLoadingRealisasiData(false);
                  setSelectedRealisasiIds(new Set());
                  setRealisasiForm({
                    tanggalRealisasi: new Date().toISOString().split('T')[0],
                    amount: '',
                    headerText: '',
                    lineText: '',
                    keterangan: '',
                    kdAkunBiaya: '',
                    costCenter: '',
                  });
                }}
                className="text-white hover:text-red-100 transition-colors rounded-full hover:bg-white/10 min-h-11 min-w-11 grid place-items-center focus-visible:ring-2 focus-visible:ring-white"
              >
                <X size={24} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="overflow-y-auto p-6 bg-gray-50" style={{ maxHeight: 'calc(90vh - 180px)' }}>
              {isHandak(currentAccrualItem) && <p className="mb-3 text-sm text-slate-700">HANDAK: simpan nilai tiap GL secara terpisah, lalu download jurnal gabungan dari menu jurnal pada baris periode.</p>}
              {/* Info Periode */}
              <div className="bg-white rounded-lg border border-gray-200 p-4 mb-6">
                <div className="grid grid-cols-3 gap-4 text-center">
                  <div>
                    <p className="text-xs text-gray-600 mb-1">Accrual</p>
                    <p className="text-lg font-bold text-gray-800">{formatCurrency(Math.abs(selectedPeriode.amountAccrual))}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-600 mb-1">Total Realisasi</p>
                    <p className="text-lg font-bold text-blue-700">{formatCurrency(selectedPeriode.totalRealisasi || 0)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-600 mb-1">Saldo</p>
                    <p className="text-lg font-bold text-red-700">{formatCurrency(Math.abs((selectedPeriode as any).saldo || selectedPeriode.saldo || 0))}</p>
                  </div>
                </div>
              </div>

              {/* Notif jika view only */}
              {realisasiViewOnly && (
                <div className="bg-green-50 border border-green-200 rounded-lg p-4 mb-4">
                  <div className="flex items-center gap-2 text-green-800">
                    <div>
                      <p className="font-semibold">Accrual Sudah Terpenuhi</p>
                      <p className="text-sm">Periode ini sudah direalisasi sepenuhnya. Anda hanya dapat melihat history realisasi.</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Upload Excel/XML */}
              {!realisasiViewOnly && canEdit && (
              <div className="bg-white rounded-lg border border-gray-200 p-5 mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Import dari File</h3>
                <div className="flex items-center gap-3">
                  <label className="flex-1 cursor-pointer">
                    <div className="flex items-center justify-center gap-2 px-4 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all">
                      <Upload size={18} />
                      <span className="text-sm font-medium">
                        {uploadingExcel ? 'Mengupload...' : 'Upload File (Excel/XML)'}
                      </span>
                    </div>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.xml"
                      onChange={handleExcelUpload}
                      disabled={uploadingExcel}
                      className="hidden"
                    />
                  </label>
                </div>
                <p className="text-xs text-gray-500 mt-2">
                  * Excel (.xlsx, .xls) dan XML SAP: header Value in Obj. Crcy serta Posting Date wajib; urutan kolom bebas. {isHandak(currentAccrualItem) && 'Jika Posting Date tidak tersedia, jurnal HANDAK menggunakan tanggal akhir periode yang dipilih.'}
                </p>
              </div>
              )}

              {/* Form Input Realisasi */}
              {!realisasiViewOnly && canEdit && (
              <form onSubmit={handleRealisasiSubmit} className="bg-white rounded-lg border border-gray-200 p-5 mb-6">
                <h3 className="text-sm font-semibold text-gray-700 mb-4">Tambah Realisasi Manual</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Tanggal Realisasi <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="date"
                      name="tanggalRealisasi"
                      value={realisasiForm.tanggalRealisasi}
                      onChange={handleRealisasiInputChange}
                      required
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Amount <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="number"
                      name="amount"
                      value={realisasiForm.amount}
                      onChange={handleRealisasiInputChange}
                      required
                      min="0"
                      step="0.01"
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                      placeholder="Masukkan amount realisasi"
                    />
                  </div>
                  <div>
                    <label htmlFor={isHandak(currentAccrualItem) ? "handak-realisasi-gl" : undefined} className="block text-sm font-semibold text-gray-700 mb-2">
                      Kode Akun Biaya
                    </label>
                    {isHandak(currentAccrualItem) ? <HandakGLSelect id="handak-realisasi-gl" value={realisasiForm.kdAkunBiaya} onChange={value => setRealisasiForm(prev => ({ ...prev, kdAkunBiaya: value }))} /> : <input
                      type="text"
                      name="kdAkunBiaya"
                      value={realisasiForm.kdAkunBiaya}
                      onChange={handleRealisasiInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                      placeholder="Masukkan kode akun biaya"
                    />}
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Cost Center
                    </label>
                    <input
                      type="text"
                      name="costCenter"
                      value={realisasiForm.costCenter}
                      onChange={handleRealisasiInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                      placeholder="Masukkan cost center"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Header Text (bktxt)
                    </label>
                    <input
                      type="text"
                      name="headerText"
                      value={realisasiForm.headerText}
                      onChange={handleRealisasiInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                      placeholder="Document header text"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Line Text (sgtxt)
                    </label>
                    <input
                      type="text"
                      name="lineText"
                      value={realisasiForm.lineText}
                      onChange={handleRealisasiInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent text-sm transition-all"
                      placeholder="Line text"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 mt-4">
                  {editingRealisasiId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRealisasiId(null);
                        setRealisasiForm({
                          tanggalRealisasi: new Date().toISOString().split('T')[0],
                          amount: '',
                          headerText: '',
                          lineText: '',
                          keterangan: '',
                          kdAkunBiaya: '',
                          costCenter: '',
                        });
                      }}
                      className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={submittingRealisasi}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-red-500/30"
                  >
                    {submittingRealisasi ? 'Menyimpan...' : editingRealisasiId ? 'Update Realisasi' : 'Simpan Realisasi'}
                  </button>
                </div>
              </form>
              )}

              {/* List Realisasi */}
              <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                <div className="px-5 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-gray-700">History Realisasi</h3>
                    {Object.keys(columnFilters).some(key => key.startsWith('real:')) && <button type="button" className="text-xs text-blue-700 hover:underline" onClick={() => clearColumnFilterScope('real:')}>Reset filter</button>}
                    {realisasiData.length > 0 && (
                      <span className="text-xs text-gray-500">({visibleRealisasi.length}{visibleRealisasi.length !== realisasiData.length ? `/${realisasiData.length}` : ''} data)</span>
                    )}
                  </div>
                  {!realisasiViewOnly && canEdit && visibleRealisasi.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleToggleSelectAllRealisasi}
                        className="text-xs px-3 py-1.5 bg-blue-100 hover:bg-blue-200 text-blue-700 rounded transition-colors"
                        title={visibleRealisasi.length > 0 && visibleRealisasi.every(row => selectedRealisasiIds.has(row.id)) ? 'Batal Pilih Semua' : 'Pilih Semua'}
                      >
                        {visibleRealisasi.length > 0 && visibleRealisasi.every(row => selectedRealisasiIds.has(row.id)) ? '? Semua' : 'Pilih Semua'}
                      </button>
                      {selectedRealisasiIds.size > 0 && (
                        <>
                          <span className="text-xs text-gray-600">
                            {selectedRealisasiIds.size} terpilih
                          </span>
                          <button
                            onClick={handleBulkDeleteRealisasi}
                            disabled={deletingBulkRealisasi}
                            className="text-xs px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                          >
                            <Trash2 size={12} />
                            {deletingBulkRealisasi ? 'Menghapus...' : 'Hapus Terpilih'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                {loadingRealisasiData ? (
                  <WorkspaceFeedback kind="loading" title="Memuat riwayat realisasi" className="m-3" />
                ) : realisasiReadFailed ? (
                  <WorkspaceFeedback kind="error" title="Riwayat realisasi gagal dimuat"
                    description={selectedPeriode.id == null ? "Periode ini belum tersimpan." : "Coba lagi untuk melihat realisasi periode ini. Isian Anda tetap ada di form."}
                    action={selectedPeriode.id == null ? undefined : { label: 'Coba lagi', onClick: () => void loadRealisasi(selectedPeriode.id) }} className="m-3" />
                ) : realisasiData.length === 0 ? (
                  <div className="p-8 text-center text-gray-500 text-sm">
                    Belum ada realisasi untuk periode ini
                  </div>
                ) : (
                  <div role="region" aria-label="Tabel riwayat realisasi" tabIndex={0} className="overflow-x-auto focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    {/* Group realisasi by Cost Element */}
                    {(() => {
                      // Group by kdAkunBiaya
                      const grouped = realisasiData.reduce((acc, realisasi) => {
                        const key = realisasi.kdAkunBiaya || 'N/A';
                        if (!acc[key]) acc[key] = [];
                        acc[key].push(realisasi);
                        return acc;
                      }, {} as Record<string, RealisasiData[]>);

                      return Object.entries(grouped).map(([costElement, groupItems]) => {
                        const items = groupItems.filter(matchesRealisasi);
                        const scope = `real:${costElement}`;
                        const hasMultiple = groupItems.length > 1;
                        const isExpanded = expandedCostElements.has(costElement);
                        const totalAmount = items.reduce((sum, item) => sum + Math.abs(item.amount), 0);

                        return (
                          <div key={costElement} className="mb-4 border border-gray-200 rounded-lg overflow-hidden">
                            {/* Header Row - Cost Element Summary */}
                            <div className="bg-gradient-to-r from-blue-50 to-blue-100 px-4 py-3 flex items-center justify-between">
                              <div 
                                className={`flex items-center gap-3 flex-1 ${hasMultiple ? 'cursor-pointer' : ''}`}
                                onClick={() => {
                                  if (hasMultiple) {
                                    const newExpanded = new Set(expandedCostElements);
                                    if (newExpanded.has(costElement)) {
                                      newExpanded.delete(costElement);
                                    } else {
                                      newExpanded.add(costElement);
                                    }
                                    setExpandedCostElements(newExpanded);
                                  }
                                }}
                              >
                                {hasMultiple && (
                                  <div className="text-blue-600">
                                    {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                                  </div>
                                )}
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-blue-700">Cost Element:</span>
                                    <span className="font-mono font-bold text-sm text-blue-900">{costElement}</span>
                                    <span className="text-xs text-blue-600">({items.length} transaksi)</span>
                                  </div>
                                  {hasMultiple && (
                                    <div className="text-xs text-blue-600 mt-1">
                                      {items.length} Cost Center berbeda – Total: {formatCurrency(totalAmount)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                {/* Download Button untuk semua transaksi dalam group */}
                                {!realisasiViewOnly && canEdit && items.length > 0 && !isHandak(currentAccrualItem) && (
                                  <div className="relative">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (openGroupDropdown?.key === costElement) {
                                          setOpenGroupDropdown(null);
                                        } else {
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setOpenGroupDropdown({ key: costElement, items, accrualItem: currentAccrualItem!, rect: { top: rect.bottom, right: window.innerWidth - rect.right } });
                                        }
                                      }}
                                      className="text-xs bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded transition-colors flex items-center gap-1 shadow-sm"
                                      title="Download Jurnal SAP untuk semua transaksi dalam Cost Element ini"
                                    >
                                      <Download size={14} />
                                      <span className="font-medium">Download Jurnal</span>
                                      <ChevronDown size={12} />
                                    </button>
                                  </div>
                                )}
                                <div className="text-right">
                                  <div className="text-lg font-bold text-blue-900">{formatCurrency(totalAmount)}</div>
                                </div>
                              </div>
                            </div>

                            {/* Detail Table - Show if single item OR expanded */}
                            {(!hasMultiple || isExpanded) && (
                              <table className="w-full text-sm">
                                <thead className="bg-gray-50 border-b border-gray-200">
                                  <tr>
                                    {!realisasiViewOnly && canEdit && (
                                      <th className="px-3 py-2 text-center text-xs font-semibold text-gray-700 w-10">
                                        <input
                                          type="checkbox"
                                          checked={items.length > 0 && items.every(item => selectedRealisasiIds.has(item.id))}
                                          disabled={items.length === 0}
                                          onChange={() => {
                                            const allSelected = items.every(item => selectedRealisasiIds.has(item.id));
                                            const newSet = new Set(selectedRealisasiIds);
                                            items.forEach(item => {
                                              if (allSelected) {
                                                newSet.delete(item.id);
                                              } else {
                                                newSet.add(item.id);
                                              }
                                            });
                                            setSelectedRealisasiIds(newSet);
                                          }}
                                          className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                          title="Pilih semua dalam group ini"
                                        />
                                      </th>
                                    )}
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Tanggal')}</th>
                                    <th className="px-4 py-2 text-right text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Amount')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700 bg-yellow-50">{renderColumnFilter(scope, 'Cost Center')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Header Text')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Line Text')}</th>
                                    {!realisasiViewOnly && canEdit && (
                                      <th className="px-4 py-2 text-center text-xs font-semibold text-gray-700">Action</th>
                                    )}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {items.length === 0 && <tr><td colSpan={!realisasiViewOnly && canEdit ? 7 : 5} className="p-4 text-center text-gray-500">Tidak ada data yang sesuai filter</td></tr>}
                                  {items.map((realisasi) => (
                                    <tr key={realisasi.id} className={`hover:bg-blue-50 transition-colors ${selectedRealisasiIds.has(realisasi.id) ? 'bg-blue-50' : ''}`}>
                                      {!realisasiViewOnly && canEdit && (
                                        <td className="px-3 py-2 text-center">
                                          <input
                                            type="checkbox"
                                            checked={selectedRealisasiIds.has(realisasi.id)}
                                            onChange={() => handleToggleRealisasiSelection(realisasi.id)}
                                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                                          />
                                        </td>
                                      )}
                                      <td className="px-4 py-2 text-gray-700">{formatDate(realisasi.tanggalRealisasi)}</td>
                                      <td className="px-4 py-2 text-right text-blue-700 font-semibold">{formatCurrency(Math.abs(realisasi.amount))}</td>
                                      <td className="px-4 py-2 text-gray-800 font-mono text-xs bg-yellow-50">
                                        <span className="font-semibold">{realisasi.costCenter || '-'}</span>
                                      </td>
                                      <td className="px-4 py-2 text-gray-600 text-xs">
                                        <div className="max-w-[130px] truncate" title={realisasi.headerText || ''}>
                                          {realisasi.headerText || '-'}
                                        </div>
                                      </td>
                                      <td className="px-4 py-2 text-gray-600 text-xs">
                                        <div className="max-w-[130px] truncate" title={realisasi.lineText || ''}>
                                          {realisasi.lineText || '-'}
                                        </div>
                                      </td>
                                      {!realisasiViewOnly && canEdit && (
                                        <td className="px-4 py-2 text-center">
                                          <div className="flex items-center justify-center gap-2">
                                            <button
                                              onClick={() => {
                                                setEditingRealisasiId(realisasi.id);
                                                setRealisasiForm({
                                                  tanggalRealisasi: realisasi.tanggalRealisasi.split('T')[0],
                                                  amount: Math.abs(realisasi.amount).toString(),
                                                  headerText: realisasi.headerText || '',
                                                  lineText: realisasi.lineText || '',
                                                  keterangan: realisasi.keterangan || '',
                                                  kdAkunBiaya: realisasi.kdAkunBiaya || '',
                                                  costCenter: realisasi.costCenter || '',
                                                });
                                              }}
                                              className="text-blue-600 hover:text-blue-800 transition-colors p-1 hover:bg-blue-50 rounded"
                                              title="Edit"
                                            >
                                              <Edit2 size={16} />
                                            </button>
                                            <button
                                              onClick={() => handleDeleteRealisasi(realisasi.id)}
                                              className="text-red-600 hover:text-red-800 transition-colors p-1 hover:bg-red-50 rounded"
                                              title="Hapus"
                                            >
                                              <Trash2 size={16} />
                                            </button>
                                          </div>
                                        </td>
                                      )}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-white px-6 py-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => {
                  realisasiRead.current?.abort();
                  setShowRealisasiModal(false);
                  setSelectedPeriode(null);
                  setRealisasiViewOnly(false);
                  setRealisasiData([]);
                  setLoadingRealisasiData(false);
                  setEditingRealisasiId(null);
                  setSelectedRealisasiIds(new Set());
                  setRealisasiForm({
                    tanggalRealisasi: new Date().toISOString().split('T')[0],
                    amount: '',
                    headerText: '',
                    lineText: '',
                    keterangan: '',
                    kdAkunBiaya: '',
                    costCenter: '',
                  });
                }}
                className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Rincian Accrual per Cost Center */}
      {showCostCenterModal && costCenterModalPeriode && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div ref={costCenterModalPanelRef} className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-3xl w-full max-h-[95vh] sm:max-h-[90vh] overflow-hidden flex flex-col">
            {/* Header */}
            <div className="sticky top-0 bg-gradient-to-r from-amber-500 to-amber-600 px-6 py-5 flex items-center justify-between flex-shrink-0">
              <div>
                <h2 className="text-xl font-bold text-white">Rincian Accrual per Cost Center</h2>
                <p className="text-sm text-amber-100 mt-1">
                  {costCenterModalPeriode.bulan} - Periode {costCenterModalPeriode.periodeKe}
                  {costCenterModalAccrual && (
                    <span className="ml-2">· {costCenterModalAccrual.vendor}</span>
                  )}
                </p>
              </div>
              <button aria-label="Tutup rincian cost center"
                onClick={() => {
                  costCenterRead.current?.abort();
                  setShowCostCenterModal(false);
                  setCostCenterModalPeriode(null);
                  setCostCenterModalAccrual(null);
                  setCostCenterData([]);
                  setEditingCostCenterId(null);
                  setSelectedCostCenterIds(new Set());
                  setCostCenterForm({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
                }}
                className="text-white hover:text-amber-100 transition-colors rounded-full hover:bg-white/10 min-h-11 min-w-11 grid place-items-center focus-visible:ring-2 focus-visible:ring-white"
              >
                <X size={24} />
              </button>
            </div>

            {/* Body */}
            <div className="overflow-y-auto p-6 bg-gray-50 flex-1">
              {/* Info Accrual Induk */}
              {isHandak(costCenterModalAccrual) && <p className="mb-3 text-sm text-slate-700">HANDAK: simpan nilai tiap GL secara terpisah, lalu download jurnal gabungan dari menu jurnal pada baris periode.</p>}
              {costCenterModalAccrual && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4">
                  <p className="text-xs font-semibold text-amber-700 mb-2 uppercase tracking-wide">Data Accrual</p>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs mb-3">
                    <div>
                      <span className="text-gray-500">Vendor</span>
                      <p className="font-semibold text-gray-800 truncate" title={costCenterModalAccrual.vendor}>{costCenterModalAccrual.vendor}</p>
                    </div>
                    <div>
                      <span className="text-gray-500">Kode Akun Biaya</span>
                      <p className="font-semibold text-gray-800">{expenseAccountLabel(costCenterModalAccrual)}</p>
                    </div>
                    <div>
                      <span className="text-gray-500">Cost Center</span>
                      <p className="font-semibold text-gray-800">{costCenterAllocationLabel(costCenterModalAccrual)}</p>
                    </div>
                    <div>
                      <span className="text-gray-500">Amount Periode Ini</span>
                      <p className="font-semibold text-amber-700">{formatCurrency(Math.abs(costCenterModalPeriode.amountAccrual))}</p>
                    </div>
                  </div>
                  {costCenterData.length === 0 && canEdit && (
                    <button
                      type="button"
                      onClick={() => setCostCenterForm({
                        costCenter: costCenterModalAccrual.costCenter || '',
                        kdAkunBiaya: isHandak(costCenterModalAccrual) ? '' : costCenterModalAccrual.kdAkunBiaya || '',
                        amount: isHandak(costCenterModalAccrual) ? '' : Math.abs(costCenterModalPeriode.amountAccrual).toString(),
                        headerText: costCenterModalAccrual.headerText || '',
                        lineText: '',
                        keterangan: '',
                      })}
                      className="text-xs px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors font-medium"
                    >
                      ? Isi form dari data accrual ini
                    </button>
                  )}
                </div>
              )}

              {/* Summary */}
              <div className="bg-white rounded-lg border border-gray-200 p-4 mb-6">
                <div className="grid grid-cols-2 gap-4 text-center">
                  <div>
                    <p className="text-xs text-gray-600 mb-1">Total Amount Accrual</p>
                    <p className="text-lg font-bold text-amber-700">{formatCurrency(Math.abs(costCenterModalPeriode.amountAccrual))}</p>
                    <p className="text-xs text-gray-400 mt-0.5">otomatis dari sum rincian</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-600 mb-1">Jumlah Rincian</p>
                    <p className="text-lg font-bold text-gray-800">{costCenterData.length} entri</p>
                  </div>
                </div>
              </div>

              {/* Import dari File */}
              {canEdit && (
              <div className="bg-white rounded-lg border border-gray-200 p-5 mb-4">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Import dari File</h3>
                <div className="flex items-center gap-3">
                  <label className={`flex-1 cursor-pointer ${uploadingCostCenterFile ? 'opacity-60 pointer-events-none' : ''}`}>
                    <div className="flex items-center justify-center gap-2 px-4 py-2.5 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all">
                      <Upload size={18} />
                      <span className="text-sm font-medium">
                        {uploadingCostCenterFile ? 'Mengupload...' : 'Upload File (Excel / XML SAP)'}
                      </span>
                    </div>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.xml"
                      onChange={handleCostCenterFileUpload}
                      disabled={uploadingCostCenterFile}
                      className="hidden"
                    />
                  </label>
                </div>
                <p className="text-xs text-gray-400 mt-2">
                  Excel: Kolom A = Amount · B = Cost Center · C = Kode Akun Biaya · D = Keterangan
                </p>
                <p className="text-xs text-gray-400 mt-0.5">
                  XML SAP: kolom J (Amount) · K (Cost Center) · I (Kode Akun Biaya)
                </p>
              </div>
              )}

              {/* Form tambah/edit */}
              {canEdit && (
              <form onSubmit={handleCostCenterSubmit} className="bg-white rounded-lg border border-gray-200 p-5 mb-6">
                <h3 className="text-sm font-semibold text-gray-700 mb-4">
                  {editingCostCenterId ? 'Edit Rincian' : 'Tambah Rincian'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">
                      Amount <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="number"
                      name="amount"
                      value={costCenterForm.amount}
                      onChange={handleCostCenterInputChange}
                      required
                      min="0"
                      step="0.01"
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent text-sm"
                      placeholder="Masukkan amount"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Cost Center</label>
                    <input
                      type="text"
                      name="costCenter"
                      value={costCenterForm.costCenter}
                      onChange={handleCostCenterInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent text-sm"
                      placeholder="Masukkan cost center"
                    />
                  </div>
                  <div>
                    <label htmlFor={isHandak(costCenterModalAccrual) ? "handak-accrual-gl" : undefined} className="block text-sm font-semibold text-gray-700 mb-2">Kode Akun Biaya</label>
                    {isHandak(costCenterModalAccrual) ? <HandakGLSelect id="handak-accrual-gl" value={costCenterForm.kdAkunBiaya} onChange={value => setCostCenterForm(prev => ({ ...prev, kdAkunBiaya: value }))} /> : <input
                      type="text"
                      name="kdAkunBiaya"
                      value={costCenterForm.kdAkunBiaya}
                      onChange={handleCostCenterInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent text-sm"
                      placeholder="Masukkan kode akun biaya"
                    />}
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Header Text (bktxt)</label>
                    <input
                      type="text"
                      name="headerText"
                      value={costCenterForm.headerText}
                      onChange={handleCostCenterInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent text-sm"
                      placeholder="Document header text"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-2">Line Text (sgtxt)</label>
                    <input
                      type="text"
                      name="lineText"
                      value={costCenterForm.lineText}
                      onChange={handleCostCenterInputChange}
                      className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent text-sm"
                      placeholder="Line text"
                    />
                  </div>
                </div>
                <div className="flex gap-2 mt-4">
                  <button
                    type="submit"
                    disabled={submittingCostCenter}
                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {submittingCostCenter ? 'Menyimpan...' : editingCostCenterId ? 'Update Rincian' : 'Simpan Rincian'}
                  </button>
                  {editingCostCenterId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCostCenterId(null);
                        setCostCenterForm({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
                      }}
                      className="px-5 py-2.5 border border-gray-300 text-gray-700 text-sm font-semibold rounded-lg hover:bg-gray-50 transition-colors"
                    >
                      Batal
                    </button>
                  )}
                </div>
              </form>
              )}

              {/* Daftar rincian */}
              <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                <div className="px-5 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-gray-700">Daftar Rincian</h3>
                    {Object.keys(columnFilters).some(key => key.startsWith('cc:')) && <button type="button" className="text-xs text-amber-700 hover:underline" onClick={() => clearColumnFilterScope('cc:')}>Reset filter</button>}
                    {costCenterData.length > 0 && (
                      <span className="text-xs text-gray-500">({visibleCostCenters.length}{visibleCostCenters.length !== costCenterData.length ? `/${costCenterData.length}` : ''} data)</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {canEdit && visibleCostCenters.length > 0 && (
                      <button
                        onClick={handleToggleSelectAllCostCenter}
                        className="text-xs px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-700 rounded transition-colors"
                        title={visibleCostCenters.length > 0 && visibleCostCenters.every(row => selectedCostCenterIds.has(row.id)) ? 'Batal Pilih Semua' : 'Pilih Semua'}
                      >
                        {visibleCostCenters.length > 0 && visibleCostCenters.every(row => selectedCostCenterIds.has(row.id)) ? '? Semua' : 'Pilih Semua'}
                      </button>
                    )}
                    {canEdit && selectedCostCenterIds.size > 0 && (
                      <>
                        <span className="text-xs text-gray-600">{selectedCostCenterIds.size} terpilih</span>
                        <button
                          onClick={handleBulkDeleteCostCenter}
                          disabled={deletingBulkCostCenter}
                          className="text-xs px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                        >
                          <Trash2 size={12} />
                          {deletingBulkCostCenter ? 'Menghapus...' : 'Hapus Terpilih'}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {loadingCostCenterData ? (
                  <WorkspaceFeedback kind="loading" title="Memuat rincian cost center" className="m-3" />
                ) : costCenterReadFailed ? (
                  <WorkspaceFeedback kind="error" title="Rincian cost center gagal dimuat"
                    description={costCenterModalPeriode.id == null ? "Periode ini belum tersimpan." : "Coba lagi untuk melihat rincian periode ini. Isian Anda tetap ada di form."}
                    action={costCenterModalPeriode.id == null ? undefined : { label: 'Coba lagi', onClick: () => void loadAccrualCostCenter(costCenterModalPeriode.id) }} className="m-3" />
                ) : costCenterData.length === 0 ? (
                  <div className="p-6 text-center">
                    <p className="text-sm text-gray-500 mb-3">Belum ada rincian untuk periode ini</p>
                    {costCenterModalPeriode && Math.abs(costCenterModalPeriode.amountAccrual) > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-700 text-left">
                        <p className="font-semibold mb-1">Belum ada rincian tersimpan untuk periode ini ({formatCurrency(Math.abs(costCenterModalPeriode.amountAccrual))}).</p>
                        <p>Klik <strong>Isi form dari data accrual ini</strong> kalau mau pakai nilai default periode, atau pakai tombol <strong>+ Input Rincian</strong> di tabel untuk input cepat amount saja.</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div role="region" aria-label="Tabel rincian cost center" tabIndex={0} className="overflow-x-auto p-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    {(() => {
                      // Group by kdAkunBiaya
                      const grouped = costCenterData.reduce((acc, entry) => {
                        const key = entry.kdAkunBiaya || '-';
                        if (!acc[key]) acc[key] = [];
                        acc[key].push(entry);
                        return acc;
                      }, {} as Record<string, CostCenterEntry[]>);

                      return Object.entries(grouped).map(([kdAkunBiaya, groupItems]) => {
                        const items = groupItems.filter(matchesCostCenter);
                        const scope = `cc:${kdAkunBiaya}`;
                        const hasMultiple = groupItems.length > 1;
                        const isExpanded = expandedCostCenterGroups.has(kdAkunBiaya);
                        const totalGroupAmount = items.reduce((sum, item) => sum + item.amount, 0);

                        return (
                          <div key={kdAkunBiaya} className="mb-4 border border-gray-200 rounded-lg overflow-hidden">
                            {/* Group Header */}
                            <div className="bg-gradient-to-r from-amber-50 to-amber-100 px-4 py-3 flex items-center justify-between">
                              <div
                                className={`flex items-center gap-3 flex-1 ${hasMultiple ? 'cursor-pointer' : ''}`}
                                onClick={() => {
                                  if (hasMultiple) {
                                    const newExpanded = new Set(expandedCostCenterGroups);
                                    if (newExpanded.has(kdAkunBiaya)) {
                                      newExpanded.delete(kdAkunBiaya);
                                    } else {
                                      newExpanded.add(kdAkunBiaya);
                                    }
                                    setExpandedCostCenterGroups(newExpanded);
                                  }
                                }}
                              >
                                {hasMultiple && (
                                  <div className="text-amber-600">
                                    {isExpanded ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                                  </div>
                                )}
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-amber-700">Kode Akun Biaya:</span>
                                    <span className="font-mono font-bold text-sm text-amber-900">{kdAkunBiaya}</span>
                                    <span className="text-xs text-amber-600">({items.length} entri)</span>
                                  </div>
                                  {hasMultiple && (
                                    <div className="text-xs text-amber-600 mt-1">
                                      {items.length} Cost Center berbeda – Total: {formatCurrency(totalGroupAmount)}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                {/* Download Jurnal Button */}
                                {costCenterModalAccrual && !isHandak(costCenterModalAccrual) && (
                                  <div className="relative">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (openCostCenterGroupDropdown?.key === kdAkunBiaya) {
                                          setOpenCostCenterGroupDropdown(null);
                                        } else {
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setOpenCostCenterGroupDropdown({ key: kdAkunBiaya, items, accrualItem: costCenterModalAccrual!, rect: { top: rect.bottom, right: window.innerWidth - rect.right } });
                                        }
                                      }}
                                      className="text-xs bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded transition-colors flex items-center gap-1 shadow-sm"
                                      title="Download Jurnal SAP untuk semua rincian dalam grup ini"
                                    >
                                      <Download size={14} />
                                      <span className="font-medium">Download Jurnal</span>
                                      <ChevronDown size={12} />
                                    </button>
                                  </div>
                                )}
                                <div className="text-right">
                                  <div className="text-lg font-bold text-amber-900">{formatCurrency(totalGroupAmount)}</div>
                                </div>
                              </div>
                            </div>

                            {/* Detail Table - show if single item OR expanded */}
                            {(!hasMultiple || isExpanded) && (
                              <table className="w-full text-sm">
                                <thead className="bg-gray-50 border-b border-gray-200">
                                  <tr>
                                    <th className="px-3 py-2 text-center text-xs font-semibold text-gray-700 w-10">
                                      <input
                                        type="checkbox"
                                        checked={items.length > 0 && items.every(item => selectedCostCenterIds.has(item.id))}
                                        disabled={items.length === 0}
                                        onChange={() => {
                                          const allSelected = items.every(item => selectedCostCenterIds.has(item.id));
                                          const newSet = new Set(selectedCostCenterIds);
                                          items.forEach(item => {
                                            if (allSelected) newSet.delete(item.id);
                                            else newSet.add(item.id);
                                          });
                                          setSelectedCostCenterIds(newSet);
                                        }}
                                        className="w-4 h-4 rounded border-gray-300 text-amber-600 focus:ring-amber-500"
                                        title="Pilih semua dalam grup ini"
                                      />
                                    </th>
                                    <th className="px-4 py-2 text-right text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Amount')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700 bg-yellow-50">{renderColumnFilter(scope, 'Cost Center')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Header Text')}</th>
                                    <th className="px-4 py-2 text-left text-xs font-semibold text-gray-700">{renderColumnFilter(scope, 'Line Text')}</th>
                                    <th className="px-4 py-2 text-center text-xs font-semibold text-gray-700">Action</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {items.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-gray-500">Tidak ada data yang sesuai filter</td></tr>}
                                  {items.map(entry => (
                                    <tr key={entry.id} className={`hover:bg-amber-50 transition-colors ${selectedCostCenterIds.has(entry.id) ? 'bg-amber-50' : ''}`}>
                                      <td className="px-3 py-2 text-center">
                                        <input
                                          type="checkbox"
                                          checked={selectedCostCenterIds.has(entry.id)}
                                          onChange={() => handleToggleCostCenterSelection(entry.id)}
                                          className="w-4 h-4 rounded border-gray-300 text-amber-600 focus:ring-amber-500"
                                        />
                                      </td>
                                      <td className="px-4 py-2 text-right text-amber-700 font-semibold">{formatCurrency(entry.amount)}</td>
                                      <td className="px-4 py-2 text-gray-800 font-mono text-xs bg-yellow-50">
                                        <span className="font-semibold">{entry.costCenter || '-'}</span>
                                      </td>
                                      <td className="px-4 py-2 text-gray-600 text-xs">
                                        <div className="max-w-[130px] truncate" title={entry.headerText || ''}>
                                          {entry.headerText || '-'}
                                        </div>
                                      </td>
                                      <td className="px-4 py-2 text-gray-600 text-xs">
                                        <div className="max-w-[130px] truncate" title={entry.lineText || ''}>
                                          {entry.lineText || '-'}
                                        </div>
                                      </td>
                                      <td className="px-4 py-2 text-center">
                                        <div className="flex items-center justify-center gap-2">
                                          {canEdit && (
                                          <button
                                            onClick={() => {
                                              setEditingCostCenterId(entry.id);
                                              setCostCenterForm({
                                                costCenter: entry.costCenter || '',
                                                kdAkunBiaya: entry.kdAkunBiaya || '',
                                                amount: entry.amount.toString(),
                                                headerText: entry.headerText || '',
                                                lineText: entry.lineText || '',
                                                keterangan: entry.keterangan || '',
                                              });
                                            }}
                                            className="text-blue-600 hover:text-blue-800 transition-colors p-1 hover:bg-blue-50 rounded"
                                            title="Edit"
                                          >
                                            <Edit2 size={16} />
                                          </button>
                                          )}
                                          {canEdit && (
                                          <button
                                            onClick={() => handleDeleteCostCenter(entry.id)}
                                            className="text-red-600 hover:text-red-800 transition-colors p1 hover:bg-red-50 rounded"
                                            title="Hapus"
                                          >
                                            <Trash2 size={16} />
                                          </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="bg-white px-6 py-4 border-t border-gray-200 flex justify-end flex-shrink-0">
              <button
                onClick={() => {
                  costCenterRead.current?.abort();
                  setShowCostCenterModal(false);
                  setCostCenterModalPeriode(null);
                  setCostCenterModalAccrual(null);
                  setCostCenterData([]);
                  setEditingCostCenterId(null);
                  setSelectedCostCenterIds(new Set());
                  setCostCenterForm({ costCenter: '', kdAkunBiaya: '', amount: '', headerText: '', lineText: '', keterangan: '' });
                }}
                className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Import Realisasi Global */}
      {showImportGlobalModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div ref={importGlobalModalPanelRef} className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-2xl w-full max-h-[95vh] sm:max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="sticky top-0 bg-gradient-to-r from-red-600 to-red-700 px-6 py-5 flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Import Realisasi Global</h2>
              <button
                onClick={() => setShowImportGlobalModal(false)}
                className="text-white/80 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto" style={{ maxHeight: 'calc(90vh - 140px)' }}>
              <div className="mb-6">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Instruksi Import</h3>
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-gray-700">
                  <ul className="list-disc list-inside space-y-2">
                    <li>Header SAP dibaca berdasarkan nama pada baris pertama; urutan dan jumlah kolom bebas.</li>
                    <li><strong>Header wajib:</strong> Value in Obj. Crcy dan Posting Date (khusus HANDAK, tanggal akhir periode digunakan jika Posting Date kosong).</li>
                    <li><strong>Referensi:</strong> Purchasing Document (Nomor PO) atau Partner order no. (Assignment/Order). Khusus HANDAK tanpa PO, sistem membaca CoCd 7000, Cost Center, Cost Element, dan CO partner object name berisi BON HANDAK BULAN ….</li>
                    <li>Nomor PO diprioritaskan. Jika kosong atau header PO tidak tersedia, sistem mencocokkan Assignment/Order berdasarkan company code (jika tersedia) dan periode Posting Date.</li>
                    <li>Header wajib yang hilang atau header relevan yang duplikat akan ditolak. Kolom tambahan diabaikan.</li>
                    <li>Order tidak ditemukan atau ambigu dilaporkan; baris total/subtotal SAP tanpa identitas transaksi diabaikan.</li>
                  </ul>
                </div>
              </div>

              <div className="mb-6">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Upload File Excel/XML</h3>
                {globalImportError && <div role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 whitespace-pre-line">{globalImportError}</div>}
                <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
                  <Upload className="mx-auto mb-3 text-gray-400" size={48} />
                  <p className="text-sm text-gray-600 mb-4">
                    Pilih file Excel (.xlsx, .xls) atau XML untuk import realisasi
                  </p>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.xml"
                    onChange={handleGlobalExcelUpload}
                    disabled={uploadingGlobalExcel}
                    className="hidden"
                    id="global-excel-upload"
                  />
                  <label
                    htmlFor="global-excel-upload"
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                      uploadingGlobalExcel
                        ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                        : 'bg-red-600 text-white hover:bg-red-700'
                    }`}
                  >
                    <Upload size={18} />
                    {uploadingGlobalExcel ? 'Mengupload...' : 'Pilih File'}
                  </label>
                </div>
              </div>

              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-sm text-gray-700">
                <p className="font-semibold mb-2">Perhatian:</p>
                <ul className="list-disc list-inside space-y-1">
                  <li>Pastikan nomor PO di file sama persis dengan data accrual</li>
                  <li>File XML atau Excel (.xlsx, .xls) dengan format SAP Report</li>
                  <li>Import akan memproses semua baris yang valid</li>
                  <li>Proses import mungkin memakan waktu untuk file besar</li>
                </ul>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="sticky bottom-0 bg-white px-6 py-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => setShowImportGlobalModal(false)}
                disabled={uploadingGlobalExcel}
                className="px-6 py-2.5 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading Overlay untuk proses export/import */}
      {(uploadingExcel || uploadingGlobalExcel || uploadingImportExcel || submitting || uploadingCostCenterFile) && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white/95 backdrop-blur-sm border border-red-200/60 rounded-2xl shadow-2xl px-8 py-7 flex flex-col items-center gap-4 max-w-sm mx-4">
            <div className="relative w-16 h-16">
              <div className="absolute inset-0 rounded-full border-4 border-red-100" />
              <div className="absolute inset-0 rounded-full border-4 border-t-red-600 border-r-red-300 border-b-transparent border-l-transparent animate-spin" />
              <Activity className="absolute inset-0 m-auto w-7 h-7 text-red-600" />
            </div>
            <div className="text-center">
              <p className="text-base font-semibold text-gray-800">
                {uploadingImportExcel
                  ? 'Mengimport file Excel...'
                  : uploadingExcel || uploadingGlobalExcel
                    ? 'Memproses file...'
                    : 'Menyimpan data...'}
              </p>
              <p className="text-xs text-gray-500 mt-1">
                {uploadingImportExcel
                  ? 'Mohon tunggu, proses mungkin memakan waktu...'
                  : 'Mohon tunggu sebentar'}
              </p>
            </div>
            <div className="flex gap-1.5">
              {[0,1,2].map(i => (
                <div key={i} className="w-2 h-2 rounded-full bg-red-500 animate-bounce"
                  style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Import Excel Accrual */}
      {showImportExcelModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div ref={importExcelModalPanelRef} className="bg-white rounded-xl sm:rounded-2xl shadow-2xl max-w-2xl w-full max-h-[95vh] sm:max-h-[90vh] overflow-hidden">
            {/* Modal Header */}
            <div className="sticky top-0 bg-gradient-to-r from-red-600 to-red-700 px-6 py-5 flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Import Data Accrual dari Excel</h2>
              <button
                onClick={() => setShowImportExcelModal(false)}
                disabled={uploadingImportExcel}
                className={`text-white/80 hover:text-white transition-colors ${uploadingImportExcel ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <X size={24} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-6 overflow-y-auto max-h-[calc(90vh-140px)]">
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Upload File Excel</h3>
                <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
                  <Upload className="mx-auto mb-3 text-gray-400" size={48} />
                  <p className="text-sm text-gray-600 mb-4">
                    Pilih file Excel yang berisi data accrual
                  </p>
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    onChange={handleImportExcel}
                    disabled={uploadingImportExcel}
                    className="hidden"
                    id="excel-import-upload"
                  />
                  <label
                    htmlFor="excel-import-upload"
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                      uploadingImportExcel
                        ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                        : 'bg-red-600 text-white hover:bg-red-700'
                    }`}
                  >
                    <Upload size={18} />
                    {uploadingImportExcel ? 'Mengimport...' : 'Pilih File Excel'}
                  </label>
                </div>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 text-sm text-gray-700">
                <p className="font-semibold mb-2">Format File Excel:</p>
                <ul className="list-disc list-inside space-y-1">
                  <li>File berisi beberapa sheet. Sistem memproses <strong>semua sheet yang namanya kode akun accrual</strong> (mis. 21600010, 21600012, 21600018).</li>
                  <li>Di sheet kode akun: kolom PEKERJAAN/KLASIFIKASI, VENDOR, PO/PR, ORDER, KETERANGAN, NILAI PO, <strong>OUTSTANDING/OUSTANDING/SALDO</strong>. <strong>Semua baris</strong> diproses (vendor sama, no PO beda = baris terpisah).</li>
                  <li>Sheet <strong>REKAP</strong>: hanya digunakan untuk kode akun yang <strong>tidak punya sheet sendiri</strong>. Kolom AKUN, KETERANGAN, SALDO AKHIR. Keterangan "BIAYA YMH ..." disesuaikan otomatis ke <strong>klasifikasi</strong> per kode akun.</li>
                  <li>Proses import mungkin memakan waktu untuk file besar dengan banyak baris.</li>
                </ul>
              </div>

              <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 text-sm text-gray-700">
                <p className="font-semibold mb-2">Perhatian:</p>
                <ul className="list-disc list-inside space-y-1">
                  <li>Satu baris di Excel REKAP = satu baris di tabel. Nilai amount mengikuti file (tidak dibagi rata). Untuk kode akun dengan detail (mis. 21600001), isi file per baris (Gaji, Cuti Tahunan, dll.) dengan nilai masing-masing.</li>
                  <li>Accrual yang sudah ada (match kode akun + no PO + vendor, atau kode akun + klasifikasi) akan diupdate; lainnya dibuat baru.</li>
                  <li>Pastikan kolom saldo (OUTSTANDING/OUSTANDING/SALDO) ada di sheet kode akun agar data dapat diproses.</li>
                </ul>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="sticky bottom-0 bg-white px-6 py-4 border-t border-gray-200 flex justify-end">
              <button
                onClick={() => setShowImportExcelModal(false)}
                disabled={uploadingImportExcel}
                className="px-6 py-2.5 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors font-semibold shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Portal dropdown Cost Element Jurnal (agar tidak terclip overflow-hidden modal) */}
      {openCostCenterGroupDropdown && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setOpenCostCenterGroupDropdown(null)} />
          <div
            className="fixed z-[9999] w-48 bg-white border border-gray-200 rounded-lg shadow-xl"
            style={{ top: openCostCenterGroupDropdown.rect.top + 4, right: openCostCenterGroupDropdown.rect.right }}
          >
            <button
              onClick={() => {
                promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerRincianGroup(openCostCenterGroupDropdown.items, openCostCenterGroupDropdown.accrualItem, openCostCenterGroupDropdown.key, ht, lt));
                setOpenCostCenterGroupDropdown(null);
              }}
              className="block w-full text-left px-3 py-2.5 text-xs text-gray-700 hover:bg-green-50 transition-colors rounded-t-lg border-b border-gray-100"
            >
              <div className="font-medium">Download Excel</div>
              <div className="text-[10px] text-gray-500">{openCostCenterGroupDropdown.items.length} entri rincian</div>
            </button>
            <button
              onClick={() => {
                promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerRincianGroupTxt(openCostCenterGroupDropdown.items, openCostCenterGroupDropdown.accrualItem, openCostCenterGroupDropdown.key, ht, lt));
                setOpenCostCenterGroupDropdown(null);
              }}
              className="block w-full text-left px-3 py-2.5 text-xs text-gray-700 hover:bg-green-50 transition-colors rounded-b-lg"
            >
              <div className="font-medium">Download TXT</div>
              <div className="text-[10px] text-gray-500">{openCostCenterGroupDropdown.items.length} entri rincian</div>
            </button>
          </div>
        </>
      )}
      {openKodeAkunDropdown && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setOpenKodeAkunDropdown(null)} />
          <div
            className="fixed z-[9999] w-52 bg-white border border-gray-200 rounded-xl shadow-2xl"
            style={openKodeAkunDropdown.rect.flipUp
              ? { bottom: window.innerHeight - (openKodeAkunDropdown.rect.buttonTop ?? openKodeAkunDropdown.rect.top) + 4, right: openKodeAkunDropdown.rect.right }
              : { top: openKodeAkunDropdown.rect.top + 4, right: openKodeAkunDropdown.rect.right }}
          >
            <div className="px-3 py-2 border-b border-gray-100">
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Pilih Jenis Jurnal</p>
              <p className="text-[10px] text-gray-400">{openKodeAkunDropdown.key}</p>
            </div>
            <div className="p-2 space-y-2">
              <div>
                <p className="text-[10px] font-semibold text-gray-500 px-1 mb-1">Accrual</p>
                <div className="grid grid-cols-2 gap-1">
                  {(['2000','7000'] as const).map(doc => (
                    <React.Fragment key={doc}>
                      <button onClick={() => { promptJurnalTexts((ht,lt) => handleDownloadJurnalSAPPerKodeAkun(openKodeAkunDropdown.key, openKodeAkunDropdown.items,'excel',doc,'accrual',ht,lt), openKodeAkunDropdown.items); setOpenKodeAkunDropdown(null); }} className="text-[10px] bg-blue-500 hover:bg-blue-600 text-white px-2 py-1.5 rounded transition-colors">Excel {doc}</button>
                      <button onClick={() => { promptJurnalTexts((ht,lt) => handleDownloadJurnalSAPPerKodeAkun(openKodeAkunDropdown.key, openKodeAkunDropdown.items,'txt',doc,'accrual',ht,lt), openKodeAkunDropdown.items); setOpenKodeAkunDropdown(null); }} className="text-[10px] bg-gray-500 hover:bg-gray-600 text-white px-2 py-1.5 rounded transition-colors">TXT {doc}</button>
                    </React.Fragment>
                  ))}
                </div>
              </div>
              <div className="border-t border-gray-100 pt-2">
                <p className="text-[10px] font-semibold text-gray-500 px-1 mb-1">Realisasi</p>
                <div className="grid grid-cols-2 gap-1">
                  {(['2000','7000'] as const).map(doc => (
                    <React.Fragment key={doc}>
                      <button onClick={() => { promptJurnalTexts((ht,lt) => handleDownloadJurnalSAPPerKodeAkun(openKodeAkunDropdown.key, openKodeAkunDropdown.items,'excel',doc,'realisasi',ht,lt), openKodeAkunDropdown.items); setOpenKodeAkunDropdown(null); }} className="text-[10px] bg-green-500 hover:bg-green-600 text-white px-2 py-1.5 rounded transition-colors">Excel {doc}</button>
                      <button onClick={() => { promptJurnalTexts((ht,lt) => handleDownloadJurnalSAPPerKodeAkun(openKodeAkunDropdown.key, openKodeAkunDropdown.items,'txt',doc,'realisasi',ht,lt), openKodeAkunDropdown.items); setOpenKodeAkunDropdown(null); }} className="text-[10px] bg-gray-500 hover:bg-gray-600 text-white px-2 py-1.5 rounded transition-colors">TXT {doc}</button>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
      {openGroupDropdown && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setOpenGroupDropdown(null)} />
          <div
            className="fixed z-[9999] w-44 bg-white border border-gray-200 rounded-lg shadow-xl"
            style={{ top: openGroupDropdown.rect.top + 4, right: openGroupDropdown.rect.right }}
          >
            <button
              onClick={() => {
                promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerCostElementGroup(openGroupDropdown.items, openGroupDropdown.accrualItem, openGroupDropdown.key, ht, lt), openGroupDropdown.accrualItem);
                setOpenGroupDropdown(null);
              }}
              className="block w-full text-left px-3 py-2.5 text-xs text-gray-700 hover:bg-green-50 transition-colors rounded-t-lg border-b border-gray-100"
            >
              <div className="font-medium">Download Excel</div>
              <div className="text-[10px] text-gray-500">{openGroupDropdown.items.length} transaksi</div>
            </button>
            <button
              onClick={() => {
                promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerCostElementGroupTxt(openGroupDropdown.items, openGroupDropdown.accrualItem, openGroupDropdown.key, ht, lt), openGroupDropdown.accrualItem);
                setOpenGroupDropdown(null);
              }}
              className="block w-full text-left px-3 py-2.5 text-xs text-gray-700 hover:bg-green-50 transition-colors rounded-b-lg"
            >
              <div className="font-medium">Download TXT</div>
              <div className="text-[10px] text-gray-500">{openGroupDropdown.items.length} transaksi</div>
            </button>
          </div>
        </>
      )}
      {/* Modal Header Text dan Line Text untuk Jurnal Realisasi */}
      {showJurnalHeaderModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div ref={jurnalHeaderModalPanelRef} className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-green-600 to-green-700 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Header Text Jurnal</h2>
                <p className="text-green-100 text-xs mt-0.5">Isi Header Text untuk kolom SAP (Line Text otomatis)</p>
              </div>
              <button onClick={() => setShowJurnalHeaderModal(false)} className="text-white hover:text-green-100 rounded-full hover:bg-white/10 p-1"><X size={22} /></button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1.5">
                  Header Text <span className="text-gray-400 font-normal">(bktxt · kolom 8)</span>
                </label>
                <input
                  type="text"
                  value={jurnalHeaderInput}
                  onChange={(e) => setJurnalHeaderInput(e.target.value)}
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-green-500"
                  placeholder="Masukkan header text..."
                  autoFocus
                />
              </div>
              <div className="text-xs text-gray-500 bg-gray-50 rounded-lg px-3 py-2">
                Line Text otomatis: <span className="font-mono text-gray-700">pcd [No PO] [Deskripsi] [mmyy]</span> untuk accrual; <span className="font-mono text-gray-700">blk [No PO] [Deskripsi PO] [mmyy]</span> untuk realisasi (periode posting jurnal).
              </div>
            </div>
            <div className="px-6 pb-6 flex justify-end gap-3">
              <button
                onClick={() => setShowJurnalHeaderModal(false)}
                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 text-sm font-medium"
              >Batal</button>
              <button
                onClick={() => {
                  setShowJurnalHeaderModal(false);
                  // Save headerText to DB for items that don't have it yet
                  if (jurnalHeaderInput && jurnalPendingItems.length > 0) {
                    const toSave = jurnalPendingItems.filter(i => !i.headerText);
                    toSave.forEach(item => {
                      fetch(`/api/accrual?id=${item.id}&action=updateHeaderText`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ headerText: jurnalHeaderInput }),
                      });
                    });
                    // Update display for ALL pending items (not just toSave)
                    setAccrualData(prev => prev.map(a =>
                      jurnalPendingItems.some(s => s.id === a.id) ? { ...a, headerText: a.headerText || jurnalHeaderInput } : a
                    ));
                  }
                  jurnalPendingCallback?.(jurnalHeaderInput, '');
                }}
                className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 text-sm font-medium"
              >Download</button>
            </div>
          </div>
        </div>
      )}

      {/* Portal dropdown Jurnal per Periode */}
      {openPeriodeJurnalDropdown && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={() => setOpenPeriodeJurnalDropdown(null)} />
          <div
            className="fixed z-[9999] bg-white border border-gray-200 rounded-xl shadow-2xl"
            style={openPeriodeJurnalDropdown.rect.flipUp
              ? { bottom: window.innerHeight - (openPeriodeJurnalDropdown.rect.buttonTop ?? openPeriodeJurnalDropdown.rect.top) + 4, right: openPeriodeJurnalDropdown.rect.right, minWidth: 180 }
              : { top: openPeriodeJurnalDropdown.rect.top + 4, right: openPeriodeJurnalDropdown.rect.right, minWidth: 180 }}
          >
            <div className="p-2">
              <p className="text-[10px] font-semibold text-gray-400 px-1 mb-1.5">Accrual · {openPeriodeJurnalDropdown.periode.bulan}</p>
              <div className="grid grid-cols-2 gap-1 mb-1">
                <button
                  onClick={() => { promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerPeriode(openPeriodeJurnalDropdown.item, openPeriodeJurnalDropdown.periode, ht, lt), openPeriodeJurnalDropdown.item); setOpenPeriodeJurnalDropdown(null); }}
                  className="text-[11px] font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-700 px-2 py-1.5 rounded-lg transition-colors"
                >↓ Accrual Excel</button>
                <button
                  onClick={() => { promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPPerPeriodeTxt(openPeriodeJurnalDropdown.item, openPeriodeJurnalDropdown.periode, ht, lt), openPeriodeJurnalDropdown.item); setOpenPeriodeJurnalDropdown(null); }}
                  className="text-[11px] font-medium bg-slate-50 hover:bg-slate-100 text-slate-600 px-2 py-1.5 rounded-lg transition-colors"
                >↓ Accrual TXT</button>
                <button
                  onClick={() => { promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPRealisasiPerPeriode(openPeriodeJurnalDropdown.item, openPeriodeJurnalDropdown.periode, ht, lt), openPeriodeJurnalDropdown.item); setOpenPeriodeJurnalDropdown(null); }}
                  className="text-[11px] font-medium bg-violet-50 hover:bg-violet-100 text-violet-700 px-2 py-1.5 rounded-lg transition-colors"
                >↓ Realisasi Excel</button>
                <button
                  onClick={() => { promptJurnalTexts((ht, lt) => handleDownloadJurnalSAPRealisasiPerPeriodeTxt(openPeriodeJurnalDropdown.item, openPeriodeJurnalDropdown.periode, ht, lt), openPeriodeJurnalDropdown.item); setOpenPeriodeJurnalDropdown(null); }}
                  className="text-[11px] font-medium bg-gray-50 hover:bg-gray-100 text-gray-600 px-2 py-1.5 rounded-lg transition-colors"
                >↓ Realisasi TXT</button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Modal Quick Input Rincian Accrual */}
      {showQuickRincianModal && quickRincianPeriode && quickRincianAccrual && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div ref={quickRincianModalPanelRef} className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            <div className="px-6 py-4 bg-gradient-to-r from-teal-600 to-teal-700 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Input Rincian Accrual</h2>
                <p className="text-teal-100 text-xs mt-0.5">{quickRincianAccrual.deskripsi} · {quickRincianPeriode.bulan}</p>
              </div>
              <button onClick={() => setShowQuickRincianModal(false)} className="text-white hover:text-teal-100 rounded-full hover:bg-white/10 p-1"><X size={22} /></button>
            </div>
            <form onSubmit={handleQuickRincianSubmit} className="p-6 space-y-4">
              {isHandak(quickRincianAccrual) && <>
                <div>
                  <label htmlFor="handak-quick-gl" className="block text-xs font-semibold text-gray-600 mb-1">Kode Akun Biaya</label>
                  <HandakGLSelect id="handak-quick-gl" value={quickRincianForm.kdAkunBiaya} onChange={value => setQuickRincianForm(prev => ({ ...prev, kdAkunBiaya: value }))} />
                </div>
                <div>
                  <label htmlFor="handak-quick-cc" className="block text-xs font-semibold text-gray-600 mb-1">Cost Center</label>
                  <input id="handak-quick-cc" type="text" value={quickRincianForm.costCenter} onChange={e => setQuickRincianForm(prev => ({ ...prev, costCenter: e.target.value }))} className="w-full min-h-11 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-teal-500" />
                </div>
              </>}
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Amount</label>
                <input
                  type="number"
                  value={quickRincianForm.amount}
                  onChange={(e) => setQuickRincianForm(prev => ({ ...prev, amount: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  placeholder="Amount"
                  autoFocus
                  required
                />
                <p className="text-xs text-gray-600 mt-1">{isHandak(quickRincianAccrual) ? 'Isi nominal untuk GL yang dipilih. Tambahkan rincian untuk GL lainnya secara terpisah.' : 'Kode akun & cost center otomatis dari data accrual. Edit detail lainnya lewat Rincian Accrual.'}</p>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuickRincianModal(false)}
                  className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 text-sm font-medium"
                >Batal</button>
                <button
                  type="submit"
                  disabled={submittingQuickRincian}
                  className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 text-sm font-medium disabled:opacity-60"
                >{submittingQuickRincian ? 'Menyimpan...' : 'Simpan Rincian'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* -- Custom Confirm Dialog -- */}
      {confirmDialog && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[60]"
          onClick={() => setConfirmDialog(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-red-100 p-4 mx-4 max-w-sm w-[92vw]"
            style={{ transform: 'scale(0.88)', opacity: 0 }}
            ref={(el) => {
              if (el) {
                gsap.to(el, { scale: 1, opacity: 1, duration: 0.28, ease: 'back.out(1.5)' });
              }
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-600" />
              </div>
              <h3 className="text-base font-bold text-slate-800">{confirmDialog.message}</h3>
            </div>
            {confirmDialog.subMessage && (
              <p className="text-sm text-slate-500 mb-5 leading-relaxed pl-[52px]">
                {confirmDialog.subMessage}
              </p>
            )}
            <div className="flex gap-2 justify-end mt-5">
              <button
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-gray-200 text-slate-600 hover:bg-slate-50 transition-all active:scale-95"
              >
                Batal
              </button>
              <button
                onClick={() => { confirmDialog.onConfirm(); setConfirmDialog(null); }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-gradient-to-r from-red-600 to-red-700 text-white hover:from-red-700 hover:to-red-800 transition-all shadow-sm active:scale-95"
              >
                <Trash2 className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5" />
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
