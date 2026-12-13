'use client';

import { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { TrendingUp, TrendingDown, CheckCircle, DollarSign, FileText, Package, CreditCard, Clock, BarChart2, Minus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { Card, CardContent, CardHeader, CardTitle } from './components/ui/card';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { WorkspaceFeedback } from './components/ui/workspace-feedback';
import { DashboardWorkPriorities } from './components/dashboard/work-priorities';
import { Separator } from './components/ui/separator';
import { cn } from '@/lib/utils';
import RekonsiliasiCard from './components/RekonsiliasiCard';
import SimpleBarChart from './components/SimpleBarChart';
import DonutChart from './components/DonutChart';
import StatusCard from './components/StatusCard';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';

const Sidebar = dynamic(() => import('./components/Sidebar'), { ssr: false });
const Header  = dynamic(() => import('./components/Header'),  { ssr: false });

/* ── Pure helpers (outside component — no re-creation on render) ── */
const MONTHS_ID = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
function periodeToLabel(p: string): string {
  const [yr, mo] = p.split('.');
  const m = parseInt(mo) - 1;
  return `${MONTHS_ID[m] ?? mo} ${yr}`;
}
function formatCurrency(amount: number): string {
  const a = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (a >= 1_000_000_000_000) return `Rp ${sign}${(a / 1_000_000_000_000).toFixed(1).replace('.', ',')} T`;
  if (a >= 1_000_000_000)     return `Rp ${sign}${(a / 1_000_000_000).toFixed(1).replace('.', ',')} M`;
  if (a >= 1_000_000)         return `Rp ${sign}${Math.round(a / 1_000_000).toLocaleString('id-ID')} JT`;
  if (a >= 1_000)             return `Rp ${sign}${Math.round(a / 1_000).toLocaleString('id-ID')} RB`;
  return `Rp ${sign}${Math.round(a).toLocaleString('id-ID')}`;
}
function fmtCompact(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1_000_000_000) return sign + (a / 1_000_000_000).toFixed(1).replace('.',',') + ' M';
  if (a >= 1_000_000)     return sign + Math.round(a / 1_000_000).toLocaleString('id-ID') + ' JT';
  if (a >= 1_000)         return sign + Math.round(a / 1_000).toLocaleString('id-ID') + ' RB';
  return sign + Math.round(a).toLocaleString('id-ID');
}

interface DashboardSummary {
  material: {
    summary: Array<{ label: string; value: number; amount: number; countSelisih: number; countClear: number }>;
    byType: Array<{ label: string; value: number }>;
    total: number;
  };
  prepaid: {
    status: { active: number; cleared: number; pending: number };
    financial: { total: number; cleared: number; remaining: number };
    topPrepaidByAmount: Array<{ label: string; value: number }>;
    topByKlasifikasi: Array<{ label: string; value: number }>;
    total: number;
  };
  accrual: {
    status: { active: number; cleared: number; pending: number };
    financial: { total: number; realized: number; remaining: number };
    topVendors: Array<{ label: string; value: number }>;
    topByKlasifikasi: Array<{ label: string; value: number }>;
    total: number;
  };
  fluktuasi: {
    total: number;
    netAmount: number;
    momChange: number;
    momPct: number;
    topByKlasifikasi: Array<{ label: string; value: number }>;
    last6Periodes: Array<{ periode: string; value: number }>;
  };
}

function DashboardMetric({ title, value, icon: Icon }: { title: string; value: string; icon: typeof TrendingUp }) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-xl border bg-card px-4 py-3 text-card-foreground">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
      <div className="min-w-0">
        <dt className="text-sm font-medium text-muted-foreground">{title}</dt>
        <dd className="break-words text-xl font-semibold tabular-nums">{value}</dd>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [requestState, setRequestState] = useState<'pending' | 'ready' | 'failed' | 'session' | 'forbidden'>('pending');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const fetchDashboardSummary = useCallback(async () => {
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    setRequestState('pending');

    try {
      const res = await fetch('/api/dashboard/summary', { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.status === 401 || res.status === 403) {
        // Never retain an earlier snapshot once the session is no longer authorized.
        setSummary(null);
        setUpdatedAt(null);
        setRequestState(res.status === 401 ? 'session' : 'forbidden');
        return;
      }
      if (!res.ok) throw new Error('Dashboard read failed');
      const data: DashboardSummary = await res.json();
      if (controller.signal.aborted) return;
      setSummary(data);
      setUpdatedAt(new Date());
      setRequestState('ready');
    } catch {
      if (!controller.signal.aborted) setRequestState('failed');
    }
  }, []);

  useEffect(() => {
    void fetchDashboardSummary();
    return () => {
      activeRead.current?.abort();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [fetchDashboardSummary]);

  // Preserve the existing debounced realtime refresh and server-side cache.
  useRealtimeUpdates(['accrual', 'prepaid', 'material', 'fluktuasi'], () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void fetchDashboardSummary(), 300);
  });

  const hasRecords = !!(summary && (summary.accrual.total || summary.prepaid.total || summary.material.total || summary.fluktuasi.total));

  const materialChartData = useMemo(() => {
    if (!summary) return [];
    return summary.material.summary.slice(0, 5).map(item => ({
      label: item.label,
      value: item.value,
      countSelisih: item.countSelisih,
      countClear: item.countClear,
    }));
  }, [summary]);

  const prepaidDonutData = useMemo(() => {
    if (!summary) return [];
    return [
      { label: 'Active',  value: summary.prepaid.status.active,  color: '#2563eb' },
      { label: 'Cleared', value: summary.prepaid.status.cleared, color: '#059669' },
      { label: 'Pending', value: summary.prepaid.status.pending, color: '#f59e0b' },
    ];
  }, [summary]);

  const accrualDonutData = useMemo(() => {
    if (!summary) return [];
    return [
      { label: 'Active',  value: summary.accrual.status.active,  color: '#dc2626' },
      { label: 'Cleared', value: summary.accrual.status.cleared, color: '#059669' },
      { label: 'Pending', value: summary.accrual.status.pending, color: '#f59e0b' },
    ];
  }, [summary]);

  const topAccrualByKlasifikasiData = useMemo(() => {
    if (!summary) return [];
    return summary.accrual.topByKlasifikasi.map(v => ({ label: v.label, value: v.value }));
  }, [summary]);

  const topPrepaidByKlasifikasiData = useMemo(() => {
    if (!summary) return [];
    return summary.prepaid.topByKlasifikasi.map(v => ({ label: v.label, value: v.value }));
  }, [summary]);

  const fluktuasiByKlasifikasiData = useMemo(() => {
    if (!summary) return [];
    return summary.fluktuasi.topByKlasifikasi.map(v => ({ label: v.label, value: v.value }));
  }, [summary]);

  return (
    <div className="flex min-h-screen bg-background overflow-x-hidden">
      {/* Mobile Sidebar Overlay */}
      {isMobileSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 transform motion-safe:transition-transform motion-safe:duration-300 ease-in-out ${
        isMobileSidebarOpen ? 'translate-x-0' : 'invisible -translate-x-full lg:visible lg:translate-x-0'
      }`}>
        <Sidebar isOpen={isMobileSidebarOpen} onClose={() => setIsMobileSidebarOpen(false)} />
      </div>

      {/* Main Content */}
      <div className="flex-1 bg-background lg:ml-64 min-w-0 overflow-x-hidden">
        <Header
          title="Dashboard"
          onMenuClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
          subtitle="Ringkasan operasional dan tindak lanjut"
        />

        <main className="p-4 sm:p-6 md:p-8 space-y-6 min-w-0 max-w-full">
          <DashboardWorkPriorities snapshot={summary} />
          <section aria-labelledby="dashboard-overview-title" className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="dashboard-overview-title" className="text-lg font-semibold">Ringkasan operasional</h2>
                {updatedAt && <p className="text-sm text-muted-foreground">Terakhir diterima {updatedAt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false })} (waktu perangkat).</p>}
              </div>
              {summary && (
                <Button type="button" variant="outline" className="min-h-11" disabled={requestState === 'pending'} onClick={() => void fetchDashboardSummary()}>
                  {requestState === 'pending' ? 'Memperbarui…' : 'Muat ulang'}
                </Button>
              )}
            </div>
            {requestState === 'pending' && !summary && (
              <WorkspaceFeedback kind="loading" title="Memuat ringkasan dashboard" />
            )}
            {requestState === 'pending' && summary && <p role="status" className="text-sm text-muted-foreground">Memperbarui ringkasan. Data sebelumnya tetap tersedia.</p>}
            {requestState === 'failed' && (
              <WorkspaceFeedback
                kind="error"
                title="Ringkasan belum berhasil dimuat"
                description={summary ? 'Angka yang tampil berasal dari pemuatan terakhir dan mungkin sudah berubah.' : 'Belum ada angka yang bisa ditampilkan.'}
                action={{ label: 'Coba lagi', onClick: () => void fetchDashboardSummary() }}
              />
            )}
            {requestState === 'session' && (
              <WorkspaceFeedback kind="error" title="Sesi sudah berakhir" description="Masuk kembali untuk melihat ringkasan." action={{ label: 'Masuk kembali', href: '/login' }} />
            )}
            {requestState === 'forbidden' && <WorkspaceFeedback kind="error" title="Ringkasan tidak dapat diakses dengan akun ini" />}
            {requestState === 'ready' && !hasRecords && <WorkspaceFeedback kind="empty" title="Belum ada data ringkasan" description="Gunakan pintasan modul untuk memeriksa sumber data." />}

            {summary && summary.accrual.total > 0 && (
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetric title="Total Accrual" value={formatCurrency(summary.accrual.financial.total)} icon={TrendingUp} />
                <DashboardMetric title="Total Realisasi" value={formatCurrency(summary.accrual.financial.realized)} icon={CheckCircle} />
                <DashboardMetric title="Total Saldo Accrual" value={formatCurrency(Math.abs(summary.accrual.financial.remaining))} icon={DollarSign} />
                <DashboardMetric title="Jumlah Accrual" value={summary.accrual.total.toLocaleString('id-ID')} icon={FileText} />
              </dl>
            )}

            {summary && (summary.material.total > 0 || summary.prepaid.total > 0) && (
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {summary.material.total > 0 && <DashboardMetric title="Total Material" value={summary.material.total.toLocaleString('id-ID')} icon={Package} />}
                {summary.prepaid.total > 0 && <>
                  <DashboardMetric title="Total Prepaid" value={summary.prepaid.total.toLocaleString('id-ID')} icon={CreditCard} />
                  <DashboardMetric title="Saldo Prepaid" value={formatCurrency(summary.prepaid.financial.remaining)} icon={Clock} />
                </>}
              </dl>
            )}

          {/* Existing charts are preserved after a successful non-empty read. */}
          {summary && hasRecords && (
            <>
              {/* Material stacked progress bars */}
              {materialChartData.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <CardTitle className="text-base sm:text-lg">Top 5 Material per Plant</CardTitle>
                      <Badge variant="outline" className="text-xs">Berdasarkan Selisih</Badge>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {materialChartData.map((item, index) => {
                        const total          = item.countSelisih + item.countClear;
                        const selisihPercent = total > 0 ? (item.countSelisih / total) * 100 : 0;
                        const clearPercent   = total > 0 ? (item.countClear   / total) * 100 : 0;
                        return (
                          <div key={index} className="mat-row space-y-1.5">
                            <div className="flex justify-between items-center text-sm">
                              <span className="font-medium text-foreground">{item.label}</span>
                              <span className="text-xs text-muted-foreground">
                                Selisih: {item.countSelisih} | Clear: {item.countClear}
                              </span>
                            </div>
                            <div className="mat-track relative h-8 bg-muted rounded-full overflow-hidden">
                              <div
                                className="mat-bar absolute left-0 top-0 h-full bg-destructive rounded-l-full"
                                style={{ width: `${selisihPercent}%` }}
                              >
                                {selisihPercent > 15 && (
                                  <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-white">
                                    {selisihPercent.toFixed(0)}%
                                  </span>
                                )}
                              </div>
                              <div
                                className="mat-bar absolute right-0 top-0 h-full bg-green-500 rounded-r-full"
                                style={{ width: `${clearPercent}%` }}
                              >
                                {clearPercent > 15 && (
                                  <span className="absolute inset-0 flex items-center justify-center text-xs font-semibold text-white">
                                    {clearPercent.toFixed(0)}%
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex justify-between text-xs text-muted-foreground">
                              <span>Total Selisih: {formatCurrency(item.value)}</span>
                              <span>Total: {total} items</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <Separator className="my-4" />
                    <div className="flex gap-5 text-xs">
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded bg-destructive" />
                        <span className="text-muted-foreground">Ada Selisih</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="w-3 h-3 rounded bg-green-500" />
                        <span className="text-muted-foreground">Clear</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}
              {/* Prepaid & Accrual donut charts */}
              <div className="dashboard-section grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
                {summary.prepaid.total > 0 && <DonutChart data={prepaidDonutData} title="Status Prepaid" centerText={summary.prepaid.total.toString()} centerSubtext="Total Prepaid" />}
                {summary.accrual.total > 0 && <DonutChart data={accrualDonutData} title="Status Accrual" centerText={summary.accrual.total.toString()} centerSubtext="Total Accrual" />}
              </div>

              {/* Top classification bar charts */}
              <div className="dashboard-section grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
                {topAccrualByKlasifikasiData.length > 0 && <SimpleBarChart data={topAccrualByKlasifikasiData} title="Top 5 Accrual (Berdasarkan Klasifikasi)" color="#dc2626" />}
                {topPrepaidByKlasifikasiData.length > 0 && <SimpleBarChart data={topPrepaidByKlasifikasiData} title="Top 5 Prepaid (Berdasarkan Klasifikasi)" color="#059669" />}
              </div>

              {/* ─── Fluktuasi OI/EXP ─────────────────────────────── */}
              {summary.fluktuasi.total > 0 && (
                <>
                  <div className="flex items-center gap-2 pt-2">
                    <BarChart2 className="w-5 h-5 text-primary shrink-0" />
                    <h3 className="text-base sm:text-lg font-semibold text-foreground">Ringkasan Fluktuasi OI/EXP</h3>
                    <Badge variant="secondary" className="ml-auto text-xs">
                      {summary.fluktuasi.total.toLocaleString('id-ID')} records
                    </Badge>
                  </div>

                  {/* Fluktuasi stat cards */}
                  <div className="dashboard-section grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Card className="flukt-card overflow-hidden">
                      <div className="h-1 bg-primary" />
                      <CardContent className="pt-5">
                        <p className="text-xs text-muted-foreground mb-1">Total Records</p>
                        <p className="text-2xl font-bold text-foreground">{summary.fluktuasi.total.toLocaleString('id-ID')}</p>
                        <p className="text-xs text-muted-foreground/60 mt-1">akun-periode tersimpan</p>
                      </CardContent>
                    </Card>

                    <Card className="flukt-card overflow-hidden">
                      <div className="h-1 bg-violet-500" />
                      <CardContent className="pt-5">
                        <p className="text-xs text-muted-foreground mb-1">Net Amount</p>
                        <p className="text-2xl font-bold text-foreground">{fmtCompact(summary.fluktuasi.netAmount)}</p>
                        <p className="text-xs text-muted-foreground/60 mt-1">total semua periode</p>
                      </CardContent>
                    </Card>

                    <Card className="flukt-card overflow-hidden">
                      <div className={cn('h-1', {
                        'bg-muted':       summary.fluktuasi.momChange === 0,
                        'bg-destructive': summary.fluktuasi.momChange > 0,
                        'bg-green-500':   summary.fluktuasi.momChange < 0,
                      })} />
                      <CardContent className="pt-5">
                        <p className="text-xs text-muted-foreground mb-1">Perubahan MoM</p>
                        <div className="flex items-center gap-2 mt-1">
                          {summary.fluktuasi.momChange === 0 ? (
                            <Minus className="w-5 h-5 text-muted-foreground" />
                          ) : summary.fluktuasi.momChange > 0 ? (
                            <TrendingUp className="w-5 h-5 text-destructive" />
                          ) : (
                            <TrendingDown className="w-5 h-5 text-green-600" />
                          )}
                          <p className={cn('text-2xl font-bold', {
                            'text-muted-foreground': summary.fluktuasi.momChange === 0,
                            'text-destructive':      summary.fluktuasi.momChange > 0,
                            'text-green-600':        summary.fluktuasi.momChange < 0,
                          })}>
                            {summary.fluktuasi.momChange > 0 ? '+' : ''}{fmtCompact(summary.fluktuasi.momChange)}
                          </p>
                        </div>
                        <p className="text-xs text-muted-foreground/60 mt-1">
                          {summary.fluktuasi.momPct !== 0
                            ? `${summary.fluktuasi.momPct > 0 ? '+' : ''}${summary.fluktuasi.momPct.toFixed(1)}% vs bulan lalu`
                            : 'vs bulan lalu'}
                        </p>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Fluktuasi charts */}
                  <div className="dashboard-section grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
                    <SimpleBarChart data={fluktuasiByKlasifikasiData} title="Top 5 Fluktuasi (Berdasarkan Klasifikasi)" color="#7c3aed" />

                    {/* Tren enam periode */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm sm:text-base">Trend 6 Periode Terakhir</CardTitle>
                      </CardHeader>
                      <CardContent>
                        {summary.fluktuasi.last6Periodes.length > 0 ? (
                          <div className="space-y-3">
                            {(() => {
                              const maxAbs = Math.max(...summary.fluktuasi.last6Periodes.map(p => Math.abs(p.value)), 1);
                              return summary.fluktuasi.last6Periodes.map((p, i) => {
                                const pct    = Math.abs(p.value) / maxAbs * 100;
                                const isLast = i === summary.fluktuasi.last6Periodes.length - 1;
                                return (
                                  <div key={p.periode} className="trend-row space-y-1">
                                    <div className="flex justify-between text-xs">
                                      <span className={cn('trend-label font-medium', isLast ? 'text-primary' : 'text-muted-foreground')}>
                                        {periodeToLabel(p.periode)}
                                      </span>
                                      <span className={cn('trend-value font-semibold', p.value < 0 ? 'text-green-600' : 'text-destructive')}>
                                        {p.value > 0 ? '+' : ''}{fmtCompact(p.value)}
                                      </span>
                                    </div>
                                    <div className="trend-track h-5 bg-muted rounded-full overflow-hidden">
                                      <div
                                        className={cn('trend-bar h-full rounded-full', {
                                          'bg-primary':         isLast,
                                          'bg-green-400':      !isLast && p.value < 0,
                                          'bg-destructive/70': !isLast && p.value >= 0,
                                        })}
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </div>
                                );
                              });
                            })()}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground text-center py-4">Belum ada data periode</p>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </>
              )}

              {/* Status Summary */}
              <div className="dashboard-section">
                <StatusCard
                  title="Ringkasan Status"
                  items={[
                    { label: 'Prepaid Active',  count: summary.prepaid.status.active,  status: 'success' },
                    { label: 'Prepaid Pending', count: summary.prepaid.status.pending, status: 'warning' },
                    { label: 'Accrual Active',  count: summary.accrual.status.active,  status: 'error'   },
                    { label: 'Accrual Pending', count: summary.accrual.status.pending, status: 'pending' },
                  ]}
                />
              </div>
            </>
          )}

          </section>

          {/* ─── Rekonsiliasi ──────────────────────────────────────── */}
          {summary && (summary.accrual.total > 0 || summary.prepaid.total > 0) && <div className="dashboard-section grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
            {summary.accrual.total > 0 && <RekonsiliasiCard
              title="Rekonsiliasi Accrual vs Realisasi"
              description="Monitoring selisih antara accrual yang dicatat dengan realisasi pembayaran"
              status={summary?.accrual?.financial?.total ? (( summary.accrual.financial.realized / summary.accrual.financial.total) >= 0.8 ? 'normal' : 'warning') : 'normal'}
              percentage={summary?.accrual?.financial?.total ? Math.round((summary.accrual.financial.realized / summary.accrual.financial.total) * 100) : 0}
            />}
            {summary.prepaid.total > 0 && <RekonsiliasiCard
              title="Status Prepaid"
              description="Tracking prepaid yang telah diamortisasi"
              status={summary?.prepaid?.financial?.total && summary.prepaid.financial.total > 0 ? (summary.prepaid.financial.cleared / summary.prepaid.financial.total >= 0.7 ? 'normal' : 'warning') : 'normal'}
              percentage={summary?.prepaid?.financial?.total && summary.prepaid.financial.total > 0 ? Math.round((summary.prepaid.financial.cleared / summary.prepaid.financial.total) * 100) : 0}
            />}
          </div>}
        </main>
      </div>
    </div>
  );
}
