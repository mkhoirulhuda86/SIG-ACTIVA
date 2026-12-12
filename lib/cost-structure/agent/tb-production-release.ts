type Config = Record<string, string | undefined>;
type TbScope = { companyCode: string; fiscalYear: number; fiscalPeriod: number };

export const TB_PRODUCTION_SCOPE = { companyCode: '7000', fiscalYear: 2026, fiscalPeriod: 11 } as const;
export const TB_PRODUCTION_STORAGE_BUCKET = 'cost-tb-workbooks-production';

export function matchesProductionTbScope(scope: TbScope): boolean {
  return scope.companyCode === TB_PRODUCTION_SCOPE.companyCode &&
    scope.fiscalYear === TB_PRODUCTION_SCOPE.fiscalYear && scope.fiscalPeriod === TB_PRODUCTION_SCOPE.fiscalPeriod;
}

export function productionTbArchiveConfig(env: Config) {
  // Never borrow staging credentials. Require an exact server-side deployment, database
  // and storage match before displaying or accepting any production agent job.
  if (env.VERCEL_ENV !== 'production' || env.COST_TB_PRODUCTION_ENABLED !== 'true' ||
      env.COST_TB_PREVIEW === 'true' || env.COST_TB_PREVIEW_DATABASE_URL) return null;
  const deviceId = env.COST_TB_PRODUCTION_DEVICE_ID;
  if (!deviceId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(deviceId)) return null;
  const ref = env.COST_TB_PRODUCTION_PROJECT;
  if (!ref || ref !== 'qkduwopjxagzcdvzsddf') return null;
  const access = env.COST_TB_PRODUCTION_ARCHIVE_ACCESS ?? '';
  if (!/^[a-f0-9]{64}$/.test(access) || env.COST_TB_PRODUCTION_ARCHIVE_BUCKET !== TB_PRODUCTION_STORAGE_BUCKET) return null;

  try {
    const origin = `https://${ref}.supabase.co`;
    const storage = new URL(env.SUPABASE_URL ?? '');
    const db = new URL(env.DATABASE_URL ?? '');
    const username = decodeURIComponent(db.username);
    const sameProjectDatabase = (db.hostname === `db.${ref}.supabase.co` && username === 'postgres') ||
      (/^aws-\d+-ap-southeast-1\.pooler\.supabase\.com$/i.test(db.hostname) && username.endsWith(`.${ref}`));
    if (storage.href !== origin + '/' || !['postgresql:', 'postgres:'].includes(db.protocol) ||
        !sameProjectDatabase || !db.password || db.pathname !== '/postgres' || db.hash) return null;
    return { origin, bucket: TB_PRODUCTION_STORAGE_BUCKET, access, deviceId };
  } catch { return null; }
}
