'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { Building2, CheckCircle, Clock, AlertTriangle, FileText } from 'lucide-react';
import { Card, CardContent } from '../components/ui/card';

const Header = dynamic(() => import('../components/Header'), { ssr: false });
const Sidebar = dynamic(() => import('../components/Sidebar'), { ssr: false });

const metrics = [
  { label: 'Total perusahaan', icon: Building2, color: 'text-muted-foreground' },
  { label: 'Rekonsiliasi selesai', icon: CheckCircle, color: 'text-emerald-600' },
  { label: 'Dalam proses', icon: Clock, color: 'text-amber-600' },
  { label: 'Selisih belum terselesaikan', icon: AlertTriangle, color: 'text-red-600' },
];

export default function MonitoringRekonsiliasiGroupPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-background">
      {sidebarOpen && <button type="button" aria-label="Tutup menu" className="fixed inset-0 z-40 bg-black/50 lg:hidden" onClick={() => setSidebarOpen(false)} />}
      <div className={'fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 ease-in-out motion-reduce:transition-none ' + (sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0')}>
        <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      </div>
      <div className="min-w-0 flex-1 lg:ml-64">
        <Header title="Monitoring Rekonsiliasi Group" subtitle="Dashboard Rekonsiliasi" onMenuClick={() => setSidebarOpen(v => !v)} />
        <main className="min-w-0 space-y-4 p-4 sm:p-6 md:p-8">
          <section data-aos="fade-up" className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold text-foreground sm:text-2xl">Dashboard Monitoring Rekonsiliasi</h1>
              <p className="mt-1 text-sm text-muted-foreground">Monitoring status, progres, dan selisih rekonsiliasi antar perusahaan dalam SIG Group.</p>
            </div>
          </section>
          <section aria-label="Ringkasan rekonsiliasi" className="grid grid-cols-2 gap-3 xl:grid-cols-4" data-aos="fade-up">
            {metrics.map(({ label, icon: Icon, color }) => (
              <Card key={label} className="min-w-0">
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground sm:text-sm">{label}</p>
                    <Icon className={'h-5 w-5 shrink-0 ' + color} aria-hidden="true" />
                  </div>
                  <p className="text-2xl font-bold tabular-nums text-foreground" aria-label="Data belum tersedia">—</p>
                  <p className="text-xs text-muted-foreground">Belum tersedia</p>
                </CardContent>
              </Card>
            ))}
          </section>
          <section className="overflow-hidden rounded-xl border border-border bg-card" data-aos="fade-up" aria-labelledby="group-status">
            <div className="border-b border-border p-4">
              <h2 id="group-status" className="font-semibold text-foreground">Status rekonsiliasi per perusahaan</h2>
              <p className="mt-1 text-xs text-muted-foreground">Ringkasan progres dan tindak lanjut rekonsiliasi group.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm" data-no-column-filters="true">
                <thead className="bg-red-700 text-white">
                  <tr>{['Periode', 'Perusahaan', 'Counterparty', 'Selisih (Rp)', 'Status', 'Tindak lanjut'].map(label => <th key={label} scope="col" className="whitespace-nowrap px-4 py-3 font-semibold">{label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr><td colSpan={6} className="px-4 py-12 text-center">
                    <FileText className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
                    <p className="font-medium text-foreground">Belum ada data rekonsiliasi</p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">Sumber data belum terhubung. Status dan nilai selisih akan tersedia setelah integrasi data rekonsiliasi.</p>
                  </td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
