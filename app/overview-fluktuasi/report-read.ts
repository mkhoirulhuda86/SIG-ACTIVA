export type SupplementalSource = 'Rekap dan penjelasan' | 'Snapshot rekap' | 'Aturan klasifikasi' | 'Rincian transaksi';
export class ReportReadError extends Error {
  readonly accessDenied: boolean;
  constructor(accessDenied = false) { super('OI report read unavailable'); this.accessDenied = accessDenied; }
}
export type ReportPayload<T> = { success: boolean; data: T };
export async function readReportJson<T>(
  path: string, signal: AbortSignal, accepts: (data: unknown) => boolean,
  read: typeof fetch = fetch,
): Promise<ReportPayload<T>> {
  const response = await read(path, { signal, cache: 'no-store' });
  if (response.status === 401 || response.status === 403) throw new ReportReadError(true);
  const payload = await response.json().catch(() => null);
  // The baseline snapshot API explicitly defines this exact 404 as no stored snapshot.
  if (path === '/api/fluktuasi' && response.status === 404 &&
      payload?.success === false && payload.message === 'Tidak ada data fluktuasi tersimpan')
    return { success: true, data: null as T };
  if (!response.ok || payload?.success !== true || !accepts(payload.data)) throw new ReportReadError();
  return payload;
}
export async function readSupplement<T>(
  load: () => Promise<ReportPayload<T>>, source: SupplementalSource, issues: Set<SupplementalSource>, fallback: T,
) {
  try { return await load(); }
  catch (error) {
    if (error instanceof ReportReadError && error.accessDenied) throw error;
    issues.add(source);
    return { success: false, data: fallback };
  }
}
export const acceptsSheetRows = (value: unknown) => Array.isArray(value) && value.every(row =>
  typeof row?.accountCode === 'string' && Array.isArray(row.rows) && row.rows.every((item: unknown) => !!item && typeof item === 'object' && !Array.isArray(item)));
