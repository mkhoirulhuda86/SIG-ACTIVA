'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';
import { hasCycleArrays, readCycleJson } from './use-cycle-read';

type Receiver = {
  receiverCc: string;
  receiverDescription: string;
  plantCode: string;
  plantName: string;
  processLabel: string;
  baselineStatus: 'ON' | 'OFF';
  fixedRowCount: number;
  variableRowCount: number;
  reference?: {
    preferredReferenceCc?: string;
    reviewStatus: string;
    confidence: string;
  };
};

type ReferenceCandidate = {
  receiverCc: string;
  receiverDescription: string;
  plantCode: string;
  plantName: string;
  processLabel: string;
};

type Baseline = {
  upload: {
    id: number;
    version: number;
    hash: string;
    originalFileName: string;
    status: string;
    totalRowCount: number;
    fixedRowCount: number;
    variableRowCount: number;
    uniqueReceiverCcCount: number;
    errorCount: number;
    warningCount: number;
    sourceSheet?: string;
    uploadedAt?: string;
    isActiveVersion?: boolean;
  };
  masterFingerprint: string;
  receivers: Receiver[];
  referenceCandidates: ReferenceCandidate[];
};

type TargetChange = {
  receiverCc: string;
  targetStatus: 'ON' | 'OFF';
  selectedReferenceCc?: string;
};

type PreviewChange = Receiver & {
  baselineStatus: 'ON' | 'OFF';
  targetStatus: 'ON' | 'OFF';
  action: string;
  referenceCc?: string;
  referenceSource?: string;
  referenceReviewStatus?: string;
  fixedAffectedRows: number;
  variableAffectedRows: number;
};

type Preview = {
  upload: { id: number; version: number; hash: string };
  masterFingerprint: string;
  changes: PreviewChange[];
  issues: { severity: string; message: string }[];
  generationBlocked: boolean;
  totalChangedCcCount: number;
};

type GeneratedFile = {
  id: number;
  fileName: string;
  rowCount: number;
  downloadUrl: string;
};

export default function CycleWorkspace() {
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [period, setPeriod] = useState(now.getUTCMonth() + 1);
  const [data, setData] = useState<Baseline | null>(null);
  const [targets, setTargets] = useState<Record<string, 'ON' | 'OFF'>>({});
  const [selectedReferences, setSelectedReferences] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [files, setFiles] = useState<GeneratedFile[]>([]);
  const [reading, setReading] = useState<'idle' | 'loading' | 'empty' | 'error'>('idle');
  const [operation, setOperation] = useState<'upload' | 'preview' | 'generate' | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean; checkHistory?: boolean } | null>(null);
  const activeRead = useRef<AbortController | null>(null);
  const writeLock = useRef(false);
  const isMounted = useRef(true);
  const busy = operation !== null || reading === 'loading';

  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; activeRead.current?.abort(); };
  }, []);

  const changes = useMemo<TargetChange[]>(() => {
    if (!data) return [];
    return data.receivers.flatMap((receiver) => {
      const targetStatus = targets[receiver.receiverCc] ?? receiver.baselineStatus;
      if (targetStatus === receiver.baselineStatus) return [];
      const selectedReferenceCc = selectedReferences[receiver.receiverCc];
      return [{
        receiverCc: receiver.receiverCc,
        targetStatus,
        ...(targetStatus === 'ON' && selectedReferenceCc
          ? { selectedReferenceCc }
          : {}),
      }];
    });
  }, [data, targets, selectedReferences]);

  const missingManualReference = useMemo(() => {
    if (!data) return false;
    return data.receivers.some((receiver) => {
      const targetStatus = targets[receiver.receiverCc] ?? receiver.baselineStatus;
      return receiver.baselineStatus === 'OFF'
        && targetStatus === 'ON'
        && receiver.reference?.reviewStatus === 'MANUAL_REQUIRED'
        && !selectedReferences[receiver.receiverCc];
    });
  }, [data, targets, selectedReferences]);

  function resetOperationalState() {
    activeRead.current?.abort();
    setReading('idle');
    setData(null);
    setTargets({});
    setSelectedReferences({});
    setPreview(null);
    setFiles([]);
    setMessage(null);
  }

  async function load(afterUpload = false) {
    if (writeLock.current && !afterUpload) return;
    if (!afterUpload) setMessage(null);
    activeRead.current?.abort();
    const controller = new AbortController();
    activeRead.current = controller;
    setReading('loading');
    setData(null);
    setTargets({});
    setSelectedReferences({});
    setPreview(null);
    setFiles([]);
    try {
      const response = await fetch(
        `/api/cost-structure/cycle/baseline?fiscalYear=${year}&fiscalPeriod=${period}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        setReading('empty');
        return;
      }
      const payload = await readCycleJson<Baseline>(response, (value): value is Baseline =>
        hasCycleArrays<Baseline>(value, 'receivers', 'referenceCandidates')
        && !!value.upload && typeof value.masterFingerprint === 'string');
      if (controller.signal.aborted) return;
      setData(payload);
      setTargets(Object.fromEntries(payload.receivers.map(receiver => [receiver.receiverCc, receiver.baselineStatus])));
      setReading('idle');
    } catch {
      if (!controller.signal.aborted) setReading('error');
    } finally {
      if (activeRead.current === controller) activeRead.current = null;
    }
  }

  function beginOperation(next: 'upload' | 'preview' | 'generate') {
    if (writeLock.current || activeRead.current) return false;
    writeLock.current = true;
    setOperation(next);
    setMessage(null);
    return true;
  }

  function endOperation() {
    writeLock.current = false;
    if (isMounted.current) setOperation(null);
  }

  async function rejectOperation(response: Response, fallback: string) {
    let text = fallback;
    // Keep actionable validation messages, never expose server error/exception detail.
    if ([400, 409, 422].includes(response.status)) {
      const payload = await response.json().catch(() => null);
      if (typeof payload?.error === 'string') text = payload.error;
    }
    if (isMounted.current) setMessage({ text, error: true });
  }

  async function upload(file: File) {
    if (!beginOperation('upload')) return;
    let completing = false;
    try {
      const mimeType = file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const init = await fetch('/api/cost-structure/cycle/upload/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fiscalYear: year, fiscalPeriod: period, fileName: file.name, mimeType, fileSize: file.size }),
      });
      if (!init.ok) {
        await rejectOperation(init, 'Upload tidak dapat dimulai. Periksa workbook dan izin akun Anda.');
        return;
      }
      const signed = await init.json();
      const put = await fetch(signed.signedUrl, { method: 'PUT', headers: { 'content-type': mimeType }, body: file });
      if (!put.ok) {
        setMessage({ text: 'File belum tersimpan. Pilih workbook kembali untuk mengulang upload.', error: true });
        return;
      }
      completing = true;
      const complete = await fetch('/api/cost-structure/cycle/upload/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uploadContext: signed.uploadContext }),
      });
      const output = await complete.json();
      if (!isMounted.current) return;
      if (!complete.ok && !output.upload) {
        setMessage({ text: complete.status < 500 && typeof output.error === 'string' ? output.error : 'Status upload belum dapat dipastikan. Periksa riwayat sebelum memilih ulang workbook.', error: true, checkHistory: complete.status >= 500 });
        return;
      }
      setMessage(complete.ok
        ? { text: 'Upload valid telah menjadi baseline aktif.' }
        : { text: `Workbook tidak valid (${output.upload.summary?.errorCount ?? 0} error) dan tidak menggantikan baseline aktif.`, error: true });
      await load(true);
    } catch {
      if (!isMounted.current) return;
      setMessage({
        text: completing ? 'Status upload belum dapat dipastikan. Periksa riwayat sebelum mengulang.' : 'Workbook gagal diunggah. Pilih workbook kembali setelah koneksi membaik.',
        error: true,
        checkHistory: completing,
      });
    } finally {
      endOperation();
    }
  }

  async function doPreview() {
    if (missingManualReference || !beginOperation('preview')) return;
    setPreview(null);
    setFiles([]);
    try {
      const response = await fetch('/api/cost-structure/cycle/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fiscalYear: year, fiscalPeriod: period, targets: changes }),
      });
      if (!response.ok) {
        await rejectOperation(response, 'Preview gagal. Pengaturan Receiver CC tetap tersimpan di layar; jalankan preview kembali.');
        return;
      }
      const payload = await readCycleJson<Preview>(response, (value): value is Preview =>
        hasCycleArrays<Preview>(value, 'changes', 'issues') && !!value.upload
        && typeof value.masterFingerprint === 'string' && typeof value.generationBlocked === 'boolean'
        && typeof value.totalChangedCcCount === 'number');
      if (isMounted.current) setPreview(payload);
    } catch {
      if (isMounted.current) setMessage({ text: 'Preview gagal. Pengaturan Receiver CC tetap tersimpan di layar; jalankan preview kembali.', error: true });
    } finally {
      endOperation();
    }
  }

  async function generate() {
    if (!preview || !data || preview.generationBlocked || preview.totalChangedCcCount === 0 || !beginOperation('generate')) return;
    setFiles([]);
    try {
      const response = await fetch('/api/cost-structure/cycle/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fiscalYear: year, fiscalPeriod: period, targets: changes,
          expectedUploadId: preview.upload.id, expectedVersion: preview.upload.version,
          expectedHash: preview.upload.hash, expectedMasterFingerprint: preview.masterFingerprint,
        }),
      });
      if (!response.ok && response.status < 500) {
        if (response.status === 409) setPreview(null);
        await rejectOperation(response, 'File tidak dibuat. Periksa validasi atau lakukan preview kembali.');
        return;
      }
      const payload = await readCycleJson<{ files: GeneratedFile[] }>(
        response, (value): value is { files: GeneratedFile[] } => hasCycleArrays(value, 'files'),
      );
      if (!isMounted.current) return;
      setFiles(payload.files);
      setMessage({ text: 'File delta SAP berhasil dibuat dan dicatat pada audit history.' });
    } catch {
      if (!isMounted.current) return;
      setPreview(null);
      setMessage({ text: 'Status pembuatan file belum dapat dipastikan. Periksa riwayat untuk menghindari pembuatan ulang.', error: true, checkHistory: true });
    } finally {
      endOperation();
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <section className="rounded-2xl border bg-card p-5">
        <h1 className="text-xl font-bold">Proses Cycle Bulanan</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Satu toggle per Receiver CC. Seluruh baseline, reference, validasi, dan delta dihitung ulang di server.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <input
            aria-label="Tahun fiskal Cycle"
            disabled={operation !== null}
            className="min-h-11 rounded-lg border px-3 py-2"
            type="number"
            value={year}
            onChange={(event) => {
              setYear(Number(event.target.value));
              resetOperationalState();
            }}
          />
          <select
            aria-label="Periode fiskal Cycle"
            disabled={operation !== null}
            className="min-h-11 rounded-lg border px-3 py-2"
            value={period}
            onChange={(event) => {
              setPeriod(Number(event.target.value));
              resetOperationalState();
            }}
          >
            {Array.from({ length: 12 }, (_, index) => (
              <option key={index} value={index + 1}>Periode {index + 1}</option>
            ))}
          </select>
          <button
            className="rounded-lg bg-primary px-4 py-2 text-primary-foreground"
            type="button"
            onClick={() => void load()}
            disabled={busy}
          >
            Muat Baseline
          </button>
          <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">
            Pilih workbook Cycle (.xlsx)
            <input
              className="min-h-11 max-w-full rounded-lg border text-sm file:mr-3 file:min-h-11 file:cursor-pointer file:border-0 file:bg-muted file:px-3 file:text-foreground disabled:opacity-50"
              type="file"
              accept=".xlsx"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }}
            />
          </label>
        </div>
        {operation && <p role="status" className="mt-3 text-sm text-muted-foreground">{
          { upload: 'Mengunggah dan memvalidasi workbook…', preview: 'Menyiapkan preview…', generate: 'Membuat file delta…' }[operation]
        }</p>}
        {message && (
          <div role={message.error ? 'alert' : 'status'} className="mt-3 text-sm">
            <p>{message.text}</p>
            {message.checkHistory && <Link className="mt-1 inline-flex min-h-11 items-center text-primary underline" href="/cost-structure/cycle/history">Buka Riwayat Cycle SAP</Link>}
          </div>
        )}
        {reading === 'loading' && <WorkspaceFeedback kind="loading" title="Memuat baseline Cycle SAP" className="mt-3" />}
        {reading === 'empty' && <WorkspaceFeedback kind="empty" title="Belum ada baseline aktif" description="Untuk periode yang dipilih, pilih workbook Cycle yang sudah berisi Fixed dan Variable." className="mt-3" />}
        {reading === 'error' && <WorkspaceFeedback kind="error" title="Baseline belum berhasil dimuat" description="Periksa koneksi dan akses Anda. Belum ada perubahan yang diterapkan." className="mt-3" action={{ label: 'Coba lagi', onClick: () => void load() }} />}
      </section>

      {data && (
        <>
          <section className="grid gap-3 sm:grid-cols-3 lg:grid-cols-9">
            {[
              ['File', data.upload.originalFileName],
              ['Versi', `v${data.upload.version} · ${data.upload.status}`],
              ['Total', data.upload.totalRowCount],
              ['Fixed', data.upload.fixedRowCount],
              ['Variable', data.upload.variableRowCount],
              ['Receiver CC', data.upload.uniqueReceiverCcCount],
              ['Source Sheet', data.upload.sourceSheet ?? '-'],
              ['Issues', `${data.upload.errorCount} E / ${data.upload.warningCount} W`],
              ['Operational', data.upload.isActiveVersion ? 'ACTIVE' : 'INACTIVE'],
            ].map(([key, value]) => (
              <div key={String(key)} className="rounded-xl border bg-card p-3">
                <p className="text-xs text-muted-foreground">{key}</p>
                <p className="mt-1 font-semibold">{value}</p>
              </div>
            ))}
          </section>

          <section className="overflow-hidden rounded-2xl border bg-card">
            <div className="border-b p-4">
              <b>Panel Receiver CC</b>
              <span className="ml-2 text-sm text-muted-foreground">{changes.length} perubahan</span>
            </div>
            <div className="max-h-[620px] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted">
                  <tr>
                    {['Plant', 'Equipment / Receiver CC', 'Baseline', 'Target', 'Fixed', 'Variable', 'Reference'].map((label) => (
                      <th key={label} className="p-3 text-left">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.receivers.map((receiver) => {
                    const targetStatus = targets[receiver.receiverCc] ?? receiver.baselineStatus;
                    const manualRequired = receiver.baselineStatus === 'OFF'
                      && targetStatus === 'ON'
                      && receiver.reference?.reviewStatus === 'MANUAL_REQUIRED';
                    return (
                      <tr key={receiver.receiverCc} className="border-t">
                        <td className="p-3">
                          {receiver.plantCode}<br />
                          <span className="text-xs text-muted-foreground">{receiver.plantName}</span>
                        </td>
                        <td className="p-3">
                          <b>{receiver.processLabel}</b><br />
                          {receiver.receiverCc}<br />
                          <span className="text-xs text-muted-foreground">{receiver.receiverDescription}</span>
                        </td>
                        <td className="p-3 font-semibold">{receiver.baselineStatus}</td>
                        <td className="p-3">
                          <button
                            type="button"
                            disabled={busy}
                            aria-pressed={targetStatus === 'ON'}
                            aria-label={`Target Receiver CC ${receiver.receiverCc}`}
                            onClick={() => {
                              const nextStatus = targetStatus === 'ON' ? 'OFF' : 'ON';
                              setTargets((current) => ({
                                ...current,
                                [receiver.receiverCc]: nextStatus,
                              }));
                              if (nextStatus === 'OFF') {
                                setSelectedReferences((current) => {
                                  const next = { ...current };
                                  delete next[receiver.receiverCc];
                                  return next;
                                });
                              }
                              setPreview(null);
                              setFiles([]);
                            }}
                            className={`min-h-11 rounded-full px-4 py-2 font-semibold disabled:opacity-50 ${targetStatus === 'ON' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200'}`}
                          >
                            {targetStatus}
                          </button>
                        </td>
                        <td className="p-3">{receiver.fixedRowCount}</td>
                        <td className="p-3">{receiver.variableRowCount}</td>
                        <td className="p-3 text-xs">
                          {manualRequired ? (
                            <div className="space-y-1">
                              <select
                                className="max-w-[260px] rounded-md border bg-background px-2 py-1"
                                aria-label={`Reference untuk Receiver CC ${receiver.receiverCc}`}
                                disabled={busy}
                                value={selectedReferences[receiver.receiverCc] ?? ''}
                                onChange={(event) => {
                                  setSelectedReferences((current) => ({
                                    ...current,
                                    [receiver.receiverCc]: event.target.value,
                                  }));
                                  setPreview(null);
                                  setFiles([]);
                                }}
                              >
                                <option value="">Pilih Reference CC</option>
                                {data.referenceCandidates
                                  .filter((candidate) => candidate.receiverCc !== receiver.receiverCc)
                                  .map((candidate) => (
                                    <option key={candidate.receiverCc} value={candidate.receiverCc}>
                                      {candidate.receiverCc} · {candidate.processLabel} · {candidate.plantCode}
                                    </option>
                                  ))}
                              </select>
                              <div>MANUAL_REQUIRED · divalidasi saat preview</div>
                            </div>
                          ) : (
                            <>
                              {receiver.reference?.preferredReferenceCc ?? '-'}<br />
                              {receiver.reference?.reviewStatus ?? '-'}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t p-4">
              <button
                type="button"
                onClick={doPreview}
                disabled={busy || changes.length === 0 || missingManualReference}
                className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-40"
              >
                Preview Changes
              </button>
              {missingManualReference && (
                <p className="mt-2 text-sm text-amber-700">
                  Pilih Reference CC untuk perubahan OFF ke ON yang berstatus MANUAL_REQUIRED.
                </p>
              )}
            </div>
          </section>
        </>
      )}

      {preview && (
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="font-bold">Review sebelum generation</h2>
          {preview.changes?.map((change) => (
            <div key={change.receiverCc} className="mt-3 rounded-xl border p-4">
              <b>{change.plantCode} · {change.plantName} - {change.processLabel}</b>
              <p>{change.receiverCc}: {change.baselineStatus} → {change.targetStatus} ({change.action})</p>
              <p className="text-sm">
                Reference: {change.referenceCc ?? '-'} · {change.referenceSource ?? '-'} · {change.referenceReviewStatus ?? '-'} · Fixed {change.fixedAffectedRows} / Variable {change.variableAffectedRows}
              </p>
            </div>
          ))}
          {preview.issues?.map((issue, index) => (
            <p
              key={index}
              className={`mt-2 text-sm ${issue.severity === 'ERROR' ? 'text-red-600' : 'text-amber-700'}`}
            >
              {issue.severity}: {issue.message}
            </p>
          ))}
          <button
            type="button"
            onClick={generate}
            disabled={busy || preview.generationBlocked || preview.totalChangedCcCount === 0}
            className="mt-4 rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-40"
          >
            Generate SAP Upload Files
          </button>
        </section>
      )}

      {files.length > 0 && (
        <section className="rounded-2xl border bg-card p-5">
          <h2 className="font-bold">Download hasil</h2>
          {files.map((file) => (
            <a
              className="mt-3 mr-3 inline-flex min-h-11 items-center rounded-lg border px-4 py-2"
              key={file.id}
              href={file.downloadUrl}
            >
              {file.fileName} ({file.rowCount} rows)
            </a>
          ))}
        </section>
      )}
    </div>
  );
}
