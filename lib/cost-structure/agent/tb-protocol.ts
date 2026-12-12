export const TB_EXTRACT_KIND = 'COST_TB_EXTRACT' as const;
export type TbJobScope = { companyCode: '2000' | '7000'; fiscalYear: number; fiscalPeriod: number };
export function parseTbJobScope(value: unknown): TbJobScope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== 3 || (r.companyCode !== '2000' && r.companyCode !== '7000') ||
    typeof r.fiscalYear !== 'number' || !Number.isInteger(r.fiscalYear) || r.fiscalYear < 2000 || r.fiscalYear > 2100 ||
    typeof r.fiscalPeriod !== 'number' || !Number.isInteger(r.fiscalPeriod) || r.fiscalPeriod < 1 || r.fiscalPeriod > 12) return null;
  return { companyCode:r.companyCode, fiscalYear:r.fiscalYear, fiscalPeriod:r.fiscalPeriod };
}

export function parseTbSourceMode(value:unknown): 'SAP_LIVE' | 'LOCAL_FIXTURE' | null {
  return value==='SAP_LIVE'||value==='LOCAL_FIXTURE'?value:null;
}
