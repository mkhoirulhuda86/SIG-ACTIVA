export const TB_EXTRACT_KIND = 'COST_TB_EXTRACT' as const;
export const TB_PREVIEW_STORAGE_BUCKET = 'cost-structure-stage';
export type TbJobScope = { companyCode: '2000' | '7000'; fiscalYear: number; fiscalPeriod: number };

type PreviewConfig = {
  readonly [name: string]: string | undefined;
  VERCEL_ENV?: string;
  COST_TB_AGENT_PREVIEW_ENABLED?: string;
  COST_TB_AGENT_STAGING_PROJECT?: string;
  COST_STRUCTURE_STORAGE_BUCKET?: string;
  SUPABASE_URL?: string;
  DATABASE_URL?: string;
};

export function tbPreviewReady(env: PreviewConfig): boolean {
  if (env.VERCEL_ENV !== 'preview' || env.COST_TB_AGENT_PREVIEW_ENABLED !== 'true'
    || env.COST_STRUCTURE_STORAGE_BUCKET !== TB_PREVIEW_STORAGE_BUCKET) return false;
  const ref = env.COST_TB_AGENT_STAGING_PROJECT;
  if (!ref || !/^[a-z]{20}$/.test(ref)) return false;
  try {
    const storage = new URL(env.SUPABASE_URL ?? '');
    const db = new URL(env.DATABASE_URL ?? '');
    const dbUser = decodeURIComponent(db.username);
    const exactDirect = db.hostname === `db.${ref}.supabase.co` && dbUser === 'postgres';
    const exactPool = db.hostname.endsWith('.pooler.supabase.com') && dbUser === `postgres.${ref}`;
    return storage.origin === `https://${ref}.supabase.co` && !storage.username && !storage.password &&
      storage.pathname === '/' && !storage.search && !storage.hash &&
      ['postgres:', 'postgresql:'].includes(db.protocol) && (exactDirect || exactPool);
  } catch { return false; }
}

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

export function tbCompactReady(env: PreviewConfig): boolean {
  if(env.VERCEL_ENV !== 'preview'||env.COST_TB_PREVIEW!=='true'||env.COST_TB_COMPACT_ENABLED!=='true')return false;
  try{
    const u=new URL(env.COST_TB_PREVIEW_DATABASE_URL??'');
    return u.protocol==='postgresql:'&&u.username==='sigactiva_tb_preview.hrphqahroytajufkfkxg'&&
      /^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/.test(u.hostname)&&u.port==='5432'&&
      u.pathname==='/postgres'&&Boolean(u.password&&env.COST_TB_PREVIEW_DB_CA)&&!u.search&&!u.hash;
  }catch{return false;}
}
