'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Button } from './components/ui/button';
import { WorkspaceFeedback } from './components/ui/workspace-feedback';
import { DashboardSections, type DashboardWorkspaceSnapshot } from './components/dashboard/workspace-sections';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';

const Sidebar = dynamic(() => import('./components/Sidebar'), { ssr: false });
const Header  = dynamic(() => import('./components/Header'),  { ssr: false });

export default function DashboardPage() {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const [summary, setSummary] = useState<DashboardWorkspaceSnapshot | null>(null);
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
      const data: DashboardWorkspaceSnapshot = await res.json();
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

          </section>
          {summary && (
            <DashboardSections snapshot={summary} allowReviewLinks={requestState === 'ready'} />
          )}
        </main>
      </div>
    </div>
  );
}
