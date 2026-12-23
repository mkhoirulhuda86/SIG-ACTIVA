'use client';

import { toast } from 'sonner';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { gsap } from 'gsap';
import { Search, Download, Plus, Edit, Trash2, ChevronDown, ChevronUp, CheckCircle, Clock, Upload, FileSpreadsheet, RefreshCw, AlertTriangle } from 'lucide-react';
import dynamic from 'next/dynamic';
import { exportToCSV } from '../utils/exportUtils';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';
import { Badge } from '../components/ui/badge';
import { WorkspaceFeedback } from '../components/ui/workspace-feedback';
import { initialWorkspaceLoad, nextWorkspaceLoad } from '@/lib/ui/workspace-load-state';
import { Skeleton } from '../components/ui/skeleton';
import SwiperCardCarousel from '../components/SwiperCardCarousel';
import TableColumnFilter, { matchesColumnFilters, type ColumnFilters } from '../components/TableColumnFilter';

// Lazy load components
const Sidebar = dynamic(() => import('../components/Sidebar'), { ssr: false });
const Header = dynamic(() => import('../components/Header'), { ssr: false });
const PrepaidForm = dynamic(() => import('../components/PrepaidForm'), { ssr: false });

// Lazy load ExcelJS on demand
let ExcelJS: any = null;
const loadExcelJS = async () => {
  if (!ExcelJS) {
    ExcelJS = (await import('exceljs/dist/exceljs.min.js')).default;
  }
  return ExcelJS;
};

// -- Module-level constants (not recreated on every render) --------------
const BULAN_MAP: Record<string, number> = {
  'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'Mei': 4, 'Jun': 5,
  'Jul': 6, 'Agu': 7, 'Sep': 8, 'Okt': 9, 'Nov': 10, 'Des': 11,
};
const formatCurrency = (amount: number) =>
  `Rp\u00a0${Math.round(amount).toLocaleString('id-ID')}`;

interface PrepaidPeriodeCostCenter {
  id: number;
  costCenter?: string;
  kdAkunBiaya?: string;
  amount: number;
  headerText?: string;
  lineText?: string;
}

interface PrepaidPeriode {
  id: number;
  periodeKe: number;
  bulan: string;
  tahun: number;
  amountPrepaid: number;
  isAmortized: boolean;
  amortizedDate?: Date;
  costcenters?: PrepaidPeriodeCostCenter[];
}

interface Prepaid {
  id: number;
  companyCode?: string;
  noPo?: string;
  alokasi: string;
  kdAkr: string;
  namaAkun: string;
  deskripsi?: string;
  klasifikasi?: string;
  totalAmount: number;
  startDate: string;
  period: number;
  periodUnit: string;
  remaining: number;
  totalAmortisasi: number;
  amortisasiBulanIni: number;
  pembagianType: string;
  vendor: string;
  type: string;
  headerText?: string;
  costCenter?: string;
  // periodes now lazy-loaded on expand ? stored in periodesCache
}

export default function MonitoringPrepaidPage() {
  const [columnFilters, setColumnFilters] = useState<ColumnFilters>({});
  const columnFilterActive = Object.values(columnFilters).some(value => value.trim());
  const [detailFilters, setDetailFilters] = useState<Record<string, ColumnFilters>>({});
  const renderDetailFilter = (scope: string, label: string) => (
    <TableColumnFilter label={label} value={detailFilters[scope]?.[label] ?? ''}
      onChange={value => setDetailFilters(prev => {
        const next = { ...(prev[scope] ?? {}) };
        if (value) next[label] = value; else delete next[label];
        return { ...prev, [scope]: next };
      })} />
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [prepaidData, setPrepaidData] = useState<Prepaid[]>([]);
  const [prepaidLoad, setPrepaidLoad] = useState(initialWorkspaceLoad);
  const prepaidRequest = useRef<AbortController | null>(null);
  const initialLoading = prepaidLoad.phase === 'pending' && !prepaidLoad.hasSnapshot;
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editMode, setEditMode] = useState<'create' | 'edit'>('create');
  const [editData, setEditData] = useState<Prepaid | null>(null);
  const [userRole, setUserRole] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const [periodesCache, setPeriodesCache] = useState<Record<number, PrepaidPeriode[]>>({});
  const [periodesLoading, setPeriodesLoading] = useState<Set<number>>(new Set());
  const [periodesFailed, setPeriodesFailed] = useState<Set<number>>(new Set());
  const periodeRequests = useRef(new Map<number, AbortController>());
  const [editingPeriode, setEditingPeriode] = useState<{ prepaidId: number; periodeId: number; amount: string } | null>(null);
  const [savingPeriode, setSavingPeriode] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const importFileRef = useRef<HTMLInputElement>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deletingSelected, setDeletingSelected] = useState(false);

  // Cost center modal state
  const [showCcModal, setShowCcModal] = useState(false);
  const [ccModalPrepaid, setCcModalPrepaid] = useState<Prepaid | null>(null);
  const [ccModalPeriode, setCcModalPeriode] = useState<PrepaidPeriode | null>(null);
  const [ccData, setCcData] = useState<PrepaidPeriodeCostCenter[]>([]);
  const [loadingCcData, setLoadingCcData] = useState(false);
  const [ccForm, setCcForm] = useState({ amount: '', costCenter: '', kdAkunBiaya: '', headerText: '', lineText: '' });
  const [editingCcId, setEditingCcId] = useState<number | null>(null);
  const [submittingCc, setSubmittingCc] = useState(false);
  const [openCcGroupDropdown, setOpenCcGroupDropdown] = useState<string | null>(null);

  // Custom confirm dialog
  const [confirmDialog, setConfirmDialog] = useState<{
    message: string;
    subMessage?: string;
    onConfirm: () => void;
  } | null>(null);

  const showConfirm = useCallback((message: string, subMessage: string, onConfirm: () => void) => {
    setConfirmDialog({ message, subMessage, onConfirm });
  }, []);

  // Animation refs
  const pageRef       = useRef<HTMLDivElement>(null);

  // -- Lazy-load periodes on row expand (cached) ------------------------------
  const loadPeriodes = useCallback(async (id: number) => {
    if (periodeRequests.current.has(id)) return;
    const controller = new AbortController();
    periodeRequests.current.set(id, controller);
    setPeriodesLoading(prev => new Set(prev).add(id));
    setPeriodesFailed(prev => { const next = new Set(prev); next.delete(id); return next; });
    try {
      const res = await fetch(`/api/prepaid?id=${id}&periodes=1`, { signal: controller.signal });
      if (!res.ok) throw new Error('Prepaid period read failed');
      const data: unknown = await res.json();
      if (!Array.isArray(data)) throw new Error('Invalid prepaid period response');
      if (!controller.signal.aborted) setPeriodesCache(prev => ({ ...prev, [id]: data }));
    } catch {
      if (!controller.signal.aborted) setPeriodesFailed(prev => new Set(prev).add(id));
    } finally {
      if (periodeRequests.current.get(id) === controller) {
        periodeRequests.current.delete(id);
        setPeriodesLoading(prev => { const next = new Set(prev); next.delete(id); return next; });
      }
    }
  }, []);

  const toggleRow = useCallback((id: number) => {
    const opening = !expandedRows.has(id);
    setExpandedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    if (opening && !Object.hasOwn(periodesCache, id)) void loadPeriodes(id);
  }, [expandedRows, loadPeriodes, periodesCache]);

  useEffect(() => {
    const requests = periodeRequests.current;
    return () => { for (const controller of requests.values()) controller.abort(); requests.clear(); };
  }, []);

  const handleSavePeriodeAmount = async (periodeId: number, amount: number, prepaidId: number) => {
    setSavingPeriode(true);
    try {
      const res = await fetch('/api/prepaid/periode', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodeId, amountPrepaid: amount })
      });
      if (res.ok) {
        // Refresh only this item's periodes (targeted update, no full refetch)
        const res2 = await fetch(`/api/prepaid?id=${prepaidId}&periodes=1`);
        if (res2.ok) {
          const periodes: PrepaidPeriode[] = await res2.json();
          setPeriodesCache(prev => ({ ...prev, [prepaidId]: periodes }));
        }
        // Lightweight full-list refresh to update Saldo / metrics
        fetchPrepaidData();
        setEditingPeriode(null);
      } else {
        toast.error('Gagal menyimpan amortisasi');
      }
    } finally {
      setSavingPeriode(false);
    }
  };

  // Load user role from localStorage
  useEffect(() => {
    const role = localStorage.getItem('userRole') || '';
    setUserRole(role);
  }, []);

  // Check if user can edit (only ADMIN_SYSTEM and STAFF_ACCOUNTING)
  const canEdit = userRole === 'ADMIN_SYSTEM' || userRole === 'STAFF_ACCOUNTING';

  const fetchPrepaidData = useCallback(async (bust = false) => {
    prepaidRequest.current?.abort();
    const controller = new AbortController();
    prepaidRequest.current = controller;
    setPrepaidLoad(current => nextWorkspaceLoad(current, 'start'));
    try {
      const url = bust ? `/api/prepaid?_=${Date.now()}` : '/api/prepaid';
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error('Prepaid read failed');
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error('Invalid prepaid data response');
      if (controller.signal.aborted) return;
      setPrepaidData(data);
      setPrepaidLoad(current => nextWorkspaceLoad(current, 'success'));
    } catch {
      if (!controller.signal.aborted) setPrepaidLoad(current => nextWorkspaceLoad(current, 'failure'));
    }
  }, []);

  useEffect(() => {
    void fetchPrepaidData();
    return () => prepaidRequest.current?.abort();
  }, [fetchPrepaidData]);

  // Realtime: targeted update — only re-fetch/splice the changed item
  useRealtimeUpdates(['prepaid'], async (_evt, data) => {
    const { id, ids, action } = (data ?? {}) as { id?: number; ids?: number[]; action?: string };
    if (action === 'delete') {
      if (ids?.length) setPrepaidData(prev => prev.filter(p => !ids.includes(p.id)));
      else if (id) setPrepaidData(prev => prev.filter(p => p.id !== id));
      return;
    }
    if (id) {
      try {
        const res = await fetch(`/api/prepaid?id=${id}`);
        if (!res.ok) throw new Error('Failed');
        const records = await res.json();
        if (!records?.length) return;
        const updated = records[0];
        setPrepaidData(prev => {
          const idx = prev.findIndex(p => p.id === updated.id);
          if (idx >= 0) { const next = [...prev]; next[idx] = updated; return next; }
          return [...prev, updated];
        });
      } catch { fetchPrepaidData(true); }
      return;
    }
    fetchPrepaidData(true); // fallback for bulk import
  });

  // Subtle reveal on first successful load only; refresh keeps the view in place.
  useEffect(() => {
    if (!prepaidLoad.hasSnapshot || !pageRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = gsap.fromTo(pageRef.current, { opacity: 0, y: 5 },
      { opacity: 1, y: 0, duration: 0.2, clearProps: 'opacity,transform' });
    return () => { animation.kill(); animation.revert(); };
  }, [prepaidLoad.hasSnapshot]);

  // --- Debounce search input (300 ms) -------------------------------------
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 300);
    return () => clearTimeout(t);
  }, [searchTerm]);

  // --- Memoized derived data ----------------------------------------------
  const { totalPrepaidValue, totalRemaining, totalSaldo, amortisasiBulanIni } = useMemo(() => {
    const sign = (i: Prepaid) => i.kdAkr?.startsWith('1812') ? -1 : 1;
    return {
      totalPrepaidValue:   prepaidData.reduce((s, i) => s + i.totalAmount * sign(i), 0),
      totalRemaining:      prepaidData.reduce((s, i) => s + i.remaining * sign(i), 0),
      totalSaldo:          prepaidData.reduce((s, i) => s + i.remaining * sign(i), 0),
      amortisasiBulanIni:  prepaidData.reduce((s, i) => s + i.amortisasiBulanIni * sign(i), 0),
    };
  }, [prepaidData]);

  const filteredData = useMemo(() =>
    prepaidData.filter(item =>
      (debouncedSearch === '' ||
      item.kdAkr.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
      item.namaAkun.toLowerCase().includes(debouncedSearch.toLowerCase()) ||
      item.vendor.toLowerCase().includes(debouncedSearch.toLowerCase())) &&
      matchesColumnFilters(columnFilters, column => {
        const sign = item.kdAkr?.startsWith('1812') ? -1 : 1;
        const amortisasi = item.totalAmortisasi ?? (item.totalAmount - item.remaining);
        const number = (value: number) => [formatCurrency(value), String(value), String(Math.round(value))];
        const date = (value: Date) => value.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
        switch (column) {
          case 'Company': return item.companyCode;
          case 'No PO': return item.noPo;
          case 'Assignment/Order': return item.alokasi;
          case 'Cost Center': return item.costCenter;
          case 'Kd Akun Prepaid': return item.kdAkr;
          case 'Kd Akun Biaya': return item.namaAkun;
          case 'Deskripsi': return item.deskripsi;
          case 'Header Text': return item.headerText;
          case 'Klasifikasi': return item.klasifikasi;
          case 'Amount': return number(Math.abs(item.totalAmount) * sign);
          case 'Start': return [date(new Date(item.startDate)), item.startDate];
          case 'Finish': {
            const finish = new Date(item.startDate);
            finish.setMonth(finish.getMonth() + item.period - 1);
            return date(finish);
          }
          case 'Periode': return `${item.period} ${item.periodUnit}`;
          case 'Total Amortisasi': return number(amortisasi * sign);
          case 'Saldo': return number((item.totalAmount - amortisasi) * sign);
          default: return '';
        }
      })
    ),
  [prepaidData, debouncedSearch, columnFilters]);

  // A filtered-out record must never remain selected for bulk deletion.
  useEffect(() => {
    const visibleIds = new Set(filteredData.map(item => item.id));
    setSelectedIds(prev => {
      const next = new Set([...prev].filter(id => visibleIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [filteredData]);

  const handleDownloadGlobalReport = async () => {
    try {
      const ExcelJSLib = await loadExcelJS();
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Laporan Prepaid');
    
    // Title
    worksheet.mergeCells('A1:N1');
    const titleCell = worksheet.getCell('A1');
    titleCell.value = 'LAPORAN PREPAID';
    titleCell.font = { name: 'Calibri', size: 14, bold: true };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    titleCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF404040' }
    };
    titleCell.font = { ...titleCell.font, color: { argb: 'FFFFFFFF' } };
    
    // Headers
    worksheet.getRow(2).height = 30;
    const headers = [
      'Company Code',
      'No PO',
      'Assignment/Order',
      'Kode Akun Prepaid',
      'Kode Akun Biaya',
      'Deskripsi',
      'Klasifikasi',
      'Amount',
      'Start Date',
      'Finish Date',
      'Periode',
      'Total Amortisasi',
      'Saldo'
    ];
    
    worksheet.getRow(2).values = headers;
    worksheet.getRow(2).eachCell((cell: any) => {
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
      { width: 12 },  // Company Code
      { width: 15 },  // No PO
      { width: 18 },  // Assignment/Order
      { width: 16 },  // Kode Akun Prepaid
      { width: 16 },  // Kode Akun Biaya
      { width: 35 },  // Deskripsi
      { width: 15 },  // Klasifikasi
      { width: 15 },  // Amount
      { width: 12 },  // Start Date
      { width: 12 },  // Finish Date
      { width: 10 },  // Periode
      { width: 15 },  // Total Amortisasi
      { width: 15 }   // Saldo
    ];
    
    let currentRow = 3;
    
    // Data rows
    filteredData.forEach((item) => {
      // Use pre-computed values from API
      const totalAmortized = item.totalAmortisasi ?? (item.totalAmount - item.remaining);
      const saldo = item.totalAmount - totalAmortized;
      const sign = item.kdAkr?.startsWith('1812') ? -1 : 1;
      
      const row = worksheet.getRow(currentRow);
      
      // Start Date
      const startDate = new Date(item.startDate);
      const startDateStr = `${startDate.getDate().toString().padStart(2, '0')}/${(startDate.getMonth() + 1).toString().padStart(2, '0')}/${startDate.getFullYear()}`;
      
      // Finish Date: periode 1 = bulan start, finish = start + (period-1) bulan
      const finishDate = new Date(item.startDate);
      finishDate.setMonth(finishDate.getMonth() + item.period - 1);
      const finishDateStr = `${finishDate.getDate().toString().padStart(2, '0')}/${(finishDate.getMonth() + 1).toString().padStart(2, '0')}/${finishDate.getFullYear()}`;
      
      row.getCell(1).value = item.companyCode || '';
      row.getCell(2).value = item.noPo || '';
      row.getCell(3).value = item.alokasi || '';
      row.getCell(4).value = item.kdAkr;
      row.getCell(5).value = item.namaAkun;
      row.getCell(6).value = item.deskripsi || '';
      row.getCell(7).value = item.klasifikasi || '';
      row.getCell(8).value = item.totalAmount * sign;
      row.getCell(8).numFmt = '#,##0.0';
      row.getCell(9).value = startDateStr;
      row.getCell(10).value = finishDateStr;
      row.getCell(11).value = `${item.period} ${item.periodUnit}`;
      row.getCell(12).value = totalAmortized * sign;
      row.getCell(12).numFmt = '#,##0.0';
      row.getCell(13).value = saldo * sign;
      row.getCell(13).numFmt = '#,##0.0';
      
      // Apply borders and styling
      for (let col = 1; col <= 13; col++) {
        const cell = row.getCell(col);
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' }
        };
        
        if (col === 8 || col === 12 || col === 13 || col === 14) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }
      }
      
      currentRow++;
    });
    
    // Generate and download file
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], { 
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' 
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Laporan_Prepaid_${new Date().toISOString().split('T')[0]}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating report:', error);
      toast.error('Gagal membuat laporan. Silakan coba lagi.');
    }
  };

  const handleDownloadJurnalSAPPeriode = async (item: Prepaid, periode: PrepaidPeriode, amount: number) => {
    if (!amount || amount <= 0) return;
    try {
      const ExcelJSLib = await loadExcelJS();
      const workbook = new ExcelJSLib.Workbook();
      const worksheet = workbook.addWorksheet('Jurnal SAP');

      const yellowColumns = [7, 9, 13, 16, 17, 18];
      const headers1 = ['xblnr','bukrs','blart','bldat','budat','waers','kursf','bktxt','zuonr','hkont','wrbtr','sgtxt','prctr','kostl','','nplnr','aufnr','valut','flag'];
      const headers2 = ['Reference','company','doc type','doc date','posting date','currency','kurs','header text','Vendor/cu:','account','amount','line text','profit center','cost center','','Network','order numi','value date',''];

      worksheet.getRow(1).height = 15;
      worksheet.getRow(1).values = headers1;
      worksheet.getRow(1).eachCell((cell: any, colNumber: any) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: yellowColumns.includes(colNumber) ? 'FFFFFF00' : 'FFFFE699' } };
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.getRow(2).height = 15;
      worksheet.getRow(2).values = headers2;
      worksheet.getRow(2).eachCell((cell: any, colNumber: any) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: yellowColumns.includes(colNumber) ? 'FFFFFF00' : 'FFFFE699' } };
        cell.font = { name: 'Calibri', size: 11, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'bottom' };
      });
      worksheet.columns = [
        { width: 12 },{ width: 10 },{ width: 9 },{ width: 9 },{ width: 12 },{ width: 10 },
        { width: 8 },{ width: 30 },{ width: 12 },{ width: 12 },{ width: 15 },{ width: 30 },
        { width: 12 },{ width: 12 },{ width: 3 },{ width: 10 },{ width: 12 },{ width: 12 },{ width: 5 }
      ];

      // Derive posting date from period month
      const parts = periode.bulan.split(' ');
      const pm = BULAN_MAP[parts[0]] ?? 0;
      const py = parseInt(parts[1]);
      const lastDay = new Date(py, pm + 1, 0).getDate();
      const docDate = `${py}${String(pm + 1).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`;
      const defaultCostCenter = item.costCenter || '';

      const applyRowStyle = (row: any) => {
        for (let col = 1; col <= 19; col++) {
          const cell = row.getCell(col);
          cell.font = { name: 'Aptos Narrow', size: 12 };
          cell.alignment = { horizontal: col === 11 ? 'right' : 'left', vertical: 'bottom' };
        }
      };

      // Entry 1: DEBIT – Kode Akun Biaya (positive)
      const row1 = worksheet.getRow(3);
      row1.height = 15;
      row1.getCell(1).value = '';
      row1.getCell(2).value = item.companyCode || '';
      row1.getCell(3).value = 'SA';
      row1.getCell(4).value = docDate;
      row1.getCell(5).value = docDate;
      row1.getCell(6).value = 'IDR';
      row1.getCell(7).value = '';
      row1.getCell(8).value = item.headerText || '';
      row1.getCell(9).value = '';
      row1.getCell(10).value = item.namaAkun;
      row1.getCell(11).value = amount;
      row1.getCell(11).numFmt = '0';
      row1.getCell(12).value = item.headerText || '';
      row1.getCell(13).value = '';
      row1.getCell(14).value = defaultCostCenter;
      row1.getCell(15).value = '';
      row1.getCell(16).value = '';
      row1.getCell(17).value = '';
      row1.getCell(18).value = '';
      row1.getCell(19).value = 'G';
      applyRowStyle(row1);

      // Entry 2: KREDIT – Kode Akun Prepaid (negative)
      const row2 = worksheet.getRow(4);
      row2.height = 15;
      row2.getCell(1).value = '';
      row2.getCell(2).value = item.companyCode || '';
      row2.getCell(3).value = 'SA';
      row2.getCell(4).value = docDate;
      row2.getCell(5).value = docDate;
      row2.getCell(6).value = 'IDR';
      row2.getCell(7).value = '';
      row2.getCell(8).value = item.headerText || '';
      row2.getCell(9).value = '';
      row2.getCell(10).value = item.kdAkr;
      row2.getCell(11).value = -amount;
      row2.getCell(11).numFmt = '0';
      row2.getCell(12).value = item.headerText || '';
      row2.getCell(13).value = '';
      // Baris kredit prepaid tidak membawa cost center
      row2.getCell(14).value = '';
      row2.getCell(15).value = '';
      row2.getCell(16).value = '';
      row2.getCell(17).value = '';
      row2.getCell(18).value = '';
      row2.getCell(19).value = 'G';
      applyRowStyle(row2);

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_${item.kdAkr}_${periode.bulan.replace(' ', '_')}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating Jurnal SAP per periodo:', error);
      toast.error('Gagal membuat jurnal SAP. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP Excel per grup Kode Akun Biaya (dari modal Rincian CC)
  const handleDownloadJurnalCcGroupXls = async (entries: PrepaidPeriodeCostCenter[], kdAkunBiaya: string) => {
    if (!ccModalPrepaid || !ccModalPeriode) return;
    try {
      const ExcelJSLib = await loadExcelJS();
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
      const parts = ccModalPeriode.bulan.split(' ');
      const pm = BULAN_MAP[parts[0]] ?? 0;
      const py = parseInt(parts[1]);
      const lastDay = new Date(py, pm + 1, 0).getDate();
      const docDate = `${py}${String(pm + 1).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`;
      const total = entries.reduce((s, e) => s + e.amount, 0);
      const fallbackHeader = ccModalPrepaid.headerText || '';
      const defaultCostCenter = ccModalPrepaid.costCenter || '';
      let currentRow = 3;
      const writeRow = (hkont: string, wrbtr: number, kostl: string, bktxt: string, sgtxt: string) => {
        const row = worksheet.getRow(currentRow++);
        row.height = 15;
        row.getCell(1).value = ''; row.getCell(2).value = ccModalPrepaid!.companyCode || '';
        row.getCell(3).value = 'SA'; row.getCell(4).value = docDate; row.getCell(5).value = docDate;
        row.getCell(6).value = 'IDR'; row.getCell(7).value = ''; row.getCell(8).value = bktxt;
        row.getCell(9).value = ''; row.getCell(10).value = hkont;
        row.getCell(11).value = Math.round(Math.abs(wrbtr)) * (wrbtr < 0 ? -1 : 1);
        row.getCell(11).numFmt = '0';
        row.getCell(12).value = sgtxt; row.getCell(13).value = ''; row.getCell(14).value = kostl;
        row.getCell(15).value = ''; row.getCell(16).value = ''; row.getCell(17).value = '';
        row.getCell(18).value = ''; row.getCell(19).value = 'G';
        for (let col = 1; col <= 19; col++) {
          const cell = row.getCell(col);
          cell.font = { name: 'Aptos Narrow', size: 12 };
          cell.alignment = { horizontal: col === 11 ? 'right' : 'left', vertical: 'bottom' };
        }
      };
      // Baris kredit prepaid tanpa cost center
      writeRow(ccModalPrepaid.kdAkr, -Math.round(total), '', fallbackHeader, fallbackHeader);
      for (const e of entries) {
        writeRow(e.kdAkunBiaya || kdAkunBiaya, Math.round(e.amount), e.costCenter || defaultCostCenter, e.headerText || fallbackHeader, e.lineText || fallbackHeader);
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Jurnal_SAP_Prepaid_${kdAkunBiaya}_${ccModalPeriode.bulan.replace(' ', '_')}.xlsx`;
      document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Error generating jurnal CC prepaid:', error);
      toast.error('Gagal membuat jurnal SAP. Silakan coba lagi.');
    }
  };

  // Download Jurnal SAP TXT per grup Kode Akun Biaya
  const handleDownloadJurnalCcGroupTxt = (entries: PrepaidPeriodeCostCenter[], kdAkunBiaya: string) => {
    if (!ccModalPrepaid || !ccModalPeriode) return;
    const parts = ccModalPeriode.bulan.split(' ');
    const pm = BULAN_MAP[parts[0]] ?? 0;
    const py = parseInt(parts[1]);
    const lastDay = new Date(py, pm + 1, 0).getDate();
    const docDate = `${py}${String(pm + 1).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`;
    const total = entries.reduce((s, e) => s + e.amount, 0);
    const fallbackHeader = ccModalPrepaid.headerText || '';
    const companyCode = ccModalPrepaid.companyCode || '';
    const defaultCostCenter = ccModalPrepaid.costCenter || '';
    const rows: string[][] = [
      // Baris kredit prepaid tanpa cost center
      ['', companyCode, 'SA', docDate, docDate, 'IDR', '', fallbackHeader, '', ccModalPrepaid.kdAkr, (-Math.round(total)).toString(), fallbackHeader, '', '', '', '', '', '', 'G'],
    ];
    for (const e of entries) {
      rows.push(['', companyCode, 'SA', docDate, docDate, 'IDR', '', e.headerText || fallbackHeader, '', e.kdAkunBiaya || kdAkunBiaya, Math.round(e.amount).toString(), e.lineText || fallbackHeader, '', e.costCenter || defaultCostCenter, '', '', '', '', 'G']);
    }
    const txtContent = rows.map(row => row.join('\t')).join('\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_Prepaid_${kdAkunBiaya}_${ccModalPeriode.bulan.replace(' ', '_')}.txt`;
    document.body.appendChild(link); link.click(); document.body.removeChild(link); URL.revokeObjectURL(url);
  };

  const handleOpenCcModal = async (prepaid: Prepaid, periode: PrepaidPeriode) => {
    setCcModalPrepaid(prepaid);
    setCcModalPeriode(periode);
    setDetailFilters(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith('cc:'))));
    setShowCcModal(true);
    setLoadingCcData(true);
    setCcData([]);
    setEditingCcId(null);
    setCcForm({ amount: '', costCenter: prepaid.costCenter || '', kdAkunBiaya: prepaid.namaAkun || '', headerText: prepaid.headerText || '', lineText: '' });
    try {
      const res = await fetch(`/api/prepaid/periode-costcenter?periodeId=${periode.id}`);
      if (res.ok) {
        const data = await res.json();
        setCcData(data);
        if (data.length === 0) {
          setCcForm({ amount: periode.amountPrepaid > 0 ? periode.amountPrepaid.toString() : '', costCenter: prepaid.costCenter || '', kdAkunBiaya: prepaid.namaAkun || '', headerText: prepaid.headerText || '', lineText: '' });
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingCcData(false);
    }
  };

  const handleCcInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setCcForm(prev => ({ ...prev, [name]: value }));
  };

  const handleCcSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ccModalPeriode) return;
    setSubmittingCc(true);
    try {
      const isEditing = editingCcId !== null;
      const url = isEditing ? `/api/prepaid/periode-costcenter?id=${editingCcId}` : '/api/prepaid/periode-costcenter';
      const method = isEditing ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prepaidPeriodeId: ccModalPeriode.id,
          costCenter: ccForm.costCenter || null,
          kdAkunBiaya: ccForm.kdAkunBiaya || null,
          amount: parseFloat(ccForm.amount),
          headerText: ccForm.headerText || null,
          lineText: ccForm.lineText || null,
        }),
      });
      if (!res.ok) throw new Error('Failed to save');
      toast.success(isEditing ? 'Rincian diupdate!' : 'Rincian ditambahkan!');
      setCcForm({ amount: '', costCenter: ccModalPrepaid?.costCenter || '', kdAkunBiaya: ccModalPrepaid?.namaAkun || '', headerText: ccModalPrepaid?.headerText || '', lineText: '' });
      setEditingCcId(null);
      // Refresh entries + update cached periode amount
      const [listRes] = await Promise.all([
        fetch(`/api/prepaid/periode-costcenter?periodeId=${ccModalPeriode.id}`),
      ]);
      if (listRes.ok) {
        const data = await listRes.json();
        setCcData(data);
        const newAmount = data.reduce((s: number, c: PrepaidPeriodeCostCenter) => s + c.amount, 0);
        setCcModalPeriode(prev => prev ? { ...prev, amountPrepaid: newAmount } : prev);
        setPeriodesCache(prev => {
          if (!ccModalPrepaid) return prev;
          const periodes = prev[ccModalPrepaid.id];
          if (!periodes) return prev;
          return { ...prev, [ccModalPrepaid.id]: periodes.map(p => p.id === ccModalPeriode.id ? { ...p, amountPrepaid: newAmount, costcenters: data } : p) };
        });
      }
    } catch (err) {
      toast.error('Gagal menyimpan rincian');
    } finally {
      setSubmittingCc(false);
    }
  };

  const handleDeleteCc = (id: number) => {
    showConfirm('Hapus rincian ini?', 'Entri rincian cost center ini akan dihapus permanen.', async () => {
      try {
        const res = await fetch(`/api/prepaid/periode-costcenter?id=${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed');
        const newData = ccData.filter(c => c.id !== id);
        setCcData(newData);
        const newAmount = newData.reduce((s, c) => s + c.amount, 0);
        setCcModalPeriode(prev => prev ? { ...prev, amountPrepaid: newAmount } : prev);
        setPeriodesCache(prev => {
          if (!ccModalPrepaid) return prev;
          const periodes = prev[ccModalPrepaid.id];
          if (!periodes) return prev;
          return { ...prev, [ccModalPrepaid.id]: periodes.map(p => p.id === ccModalPeriode?.id ? { ...p, amountPrepaid: newAmount, costcenters: newData } : p) };
        });
        toast.success('Rincian dihapus!');
      } catch {
        toast.error('Gagal menghapus');
      }
    });
  };

  const handleDownloadJurnalSAPTxtPeriode = (item: Prepaid, periode: PrepaidPeriode, amount: number) => {
    if (!amount || amount <= 0) return;
    const parts = periode.bulan.split(' ');
    const pm = BULAN_MAP[parts[0]] ?? 0;
    const py = parseInt(parts[1]);
    const lastDay = new Date(py, pm + 1, 0).getDate();
    const docDate = `${py}${String(pm + 1).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`;
    const defaultCostCenter = item.costCenter || '';

    const rows: string[][] = [
      // Entry 1: DEBIT – Kode Akun Biaya (positive)
      ['', item.companyCode || '', 'SA', docDate, docDate, 'IDR', '', item.headerText || '', '',
        item.namaAkun, amount.toString(), item.headerText || '', '', defaultCostCenter, '', '', '', '', 'G'],
      // Entry 2: KREDIT – Kode Akun Prepaid (negative)
      ['', item.companyCode || '', 'SA', docDate, docDate, 'IDR', '', item.headerText || '', '',
        item.kdAkr, (-amount).toString(), item.headerText || '', '', '', '', '', '', '', 'G'],
    ];

    const txtContent = rows.map(row => row.join('\t')).join('\n');
    const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Jurnal_SAP_${item.kdAkr}_${periode.bulan.replace(' ', '_')}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportLoading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/prepaid/import', { method: 'POST', body: formData });
      const result = await res.json();
      if (res.ok) {
        const warningsMsg = result.warnings?.length
          ? `\n\nPeringatan (${result.warnings.length}):\n${result.warnings.slice(0, 10).join('\n')}`
          : '';
        const skippedMsg = result.skipped > 0 
          ? `\n${result.skipped} baris gagal diimport (error)`
          : '';
        toast.success('Import berhasil!', { description: `${result.created} data berhasil diimport${skippedMsg}${warningsMsg}` });
        await fetchPrepaidData(true);
      } else {
        toast.error(`Gagal mengimpor: ${result.error}`);
      }
    } catch (err) {
      toast.error('Terjadi kesalahan saat mengimpor file');
    } finally {
      setImportLoading(false);
      if (importFileRef.current) importFileRef.current.value = '';
    }
  };

  const handleExport = () => {
    const headers = ['kdAkr', 'namaAkun', 'alokasi', 'vendor', 'totalAmount', 'remaining', 'period', 'type'];
    exportToCSV(filteredData, 'Monitoring_Prepaid.csv', headers);
  };

  const handleDeleteSelected = useCallback(async () => {
    const idsToDelete = filteredData.filter(item => selectedIds.has(item.id)).map(item => item.id);
    if (idsToDelete.length === 0) return;
    showConfirm(
      `Hapus ${idsToDelete.length} data prepaid?`,
      'Data yang dihapus tidak dapat dikembalikan.',
      async () => {
        setDeletingSelected(true);
        try {
          const ids = idsToDelete.join(',');
          const response = await fetch(`/api/prepaid?ids=${ids}`, { method: 'DELETE' });
          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || 'Gagal menghapus');
          }
          const data = await response.json();
          setSelectedIds(new Set());
          fetchPrepaidData(true);
          toast.success(data.count != null ? `${data.count} data berhasil dihapus.` : 'Data berhasil dihapus.');
        } catch (error) {
          console.error('Error bulk delete:', error);
          toast.error('Gagal menghapus data terpilih');
        } finally {
          setDeletingSelected(false);
        }
      }
    );
  }, [selectedIds, filteredData, showConfirm]);

  const handleEdit = (item: Prepaid) => {
    setEditData(item);
    setEditMode('edit');
    setIsFormOpen(true);
  };

  const handleDelete = (id: number) => {
    showConfirm(
      'Hapus data prepaid ini?',
      'Data yang dihapus tidak dapat dikembalikan.',
      async () => {
        try {
          const response = await fetch(`/api/prepaid?id=${id}`, { method: 'DELETE' });
          if (response.ok) {
            toast.success('Data prepaid berhasil dihapus!');
            fetchPrepaidData(true);
          } else {
            toast.error('Gagal menghapus data prepaid');
          }
        } catch (error) {
          console.error('Error deleting prepaid:', error);
          toast.error('Terjadi kesalahan saat menghapus data');
        }
      }
    );
  };

  const handleExportSingle = (item: Prepaid) => {
    const headers = ['companyCode', 'noPo', 'alokasi', 'kdAkr', 'namaAkun', 'deskripsi', 'klasifikasi', 'totalAmount', 'startDate', 'period', 'remaining'];
    exportToCSV([item], `Prepaid_${item.kdAkr}.csv`, headers);
  };

  const handleAddNew = () => {
    setEditData(null);
    setEditMode('create');
    setIsFormOpen(true);
  };

  return (
    <div className="flex min-h-screen bg-gradient-to-br from-slate-50 to-red-50/20">
      {/* Mobile Sidebar Overlay */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-40 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 ease-in-out ${
        isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
      }`}>
        <Sidebar onClose={() => setIsMobileSidebarOpen(false)} />
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0 lg:ml-64 flex flex-col min-h-screen overflow-x-hidden">
        <Header
          title="Monitoring Prepaid"
          onMenuClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
          subtitle="Monitoring dan input data prepaid dengan laporan SAP"
        />

        {/* ── Loading Skeleton ─────────────────────────────────────── */}
        {initialLoading ? (
          <div className="flex-1 p-4 sm:p-6 space-y-4">
            <WorkspaceFeedback kind="loading" title="Memuat data prepaid" />
            <div className="motion-reduce:[&_*]:animate-none" aria-hidden="true">
            {/* Metric skeletons */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
              {[1, 2, 3].map(i => (
                <div key={i} className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-2">
                  <Skeleton className="h-3 w-32 rounded" />
                  <Skeleton className="h-7 w-44 rounded" />
                  <Skeleton className="h-2.5 w-24 rounded" />
                </div>
              ))}
            </div>
            {/* Filter bar skeleton */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 mb-5">
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-9 flex-1 min-w-[180px] rounded-lg" />
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-32 rounded-lg" />
              </div>
            </div>
            {/* Table skeleton */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 bg-slate-50">
                <Skeleton className="h-3 w-36 rounded" />
              </div>
              <div className="p-3 space-y-2">
                {[...Array(7)].map((_, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <Skeleton className="h-4 w-4 rounded" />
                    <Skeleton className="h-4 w-12 rounded" />
                    <Skeleton className="h-4 w-16 rounded" />
                    <Skeleton className="h-4 flex-1 rounded" />
                    <Skeleton className="h-4 w-20 rounded" />
                    <Skeleton className="h-4 w-20 rounded" />
                    <Skeleton className="h-4 w-16 rounded" />
                  </div>
                ))}
              </div>
            </div>
            </div>
          </div>
        ) : !prepaidLoad.hasSnapshot ? (
          <div className="p-3 sm:p-6">
            <WorkspaceFeedback kind="error" title="Data prepaid gagal dimuat"
              description="Coba lagi untuk memuat data. Tidak ada data yang diubah."
              action={{ label: 'Coba lagi', onClick: () => void fetchPrepaidData(true) }} />
          </div>
        ) : (
          <div ref={pageRef} className="flex-1 overflow-y-auto p-3 sm:p-6">
            {prepaidLoad.phase === 'failed' && (
              <WorkspaceFeedback kind="error" title="Data prepaid gagal diperbarui"
                description="Data terakhir yang berhasil dimuat masih ditampilkan. Coba lagi untuk memeriksa pembaruan."
                action={{ label: 'Coba lagi', onClick: () => void fetchPrepaidData(true) }} className="mb-5" />
            )}
            {prepaidLoad.phase === 'pending' && (
              <WorkspaceFeedback kind="loading" title="Memperbarui data prepaid" className="mb-5" />
            )}

            {/* ── Metric Cards ─────────────────────────────────────── */}
            <div className="mb-5">
              <SwiperCardCarousel
                slideClassName="h-full"
                showPagination={false}
                breakpoints={{
                  0: { slidesPerView: 1, spaceBetween: 12 },
                  640: { slidesPerView: 3, spaceBetween: 16 },
                }}
                items={[
                  { label: 'Total Prepaid Value', value: formatCurrency(totalPrepaidValue), dot: 'bg-red-500', sub: 'Seluruh nilai prepaid aktif' },
                  {
                    label: 'Amortisasi Bulan Ini',
                    value: formatCurrency(amortisasiBulanIni),
                    dot: 'bg-amber-500',
                    sub: `Harus diamortisasi ${new Date().toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}`,
                  },
                  { label: 'Total Saldo', value: formatCurrency(totalSaldo), dot: 'bg-green-500', sub: 'Saldo belum diamortisasi' },
                ].map((m, i) => (
                  <div
                    key={i}
                    data-metric
                    className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 hover:shadow-md transition-all duration-200 group cursor-default"

                  >
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`w-2.5 h-2.5 rounded-full ${m.dot} transition-transform duration-200 group-hover:scale-125`} />
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">{m.label}</p>
                    </div>
                    <h3 className="text-xl font-bold text-slate-800 mt-1 font-mono">{m.value}</h3>
                    <p className="text-[10px] text-slate-400 mt-0.5">{m.sub}</p>
                  </div>
                ))}
              />
            </div>

            {/* ── Filter / Action Bar ───────────────────────────────── */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-3 sm:p-4 mb-5">
              <div className="flex flex-wrap items-center gap-2">
                {/* Search */}
                <div className="relative flex-1 min-w-[160px] sm:min-w-[220px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                  <input
                    type="search"
                    aria-label="Cari prepaid"
                    placeholder="Cari akun, nama, vendor..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="min-h-11 w-full pl-9 pr-4 py-2 border border-gray-200 rounded-lg bg-slate-50 focus:outline-none focus:ring-2 focus:ring-red-400 focus:border-transparent text-xs transition-all"
                  />
                </div>

                {/* Hidden file input */}
                <input ref={importFileRef} type="file" accept=".xlsx,.xls,.xlsb" className="hidden" onChange={handleImportExcel} />

                {/* Buttons */}
                <div className="flex w-full sm:w-auto flex-wrap justify-end gap-2 sm:ml-auto">
                  {[
                    ...(canEdit ? [{ label: importLoading ? 'Mengimpor...' : 'Import Excel', icon: <Upload size={13} aria-hidden="true" />, onClick: () => importFileRef.current?.click(), color: '#dc2626', disabled: importLoading }] : []),
                    { label: 'Laporan Prepaid', icon: <Download size={13} aria-hidden="true" />, onClick: handleDownloadGlobalReport, color: '#dc2626', disabled: false },
                  ].map((btn, i) => (
                    <button key={i}
                      onClick={btn.onClick}
                      disabled={btn.disabled}
                      className="flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:active:scale-100 text-[11px] font-semibold transition-all duration-200 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                      style={{ backgroundColor: btn.color, color: 'white' }}
                    >
                      {btn.icon}
                      <span>{btn.label}</span>
                    </button>
                  ))}

                  {canEdit && selectedIds.size > 0 && (
                    <button
                      onClick={handleDeleteSelected}
                      disabled={deletingSelected}
                      className="flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:active:scale-100 text-[11px] font-semibold transition-all duration-200 active:scale-95 disabled:opacity-60"
                      style={{ backgroundColor: '#b91c1c', color: 'white' }}
                    >
                      <Trash2 size={13} />
                      <span>{deletingSelected ? 'Menghapus...' : `Hapus (${selectedIds.size})`}</span>
                    </button>
                  )}

                  {canEdit && (
                    <button
                      onClick={handleAddNew}
                      className="flex items-center gap-1.5 min-h-11 px-3 py-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:active:scale-100 text-[11px] font-semibold transition-all duration-200 active:scale-95"
                      style={{ backgroundColor: '#dc2626', color: 'white' }}
                    >
                      <Plus size={13} />
                      <span>Tambah Prepaid</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* ── Data Table ────────────────────────────────────────── */}
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden transition-shadow hover:shadow-md">
              <style jsx>{`
                .custom-scrollbar::-webkit-scrollbar { height: 8px; width: 8px; }
                .custom-scrollbar::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 4px; }
                .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
                .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
                .expand-detail { animation: expandIn 0.28s cubic-bezier(0.34,1.56,0.64,1); }
                @media (prefers-reduced-motion: reduce) { .expand-detail { animation: none; } }
                @keyframes expandIn {
                  from { opacity: 0; transform: translateY(-10px) scaleY(0.92); }
                  to   { opacity: 1; transform: translateY(0) scaleY(1); }
                }
              `}</style>

              {/* Table top bar */}
              <div className="px-4 py-3 border-b border-gray-100 bg-gradient-to-r from-slate-50 to-red-50/30 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-1.5">
                    <FileSpreadsheet size={11} className="text-red-500" />
                    <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wide">DATA PREPAID</p>
                  </div>
                  <p className="text-[9px] text-slate-400 mt-0.5">{filteredData.length.toLocaleString('id-ID')} entri ditemukan</p>
                  {columnFilterActive && <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => setColumnFilters({})}>Reset filter kolom</button>}
                </div>
                {filteredData.length > 0 && (
                  <Badge variant="outline" className="text-[9px] text-slate-500 font-mono">{filteredData.length}</Badge>
                )}
              </div>

              <div role="region" aria-label="Tabel data prepaid" tabIndex={0} className="relative overflow-x-auto overflow-y-auto max-w-full custom-scrollbar max-h-[58vh] sm:max-h-[calc(100vh-380px)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-4 bg-gradient-to-r from-white to-transparent md:hidden" />
                <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-4 bg-gradient-to-l from-white to-transparent md:hidden" />
                <table data-sig-native-filter className="w-full text-sm min-w-max" style={{ borderCollapse: 'collapse' }}>
                  <thead style={{ background: 'linear-gradient(90deg,#7f1d1d,#dc2626)', position: 'sticky', top: 0, zIndex: 10 }}>
                    <tr>
                      <th className="px-3 py-3 text-center w-10">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua prepaid yang ditampilkan"
                          className="w-3.5 h-3.5 rounded cursor-pointer accent-white"
                          checked={filteredData.length > 0 && filteredData.every(item => selectedIds.has(item.id))}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds(new Set(filteredData.map(item => item.id)));
                            else setSelectedIds(new Set());
                          }}
                        />
                      </th>
                      {[
                        'Company', 'No PO', 'Assignment/Order', 'Cost Center',
                        'Kd Akun Prepaid', 'Kd Akun Biaya', 'Deskripsi', 'Header Text', 'Klasifikasi',
                        'Amount', 'Start', 'Finish', 'Periode',
                        'Total Amortisasi', 'Saldo', 'Aksi'
                      ].map(h => (
                        <th key={h} className={`px-3 py-3 whitespace-nowrap ${
                          ['No PO','Assignment/Order','Cost Center','Deskripsi','Header Text','Klasifikasi','Start','Finish','Periode'].includes(h)
                            ? 'hidden md:table-cell'
                            : ''
                        }`}
                          style={{
                            textAlign: ['Amount','Total Prepaid','Total Amortisasi','Saldo'].includes(h) ? 'right'
                              : ['Aksi','Start','Finish','Periode'].includes(h) ? 'center' : 'left',
                            color: '#fecaca', fontSize: 9, fontWeight: 600,
                            textTransform: 'uppercase', letterSpacing: 0.5,
                          }}>
                          {h === 'Aksi' ? h : <TableColumnFilter label={h} value={columnFilters[h] ?? ''} onChange={value => setColumnFilters(prev => { const next = { ...prev }; if (value) next[h] = value; else delete next[h]; return next; })} />}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody  className="divide-y divide-gray-100">
                    {filteredData.map((item, idx) => {
                      const startDate = new Date(item.startDate);
                      const finishDate = new Date(startDate);
                      finishDate.setMonth(finishDate.getMonth() + item.period - 1);
                      const totalAmortisasi = item.totalAmortisasi ?? (item.totalAmount - item.remaining);
                      const saldo = item.totalAmount - totalAmortisasi;
                      const isExpanded = expandedRows.has(item.id);
                      const periodes = periodesCache[item.id] ?? [];
                      const isPeriodeLoading = periodesLoading.has(item.id);
                      const today = new Date();
                      const todayFirst = new Date(today.getFullYear(), today.getMonth(), 1);
                      const periodScope = `period:${item.id}`;
                      const visiblePeriodes = periodes.filter(p => matchesColumnFilters(detailFilters[periodScope] ?? {}, column => {
                        const parts = p.bulan.split(' ');
                        const isPast = new Date(parseInt(parts[1]), BULAN_MAP[parts[0]] ?? 0, 1) <= todayFirst;
                        const amount = item.pembagianType === 'otomatis' ? (isPast ? p.amountPrepaid : 0) : p.amountPrepaid;
                        switch (column) {
                          case 'Periode': return p.periodeKe;
                          case 'Bulan': return p.bulan;
                          case 'Amortisasi': return [formatCurrency(amount), String(amount)];
                          case 'Status': return item.pembagianType === 'otomatis' ? (isPast ? 'Teramortisasi' : 'Belum') : (p.amountPrepaid > 0 ? 'Diisi' : 'Belum');
                          default: return '';
                        }
                      }));
                      // Kode akun 1812xxxx adalah sisi kredit — tampilkan sebagai negatif
                      const sign = item.kdAkr?.startsWith('1812') ? -1 : 1;

                      return (
                        <React.Fragment key={item.id}>
                          <tr className={`data-row transition-colors duration-100 ${idx % 2 === 0 ? 'bg-white hover:bg-red-50/20' : 'bg-slate-50/50 hover:bg-red-50/30'}`}>
                            <td className="px-3 py-2.5 text-center">
                              <input type="checkbox" className="w-3.5 h-3.5 rounded cursor-pointer accent-red-600"
                                aria-label={`Pilih prepaid ${item.kdAkr}`}
                                checked={selectedIds.has(item.id)}
                                onChange={(e) => {
                                  setSelectedIds(prev => {
                                    const n = new Set(prev);
                                    e.target.checked ? n.add(item.id) : n.delete(item.id);
                                    return n;
                                  });
                                }} />
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap text-xs">{item.companyCode || '-'}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-slate-700 whitespace-nowrap text-xs">{item.noPo || '-'}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-slate-700 text-xs max-w-[140px] truncate" title={item.alokasi}>{item.alokasi}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-slate-700 whitespace-nowrap text-xs">{item.costCenter || ''}</td>
                            <td className="px-3 py-2.5 whitespace-nowrap text-xs">
                              <span className="font-mono font-semibold text-red-700 bg-red-50 px-1.5 py-0.5 rounded">{item.kdAkr}</span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 text-xs">{item.namaAkun}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-slate-500 text-xs max-w-[120px] truncate" title={item.deskripsi || ''}>{item.deskripsi || '-'}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-slate-500 text-xs max-w-[120px] truncate" title={item.headerText || ''}>{item.headerText || '-'}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-xs">
                              {item.klasifikasi
                                ? <Badge variant="outline" className="text-[8px] px-1.5 py-0 h-4 text-slate-500 border-slate-200">{item.klasifikasi}</Badge>
                                : <span className="text-slate-300 text-xs">—</span>}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-xs text-slate-800 whitespace-nowrap font-mono"
                              style={{ color: sign === -1 ? '#dc2626' : undefined }}>
                              {formatCurrency(Math.abs(item.totalAmount) * sign)}
                            </td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-center text-xs text-slate-600 whitespace-nowrap">{startDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-center text-xs text-slate-600 whitespace-nowrap">{finishDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
                            <td className="hidden md:table-cell px-3 py-2.5 text-center text-xs text-slate-700">{item.period} {item.periodUnit}</td>
                            <td className="px-3 py-2.5 text-right font-semibold text-xs text-slate-800 whitespace-nowrap font-mono">{formatCurrency(totalAmortisasi * sign)}</td>
                            <td className="px-3 py-2.5 text-right font-semibold text-xs whitespace-nowrap font-mono"
                              style={{ color: saldo * sign > 0 ? '#16a34a' : saldo * sign < 0 ? '#dc2626' : '#64748b' }}>
                              {formatCurrency(saldo * sign)}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              <div className="flex items-center justify-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => toggleRow(item.id)}
                                  className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-slate-100 text-slate-600 focus-visible:ring-2 focus-visible:ring-ring"
                                  aria-label={`Detail periode ${item.kdAkr}`}
                                  aria-expanded={isExpanded}
                                  aria-controls={isExpanded ? `prepaid-periode-${item.id}` : undefined}
                                >
                                  {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                </button>
                                {canEdit && (
                                  <>
                                    <button onClick={() => handleEdit(item)}
                                      className="p-1.5 rounded-lg transition-all duration-200 hover:bg-blue-50 text-blue-500 active:scale-90"
                                      title="Edit"
                                      onMouseEnter={e => gsap.to(e.currentTarget, { scale: 1.18, duration: 0.15 })}
                                      onMouseLeave={e => gsap.to(e.currentTarget, { scale: 1,    duration: 0.15 })}>
                                      <Edit size={13} />
                                    </button>
                                    <button onClick={() => handleDelete(item.id)}
                                      className="p-1.5 rounded-lg transition-all duration-200 hover:bg-red-50 text-red-500 active:scale-90"
                                      title="Hapus"
                                      onMouseEnter={e => gsap.to(e.currentTarget, { scale: 1.18, duration: 0.15 })}
                                      onMouseLeave={e => gsap.to(e.currentTarget, { scale: 1,    duration: 0.15 })}>
                                      <Trash2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* ── Mobile Summary Row (for hidden columns) ───── */}
                          <tr className="md:hidden bg-slate-50/70">
                            <td colSpan={18} className="px-3 py-2 border-b border-gray-100">
                              <div className="grid grid-cols-1 gap-1 text-[10px] text-slate-600">
                                <p><span className="font-semibold text-slate-500">No PO:</span> {item.noPo || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Assignment/Order:</span> {item.alokasi || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Cost Center:</span> {item.costCenter || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Deskripsi:</span> {item.deskripsi || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Header Text:</span> {item.headerText || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Klasifikasi:</span> {item.klasifikasi || '-'}</p>
                                <p><span className="font-semibold text-slate-500">Periode:</span> {item.period} {item.periodUnit}</p>
                                <p>
                                  <span className="font-semibold text-slate-500">Tanggal:</span>{' '}
                                  {startDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                                  {' - '}
                                  {finishDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                                </p>
                              </div>
                            </td>
                          </tr>

                          {/* ── Expanded Detail Row ─────────────────── */}
                          {isExpanded && (
                            <tr>
                              <td colSpan={18} className="px-0 py-0 bg-gradient-to-r from-red-50/80 to-slate-50 border-b border-red-100">
                                <div id={`prepaid-periode-${item.id}`} className="expand-detail px-3 sm:px-6 pt-3 pb-4">
                                  <div className="flex items-center gap-2 mb-3">
                                    <span className="w-1 h-4 rounded-full bg-red-500 inline-block" />
                                    <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wider">Detail Amortisasi — {item.kdAkr}</p>
                                    {Object.hasOwn(periodesCache, item.id) && <Badge variant="outline">{periodes.length} periode</Badge>}
                                  </div>
                                  {isPeriodeLoading ? (
                                    <WorkspaceFeedback kind="loading" title="Memuat detail periode" />
                                  ) : periodesFailed.has(item.id) ? (
                                    <WorkspaceFeedback kind="error" title="Detail periode gagal dimuat"
                                      description="Coba lagi untuk melihat jadwal amortisasi prepaid ini."
                                      action={{ label: 'Coba lagi', onClick: () => void loadPeriodes(item.id) }} />
                                  ) : periodes.length === 0 ? (
                                    <WorkspaceFeedback kind="empty" title="Belum ada jadwal amortisasi" />
                                  ) : (
                                  <div className="overflow-x-auto custom-scrollbar rounded-lg border border-red-100">
                                    <table data-sig-native-filter className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
                                      <thead>
                                        <tr style={{ background: 'linear-gradient(90deg,#450a0a,#991b1b)' }}>
                                          {[
                                            'Periode', 'Bulan', 'Amortisasi', 'Status', 'Jurnal SAP', 'Rincian CC',
                                            ...(item.pembagianType === 'manual' && canEdit ? ['Aksi'] : [])
                                          ].map(h => (
                                            <th key={h} className="px-3 py-2 whitespace-nowrap"
                                              style={{
                                                textAlign: h === 'Amortisasi' ? 'right' : 'center',
                                                color: '#fca5a5', fontSize: 9, fontWeight: 600,
                                                textTransform: 'uppercase', letterSpacing: 0.4,
                                              }}>
                                              {['Aksi', 'Jurnal SAP', 'Rincian CC'].includes(h) ? h : renderDetailFilter(periodScope, h)}
                                            </th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {visiblePeriodes.length === 0 && <tr><td colSpan={item.pembagianType === 'manual' && canEdit ? 7 : 6} className="p-4 text-center text-slate-500">Tidak ada periode sesuai filter</td></tr>}
                                        {visiblePeriodes.map((p) => {
                                          const parts = p.bulan.split(' ');
                                          const pm = BULAN_MAP[parts[0]] ?? 0;
                                          const py = parseInt(parts[1]);
                                          const periodeDate = new Date(py, pm, 1);
                                          const isPast = periodeDate <= todayFirst;
                                          const displayAmount = item.pembagianType === 'otomatis'
                                            ? (isPast ? p.amountPrepaid : 0)
                                            : p.amountPrepaid;
                                          const isEditing = editingPeriode?.periodeId === p.id;

                                          return (
                                            <React.Fragment key={p.id}>
                                            <tr
                                              className={`transition-colors duration-100 ${!isPast && item.pembagianType === 'otomatis' ? 'bg-slate-50/60 text-slate-400' : 'bg-white hover:bg-red-50/30 text-slate-700'}`}
                                              style={{ borderBottom: p.costcenters && p.costcenters.length > 0 ? 'none' : '1px solid #fee2e2' }}>
                                              <td className="px-3 py-2 text-center text-xs">{p.periodeKe}</td>
                                              <td className="px-3 py-2 text-center whitespace-nowrap text-xs font-medium">{p.bulan}</td>
                                              <td className="px-3 py-2 text-right font-semibold text-xs font-mono">
                                                {item.pembagianType === 'manual' && isEditing ? (
                                                  <input type="number"
                                                    className="border border-red-300 rounded px-2 py-1 text-xs w-40 text-right focus:outline-none focus:ring-2 focus:ring-red-500"
                                                    value={editingPeriode!.amount}
                                                    onChange={(e) => setEditingPeriode(prev => prev ? { ...prev, amount: e.target.value } : null)}
                                                    onKeyDown={(e) => {
                                                      if (e.key === 'Enter') handleSavePeriodeAmount(p.id, parseFloat(editingPeriode!.amount) || 0, item.id);
                                                      if (e.key === 'Escape') setEditingPeriode(null);
                                                    }}
                                                    autoFocus />
                                                ) : formatCurrency(displayAmount)}
                                              </td>
                                              <td className="px-3 py-2 text-center whitespace-nowrap">
                                                {item.pembagianType === 'otomatis' ? (
                                                  isPast
                                                    ? <span className="inline-flex items-center gap-1 text-[9px] font-bold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full"><CheckCircle size={9} /> Teramortisasi</span>
                                                    : <span className="inline-flex items-center gap-1 text-[9px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full"><Clock size={9} /> Belum</span>
                                                ) : (
                                                  p.amountPrepaid > 0
                                                    ? <span className="inline-flex items-center gap-1 text-[9px] font-bold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full"><CheckCircle size={9} /> Diisi</span>
                                                    : <span className="inline-flex items-center gap-1 text-[9px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full"><Clock size={9} /> Belum</span>
                                                )}
                                              </td>
                                              <td className="px-3 py-2 text-center whitespace-nowrap">
                                                {displayAmount !== 0 ? (
                                                  <div className="flex items-center justify-center gap-1">
                                                    <button onClick={() => handleDownloadJurnalSAPPeriode(item, p, displayAmount)}
                                                      className="inline-flex items-center gap-1 text-[9px] font-semibold px-2 py-1 bg-green-600 hover:bg-green-700 text-white rounded transition-colors active:scale-90"
                                                      onMouseEnter={ev => gsap.to(ev.currentTarget, { scale: 1.08, duration: 0.13 })}
                                                      onMouseLeave={ev => gsap.to(ev.currentTarget, { scale: 1, duration: 0.13 })}>
                                                      <Download size={9} /> XLS
                                                    </button>
                                                    <button onClick={() => handleDownloadJurnalSAPTxtPeriode(item, p, displayAmount)}
                                                      className="inline-flex items-center gap-1 text-[9px] font-semibold px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors active:scale-90"
                                                      onMouseEnter={ev => gsap.to(ev.currentTarget, { scale: 1.08, duration: 0.13 })}
                                                      onMouseLeave={ev => gsap.to(ev.currentTarget, { scale: 1, duration: 0.13 })}>
                                                      <Download size={9} /> TXT
                                                    </button>
                                                  </div>
                                                ) : <span className="text-slate-300 text-xs">—</span>}
                                              </td>
                                              <td className="px-3 py-2 text-center">
                                                <button
                                                  onClick={() => handleOpenCcModal(item, p)}
                                                  className="inline-flex items-center gap-1 text-[9px] font-semibold px-2 py-1 bg-amber-500 hover:bg-amber-600 text-white rounded transition-colors"
                                                >
                                                  Rincian
                                                </button>
                                              </td>
                                              {item.pembagianType === 'manual' && canEdit && (
                                                <td className="px-3 py-2 text-center">
                                                  {isEditing ? (
                                                    <div className="flex items-center gap-1 justify-center">
                                                      <button
                                                        onClick={() => handleSavePeriodeAmount(p.id, parseFloat(editingPeriode!.amount) || 0, item.id)}
                                                        disabled={savingPeriode}
                                                        className="text-[10px] px-2.5 py-1 bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50 transition-colors active:scale-95 font-semibold">
                                                        {savingPeriode ? '...' : 'Simpan'}
                                                      </button>
                                                      <button
                                                        onClick={() => setEditingPeriode(null)}
                                                        className="text-[10px] px-2.5 py-1 bg-white border border-gray-200 text-slate-600 rounded hover:bg-gray-50 transition-colors active:scale-95">
                                                        Batal
                                                      </button>
                                                    </div>
                                                  ) : (
                                                    <button
                                                      onClick={() => setEditingPeriode({ prepaidId: item.id, periodeId: p.id, amount: p.amountPrepaid.toString() })}
                                                      className="text-[10px] px-2.5 py-1 bg-white border border-gray-200 text-slate-600 rounded hover:bg-slate-50 transition-colors active:scale-95 font-medium">
                                                      Input
                                                    </button>
                                                  )}
                                                </td>
                                              )}
                                            </tr>
                                            {/* Sub-rows: cost center rincian */}
                                            {p.costcenters && p.costcenters.length > 0 && p.costcenters.map((cc, cci) => (
                                              <tr key={`cc-${cc.id}`}
                                                style={{ backgroundColor: '#f8faff', borderBottom: cci === p.costcenters!.length - 1 ? '1px solid #fee2e2' : '1px solid #eef2ff' }}>
                                                <td className="px-3 py-1 text-center text-[10px] text-slate-300">↳</td>
                                                <td className="px-3 py-1 text-center text-[10px] text-slate-400 italic">{cc.costCenter || '—'}</td>
                                                <td className="px-3 py-1 text-right text-[10px] font-mono text-slate-600">{formatCurrency(cc.amount)}</td>
                                                <td className="px-3 py-1 text-center">
                                                  <span className="text-[9px] text-slate-400 font-mono">{cc.kdAkunBiaya || '—'}</span>
                                                </td>
                                                <td colSpan={item.pembagianType === 'manual' && canEdit ? 3 : 2} />
                                              </tr>
                                            ))}
                                            </React.Fragment>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="px-4 py-2 text-[10px] text-slate-500 border-t border-gray-100 md:hidden">Geser tabel ke kiri/kanan untuk melihat semua kolom.</p>

              {filteredData.length === 0 && (
                <WorkspaceFeedback kind="empty" className="m-4"
                  title={prepaidData.length ? 'Tidak ada prepaid yang cocok dengan filter' : 'Belum ada data prepaid'}
                  description={prepaidData.length ? 'Ubah pencarian atau hapus filter untuk melihat data.' : undefined}
                  action={prepaidData.length ? { label: 'Hapus filter', onClick: () => {
                    setSearchTerm(''); setDebouncedSearch(''); setColumnFilters({});
                  } } : undefined} />
              )}
            </div>
          </div>
        )}
        {/* Modal Rincian Prepaid per Cost Center */}
        {showCcModal && ccModalPeriode && ccModalPrepaid && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-hidden flex flex-col">
              {/* Header */}
              <div className="bg-gradient-to-r from-amber-500 to-amber-600 px-6 py-4 flex items-center justify-between flex-shrink-0">
                <div>
                  <h2 className="text-lg font-bold text-white">Rincian Prepaid per Cost Center</h2>
                  <p className="text-sm text-amber-100 mt-0.5">{ccModalPeriode.bulan} — Periode {ccModalPeriode.periodeKe} — {ccModalPrepaid.deskripsi}</p>
                </div>
                <button onClick={() => { setShowCcModal(false); setCcData([]); setEditingCcId(null); }} className="text-white hover:bg-white/20 rounded-full p-1 transition-colors">
                  <span className="text-xl font-bold">×</span>
                </button>
              </div>

              {/* Body */}
              <div className="overflow-y-auto p-3 sm:p-5 bg-gray-50 flex-1">
                {/* Summary */}
                <div className="bg-white rounded-lg border border-gray-200 p-4 mb-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-center">
                  <div>
                    <p className="text-xs text-gray-500 mb-1">Total Amount Periode Ini</p>
                    <p className="text-lg font-bold text-amber-700">{formatCurrency(ccModalPeriode.amountPrepaid)}</p>
                    <p className="text-xs text-gray-400">otomatis dari sum rincian</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 mb-1">Jumlah Rincian</p>
                    <p className="text-lg font-bold text-gray-800">{ccData.length} entri</p>
                  </div>
                </div>

                {/* Form */}
                {canEdit && (
                <form onSubmit={handleCcSubmit} className="bg-white rounded-lg border border-gray-200 p-5 mb-5">
                  <h3 className="text-sm font-semibold text-gray-700 mb-4">{editingCcId ? 'Edit Rincian' : 'Tambah Rincian'}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Amount <span className="text-red-500">*</span></label>
                      <input type="number" name="amount" value={ccForm.amount} onChange={handleCcInputChange} required
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                        placeholder="Masukkan amount" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Cost Center</label>
                      <input type="text" name="costCenter" value={ccForm.costCenter} onChange={handleCcInputChange}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                        placeholder="Masukkan cost center" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Kode Akun Biaya</label>
                      <input type="text" name="kdAkunBiaya" value={ccForm.kdAkunBiaya} onChange={handleCcInputChange}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                        placeholder="Masukkan kode akun biaya" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Header Text (bktxt)</label>
                      <input type="text" name="headerText" value={ccForm.headerText} onChange={handleCcInputChange}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                        placeholder="Document header text" />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Line Text (sgtxt)</label>
                      <input type="text" name="lineText" value={ccForm.lineText} onChange={handleCcInputChange}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-amber-400"
                        placeholder="Line text" />
                    </div>
                  </div>
                  <div className="flex gap-2 mt-4">
                    <button type="submit" disabled={submittingCc}
                      className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50">
                      {submittingCc ? 'Menyimpan...' : 'Simpan Rincian'}
                    </button>
                    {editingCcId && (
                      <button type="button" onClick={() => { setEditingCcId(null); setCcForm({ amount: '', costCenter: ccModalPrepaid.costCenter || '', kdAkunBiaya: ccModalPrepaid.namaAkun || '', headerText: ccModalPrepaid.headerText || '', lineText: '' }); }}
                        className="px-5 py-2 border border-gray-300 text-gray-600 text-sm rounded-lg hover:bg-gray-50 transition-colors">Batal</button>
                    )}
                  </div>
                </form>
                )}

                {/* Daftar Rincian */}
                <div className="bg-white rounded-lg border border-gray-200 overflow-hidden" onClick={() => openCcGroupDropdown && setOpenCcGroupDropdown(null)}>
                  <div className="px-5 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-gray-700">Daftar Rincian {ccData.length > 0 && <span className="text-xs text-gray-400 font-normal ml-1">({ccData.length} data)</span>}</h3>
                  </div>
                  {loadingCcData ? (
                    <div className="p-6 text-center text-xs text-gray-400">Memuat rincian...</div>
                  ) : ccData.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-400">Belum ada rincian untuk periode ini</div>
                  ) : (() => {
                    const grouped = ccData.reduce((acc, entry) => {
                      const key = entry.kdAkunBiaya || '-';
                      if (!acc[key]) acc[key] = [];
                      acc[key].push(entry);
                      return acc;
                    }, {} as Record<string, PrepaidPeriodeCostCenter[]>);
                    return (
                      <div>
                        {Object.entries(grouped).map(([kdAkunBiaya, groupItems]) => {
                          const scope = `cc:${kdAkunBiaya}`;
                          const items = groupItems.filter(entry => matchesColumnFilters(detailFilters[scope] ?? {}, column => {
                            switch (column) {
                              case 'Amount': return [formatCurrency(entry.amount), String(entry.amount)];
                              case 'Cost Center': return entry.costCenter;
                              case 'Header Text': return entry.headerText;
                              case 'Line Text': return entry.lineText;
                              default: return '';
                            }
                          }));
                          const totalGroup = items.reduce((s, e) => s + e.amount, 0);
                          return (
                            <div key={kdAkunBiaya} className="mb-3 border border-gray-100 rounded-lg overflow-hidden mx-3 my-3">
                              {/* Group header */}
                              <div className="bg-gradient-to-r from-amber-50 to-amber-100 px-4 py-2.5 flex items-center justify-between">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-amber-700">Kode Akun Biaya:</span>
                                    <span className="font-mono font-bold text-sm text-amber-900">{kdAkunBiaya}</span>
                                    <span className="text-xs text-amber-600">({items.length} entri)</span>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3">
                                  {/* Download Jurnal dropdown */}
                                  <div className="relative">
                                    <button disabled={items.length === 0}
                                      onClick={(e) => { e.stopPropagation(); setOpenCcGroupDropdown(openCcGroupDropdown === kdAkunBiaya ? null : kdAkunBiaya); }}
                                      className="text-xs bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded transition-colors flex items-center gap-1 shadow-sm"
                                    >
                                      <Download size={13} />
                                      <span className="font-medium">Download Jurnal</span>
                                      <ChevronDown size={11} />
                                    </button>
                                    {openCcGroupDropdown === kdAkunBiaya && (
                                      <div className="absolute right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-10 overflow-hidden min-w-[120px]">
                                        <button
                                          onClick={(e) => { e.stopPropagation(); handleDownloadJurnalCcGroupXls(items, kdAkunBiaya); setOpenCcGroupDropdown(null); }}
                                          className="w-full text-left px-4 py-2.5 text-xs hover:bg-green-50 text-green-700 font-medium flex items-center gap-2">
                                          <Download size={12} /> XLS (Excel)
                                        </button>
                                        <button
                                          onClick={(e) => { e.stopPropagation(); handleDownloadJurnalCcGroupTxt(items, kdAkunBiaya); setOpenCcGroupDropdown(null); }}
                                          className="w-full text-left px-4 py-2.5 text-xs hover:bg-blue-50 text-blue-700 font-medium flex items-center gap-2 border-t border-gray-100">
                                          <Download size={12} /> TXT
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <span className="text-base font-bold text-amber-900">{formatCurrency(totalGroup)}</span>
                                </div>
                              </div>
                              {/* Entries table */}
                              <div className="overflow-x-auto">
                              <table data-sig-native-filter className="w-full text-xs min-w-[640px]">
                                <thead>
                                  <tr className="bg-gray-50 border-b border-gray-200">
                                    <th className="px-4 py-2 text-right text-gray-600 font-semibold">{renderDetailFilter(scope, 'Amount')}</th>
                                    <th className="px-4 py-2 text-left text-gray-600 font-semibold">{renderDetailFilter(scope, 'Cost Center')}</th>
                                    <th className="px-4 py-2 text-left text-gray-600 font-semibold">{renderDetailFilter(scope, 'Header Text')}</th>
                                    <th className="px-4 py-2 text-left text-gray-600 font-semibold">{renderDetailFilter(scope, 'Line Text')}</th>
                                    <th className="px-4 py-2 text-center text-gray-600 font-semibold">Aksi</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {items.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-slate-500">Tidak ada rincian sesuai filter</td></tr>}
                                  {items.map((entry) => (
                                    <tr key={entry.id} className="border-b border-gray-100 hover:bg-amber-50/30">
                                      <td className="px-4 py-2 text-right font-mono font-semibold text-amber-900">{formatCurrency(entry.amount)}</td>
                                      <td className="px-4 py-2">{entry.costCenter || '—'}</td>
                                      <td className="px-4 py-2">{entry.headerText || '—'}</td>
                                      <td className="px-4 py-2">{entry.lineText || '—'}</td>
                                      <td className="px-4 py-2 text-center">
                                        <div className="flex items-center justify-center gap-1">
                                          {canEdit && (
                                          <button onClick={() => { setEditingCcId(entry.id); setCcForm({ amount: entry.amount.toString(), costCenter: entry.costCenter || '', kdAkunBiaya: entry.kdAkunBiaya || '', headerText: entry.headerText || '', lineText: entry.lineText || '' }); }}
                                            className="p-1 text-amber-600 hover:text-amber-800 hover:bg-amber-50 rounded transition-colors">
                                            <Edit size={14} />
                                          </button>
                                          )}
                                          {canEdit && (
                                          <button onClick={() => handleDeleteCc(entry.id)}
                                            className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors">
                                            <Trash2 size={14} />
                                          </button>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Footer */}
              <div className="bg-white px-6 py-4 border-t border-gray-200 flex justify-end flex-shrink-0">
                <button onClick={() => { setShowCcModal(false); setCcData([]); setEditingCcId(null); }}
                  className="px-5 py-2 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50 transition-colors">Tutup</button>
              </div>
            </div>
          </div>
        )}

        {/* Prepaid Form */}
        <PrepaidForm
          isOpen={isFormOpen}
          onClose={() => {
            setIsFormOpen(false);
            setEditData(null);
            setEditMode('create');
          }}
          onSuccess={() => {
            // If editing, bust the periodes cache so the expand row re-fetches fresh data
            if (editMode === 'edit' && editData) {
              setPeriodesCache(prev => {
                const next = { ...prev };
                delete next[editData.id];
                return next;
              });
            }
            fetchPrepaidData(true);
          }}
          mode={editMode}
          editData={editData}
        />

        {/* ── Processing Overlay ────────────────────────────────────── */}
        {(submitting || importLoading) && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl px-10 py-8 shadow-2xl flex flex-col items-center gap-4 max-w-xs mx-4 border border-red-100">
              <div className="relative w-16 h-16">
                <div className="absolute inset-0 rounded-full border-4 border-red-100" />
                <div className="absolute inset-0 rounded-full border-4 border-t-red-600 border-r-red-300 border-b-transparent border-l-transparent animate-spin" />
                <FileSpreadsheet className="absolute inset-0 m-auto w-7 h-7 text-red-600" />
              </div>
              <div className="text-center">
                <p className="text-base font-bold text-slate-800">
                  {importLoading ? 'Mengimpor data...' : 'Memproses data...'}
                </p>
                <p className="text-xs text-slate-500 mt-1">Mohon tunggu sebentar</p>
              </div>
              <div className="flex gap-1.5">
                {[0, 1, 2].map(i => (
                  <div key={i} className="w-2 h-2 rounded-full bg-red-500 animate-bounce"
                    style={{ animationDelay: `${i * 0.15}s` }} />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── Custom Confirm Dialog ──────────────────────────────────── */}
        {confirmDialog && (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[60]"
            onClick={() => setConfirmDialog(null)}>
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
    </div>
  );
}


