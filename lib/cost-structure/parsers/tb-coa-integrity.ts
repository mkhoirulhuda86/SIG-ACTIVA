type TbIntegrityRow = {
  logicalSourceCode: string;
  coaCodeRaw: string | null;
  originalSheetName: string;
  sourceRowNumber: number;
  rawDataJson: unknown;
};

/** Historical TB has both a full GL and a one-character family helper.
 * Fail closed without changing amounts or guessing a replacement GL. */
export function tbCoaIntegrityBlocker(rows: readonly TbIntegrityRow[]): string | null {
  const bad = rows.filter(row => {
    if (row.logicalSourceCode !== 'TB') return false;
    const code = row.coaCodeRaw?.trim() ?? '';
    const raw = row.rawDataJson;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const entries = Object.entries(raw).map(([key, value]) => [key.normalize('NFKC').trim().toUpperCase(), value] as const);
      const full = entries.find(([key]) => key === 'KODE')?.[1];
      const family = entries.find(([key]) => key === 'KODE AKUN')?.[1];
      if (full != null && family != null && /^\d{8}$/.test(String(full).trim()) && /^[A-Z0-9]$/i.test(String(family).trim()) && code !== String(full).trim()) return true;
    }
    return /^[A-Z0-9]$/i.test(code);
  });
  if (!bad.length) return null;
  const first = bad[0];
  return `TB_GL_INTEGRITY: ${bad.length} baris TB memiliki kode kelompok atau GL yang tidak sesuai data sumber (${first.originalSheetName} baris ${first.sourceRowNumber}). Perbaiki pembacaan GL pada upload aktif sebelum calculation; jangan buat mapping untuk kode kelompok.`;
}
