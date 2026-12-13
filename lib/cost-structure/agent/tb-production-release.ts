type Config = Record<string, string | undefined>;
import { parseTbJobScope, type TbJobScope } from './tb-protocol';
type TbScope = { companyCode: string; fiscalYear: number; fiscalPeriod: number };

export const TB_PRODUCTION_SCOPE = { companyCode: '7000', fiscalYear: 2026, fiscalPeriod: 11 } as const;
export const TB_PRODUCTION_STORAGE_BUCKET = 'cost-tb-workbooks-production';

export const TB_2000_PRODUCTION_SCOPE = { companyCode: '2000', fiscalYear: 2026, fiscalPeriod: 11 } as const;

function legacyProductionTbScopes(env: Config): TbJobScope[] {
  return [TB_PRODUCTION_SCOPE, ...(env.COST_TB_2000_PRODUCTION_ENABLED === 'true' ? [TB_2000_PRODUCTION_SCOPE] : [])];
}

export function tbScopeKey(scope: TbScope) {
  return `${scope.companyCode}:${scope.fiscalYear}-${String(scope.fiscalPeriod).padStart(2,'0')}`;
}

export function isProductionTbMultiPeriodEnabled(env: Config = process.env) {
  return env.COST_TB_MULTIPERIOD_ENABLED==='true';
}

// Optional temporary canary allowlist. Absent means rely on paired-worker readiness.
function canaryProductionTbScopes(env: Config): TbJobScope[] | null {
  const raw=env.COST_TB_ADDITIONAL_PERIODS?.trim();
  if(!raw)return null;
  if(raw.length>1800)return [];
  const entries=raw.split(',').map(x=>x.trim());
  if(entries.length>118)return [];
  const dedup=new Map<string,TbJobScope>();
  for(const entry of entries){
    const match=/^(2000|7000):(\d{4})-(\d{2})$/.exec(entry);
    const scope=match&&parseTbJobScope({companyCode:match[1],fiscalYear:Number(match[2]),fiscalPeriod:Number(match[3])});
    if(!scope)return []; // No partial rollout after a configuration typo.
    if(scope.companyCode==='2000'&&env.COST_TB_2000_PRODUCTION_ENABLED!=='true')continue;
    if(scope.fiscalYear===2026&&scope.fiscalPeriod===11)continue;
    dedup.set(tbScopeKey(scope),scope);
  }
  return [...dedup.values()];
}

function canAdmitAdditionalTbScope(scope:TbJobScope, env:Config, now:Date) {
  if(!isProductionTbMultiPeriodEnabled(env)||!Number.isFinite(now.valueOf()))return false;
  if(scope.companyCode==='2000'&&env.COST_TB_2000_PRODUCTION_ENABLED!=='true')return false;
  if(scope.fiscalYear===2026&&scope.fiscalPeriod===11)return false;
  const wibDate=new Date(now.valueOf()+7*60*60*1000);
  if(scope.fiscalYear*12+scope.fiscalPeriod>wibDate.getUTCFullYear()*12+wibDate.getUTCMonth()+1)return false;
  const canary=canaryProductionTbScopes(env);
  return canary===null||canary.some(allowed=>tbScopeKey(allowed)===tbScopeKey(scope));
}

export function productionTbScopes(env: Config = process.env): TbJobScope[] {
  // Unknown future workers cannot make periods selectable until they advertise readiness.
  return legacyProductionTbScopes(env);
}

export function matchesProductionTbScope(scope: TbScope, env: Config = process.env, now=new Date()): boolean {
  const valid=parseTbJobScope({companyCode:scope.companyCode,fiscalYear:scope.fiscalYear,fiscalPeriod:scope.fiscalPeriod});
  if(!valid)return false;
  return productionTbScopes(env).some(allowed=>tbScopeKey(allowed)===tbScopeKey(valid))||
    canAdmitAdditionalTbScope(valid,env,now);
}

export function parseAdvertisedTbScopes(value:unknown): TbJobScope[] | null {
  if(!Array.isArray(value)||value.length>120)return null;
  const scopes=new Map<string,TbJobScope>();
  for(const entry of value){
    const item=parseTbJobScope(entry);
    if(!item)return null;
    scopes.set(tbScopeKey(item),item);
  }
  return [...scopes.values()];
}

export function advertisedProductionTbScopes(body: Record<string, unknown>, env: Config = process.env, now=new Date()): TbJobScope[] {
  if(!Object.prototype.hasOwnProperty.call(body,'tbSupportedPeriods')){
    const list=Array.isArray(body.tbCompanyCodes)?body.tbCompanyCodes:[body.tbCompanyCode];
    return legacyProductionTbScopes(env).filter(scope=>list.includes(scope.companyCode));
  }
  const scopes=parseAdvertisedTbScopes(body.tbSupportedPeriods);
  return scopes?.filter(scope=>matchesProductionTbScope(scope,env,now))??[];
}

export function advertisedProductionTbCompanies(body: Record<string, unknown>, env: Config = process.env) {
  return [...new Set(advertisedProductionTbScopes(body,env).map(scope=>scope.companyCode))];
}

/** Before a fresh report, preserve November compatibility and hide all additional periods. */
export function availableProductionTbScopes(scopes:unknown, checkedAt:Date|undefined, now=new Date(), env:Config=process.env):TbJobScope[] {
  if(!isProductionTbMultiPeriodEnabled(env))return legacyProductionTbScopes(env);
  const capabilities=checkedAt&&checkedAt<=now&&now.valueOf()-checkedAt.valueOf()<=180_000?parseAdvertisedTbScopes(scopes):null;
  return capabilities===null?legacyProductionTbScopes(env):capabilities.filter(scope=>matchesProductionTbScope(scope,env,now));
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

const TB_STAGING_PROJECT = 'hrphqahroytajufkfkxg';
const TB_STAGING_BUCKET = 'cost-tb-workbooks-staging';

/** Isolated Preview validation only; cannot point to the production DB, token, or bucket. */
export function tbRuntimeArchiveConfig(env: Config = process.env) {
  if (env.VERCEL_ENV !== 'preview') return productionTbArchiveConfig(env);
  if (env.COST_TB_MULTIPERIOD_STAGING_ENABLED !== 'true' ||
      env.COST_TB_PRODUCTION_ENABLED === 'true' || env.COST_TB_PRODUCTION_ARCHIVE_ACCESS) return null;
  const ref = TB_STAGING_PROJECT;
  const bucket = TB_STAGING_BUCKET;
  const deviceId = env.COST_TB_STAGING_DEVICE_ID ?? '';
  const access = env.COST_TB_STAGING_ARCHIVE_ACCESS ?? '';
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(deviceId) ||
      !/^[a-f0-9]{64}$/.test(access) || env.COST_TB_STAGING_ARCHIVE_BUCKET !== bucket) return null;
  try {
    const origin = `https://${ref}.supabase.co`;
    const storage = new URL(env.SUPABASE_URL ?? '');
    const db = new URL(env.DATABASE_URL ?? '');
    const user = decodeURIComponent(db.username);
    const correctDb = (db.hostname === `db.${ref}.supabase.co` && user === 'postgres') ||
      (/^aws-[0-9]+-ap-southeast-1\.pooler\.supabase\.com$/i.test(db.hostname) && user.endsWith(`.${ref}`));
    if (storage.href !== origin + '/' || !correctDb || !['postgresql:', 'postgres:'].includes(db.protocol) ||
        !db.password || db.pathname !== '/postgres' || db.hash || env.COST_TB_PREVIEW_DATABASE_URL) return null;
    return { origin, bucket, deviceId, access };
  } catch { return null; }
}
