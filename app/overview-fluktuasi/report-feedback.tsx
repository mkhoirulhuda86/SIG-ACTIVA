'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WorkspaceFeedback } from '../components/ui/workspace-feedback';
import { ReportReadError, type SupplementalSource } from './report-read';

type State = {
  phase: 'pending' | 'ready' | 'failed' | 'partial';
  hasSnapshot: boolean;
  stale: boolean;
  denied: boolean;
  issues: SupplementalSource[];
};
const initial: State = { phase: 'pending', hasSnapshot: false, stale: false, denied: false, issues: [] };

export function useOiReportRead(
  snapshot: (signal: AbortSignal, issues: Set<SupplementalSource>) => Promise<() => void>,
) {
  const request = useRef<AbortController | null>(null);
  const lastSnapshot = useRef<'none' | 'partial' | 'complete'>('none');
  const [state, setState] = useState(initial);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState(previous => ({ ...previous, phase: 'pending' }));
    const issues = new Set<SupplementalSource>();
    try {
      const commit = await snapshot(controller.signal, issues);
      if (controller.signal.aborted) return;
      const stale = issues.size > 0 && lastSnapshot.current === 'complete';
      if (!stale) {
        commit();
        lastSnapshot.current = issues.size > 0 ? 'partial' : 'complete';
      }
      setState({ phase: issues.size ? 'partial' : 'ready', hasSnapshot: true, stale, denied: false, issues: [...issues].sort() });
    } catch (error) {
      if (controller.signal.aborted) return;
      const denied = error instanceof ReportReadError && error.accessDenied;
      if (denied) lastSnapshot.current = 'none';
      const hasSnapshot = lastSnapshot.current !== 'none';
      setState({ phase: 'failed', hasSnapshot, stale: hasSnapshot, denied, issues: [] });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [snapshot]);
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);
  return { state, load, loading: state.phase === 'pending' && !state.hasSnapshot };
}

export function ReportFeedback({ state, load }: { state: State; load: () => void }) {
  if (state.phase === 'ready') return null;
  if (state.phase === 'pending')
    return <WorkspaceFeedback kind="loading" title={state.hasSnapshot ? 'Memperbarui laporan OI/EXP' : 'Memuat laporan OI/EXP'}
      description={state.hasSnapshot ? 'Data yang sedang terlihat berasal dari pembacaan sebelumnya.' : undefined} />;
  if (state.phase === 'partial')
    return <WorkspaceFeedback kind="error" title="Sumber laporan OI/EXP belum lengkap"
      description={`${state.issues.join(', ')} belum bisa dibaca. ${state.stale ? 'Hasil terakhir dengan sumber lengkap masih ditampilkan.' : 'Tampilan memakai data yang tersedia. Jangan jadikan rincian ini sebagai hasil akhir.'}`}
      action={{ label: 'Coba lagi', onClick: load }} />;
  return <WorkspaceFeedback kind="error"
    title={state.denied ? 'Laporan OI/EXP tidak dapat diakses' : state.stale ? 'Laporan OI/EXP gagal diperbarui' : 'Laporan OI/EXP gagal dimuat'}
    description={state.denied ? 'Periksa sesi dan hak akses Anda sebelum mencoba lagi.'
      : state.stale ? 'Hasil dari pembacaan sebelumnya masih ditampilkan. Data ini belum diperbarui.'
      : 'Data sumber akun-periode belum dapat dibaca. Coba lagi tanpa mengubah pilihan laporan.'}
    action={{ label: 'Coba lagi', onClick: load }} />;
}
