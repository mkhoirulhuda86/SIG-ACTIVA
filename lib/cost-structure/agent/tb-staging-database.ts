type Env = Record<string, string | undefined>;
export const TB_STAGING_PROJECT = 'hrphqahroytajufkfkxg';
export const TB_STAGING_ORIGIN = `https://${TB_STAGING_PROJECT}.supabase.co`;
const SCOPED_ROLE = 'sigactiva_tb_preview';

export function usesTbStagingDatabase(env: Env): boolean {
  return env.VERCEL_ENV === 'preview' && env.COST_TB_MULTIPERIOD_STAGING_ENABLED === 'true';
}

export function tbStagingDatabase(env: Env) {
  if (!usesTbStagingDatabase(env) || env.COST_TB_PRODUCTION_ENABLED === 'true' ||
      env.COST_TB_PRODUCTION_ARCHIVE_ACCESS) return null;
  try {
    if (new URL(env.SUPABASE_URL ?? '').href !== TB_STAGING_ORIGIN+'/') return null;
    const legacy = env.COST_TB_PREVIEW_DATABASE_URL?.trim();
    const db = new URL(legacy || env.DATABASE_URL || '');
    const user = decodeURIComponent(db.username);
    const ref = TB_STAGING_PROJECT;
    const expectedRole = (role: string) => role === SCOPED_ROLE || (!legacy && role === 'postgres');
    const direct = db.hostname === `db.${ref}.supabase.co` && expectedRole(user);
    const pooler = /^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/i.test(db.hostname) &&
      user.endsWith('.'+ref) && expectedRole(user.slice(0,-ref.length-1));
    if ((!direct&&!pooler) || !['postgresql:', 'postgres:'].includes(db.protocol) ||
        !db.password || db.pathname !== '/postgres' || db.hash) return null;
    if (!legacy) return {connectionString:db.href, ca:undefined};
    const ca = env.COST_TB_PREVIEW_DB_CA?.replace(/\\n/g,'\n').trim();
    if (!ca?.startsWith('-----BEGIN CERTIFICATE-----') || !ca.endsWith('-----END CERTIFICATE-----')) return null;
    // node-postgres URL SSL parameters would replace the explicitly pinned CA.
    for(const key of ['sslmode','sslrootcert','sslcert','sslkey'])db.searchParams.delete(key);
    return {connectionString:db.href, ca};
  } catch { return null; }
}

/** In Preview an operator authorizes an explicit month, never a wildcard or January. */
export function tbStagingCanaryPeriod(env: Env): {fiscalYear:number;fiscalPeriod:number}|null {
  const raw=env.COST_TB_STAGING_PILOT_PERIOD?.trim();
  if(!raw)return {fiscalYear:2026,fiscalPeriod:10}; // Existing Preview pilot.
  const match=/^(20[0-9]{2}|2100)-(0[2-9]|1[0-2])$/.exec(raw);
  return match?{fiscalYear:Number(match[1]),fiscalPeriod:Number(match[2])}:null;
}
