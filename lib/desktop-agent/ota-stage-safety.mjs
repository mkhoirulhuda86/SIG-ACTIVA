// Shared by the build proof, Prisma runtime, OTA routes and Preview middleware.
export const OTA_PREVIEW_BRANCH = 'feat/desktop-agent-ota-staging';
export const OTA_STAGE_REF = 'hrphqahroytajufkfkxg';
const stageApi = 'https://' + OTA_STAGE_REF + '.supabase.co';
const stageAccount = 'sig_ota_preview_runtime.' + OTA_STAGE_REF;
const stockPooler = /^aws-[0-9]{1,2}-ap-southeast-1\.pooler\.supabase\.com$/;

/** @param {NodeJS.ProcessEnv} env */
export function isOtaPreviewCandidate(env) {
  return env.VERCEL_GIT_COMMIT_REF === OTA_PREVIEW_BRANCH ||
    [
      env.DESKTOP_AGENT_OTA_STAGING_REF, env.DESKTOP_AGENT_OTA_ENABLED,
      env.DESKTOP_AGENT_OTA_PROBE_ONLY, env.DESKTOP_AGENT_OTA_KEY_ID,
      env.DESKTOP_AGENT_OTA_PUBLIC_KEY, env.DESKTOP_AGENT_OTA_CANARY_DEVICES,
      env.DESKTOP_AGENT_OTA_ADMIN_UID, env.DESKTOP_AGENT_OTA_STAGING_STORAGE_TOKEN,
      env.DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED, env.DESKTOP_AGENT_OTA_STAGING_SIGNED_OBJECTS,
      env.DESKTOP_AGENT_OTA_STAGING_DB_CA, env.DESKTOP_AGENT_OTA_DB_PASSWORD,
    ].some(value => value !== undefined);
}

/** @param {NodeJS.ProcessEnv} env */
export function isExactOtaPreview(env) {
  return env.VERCEL === '1' && env.VERCEL_ENV === 'preview' &&
    env.VERCEL_GIT_COMMIT_REF === OTA_PREVIEW_BRANCH &&
    env.DESKTOP_AGENT_OTA_STAGING_REF === OTA_STAGE_REF;
}

/** @param {NodeJS.ProcessEnv} env */
export function isOtaPreviewLocked(env) {
  // An unrelated, identified Vercel branch is not a canary app.
  if (env.VERCEL_GIT_COMMIT_REF && env.VERCEL_GIT_COMMIT_REF !== OTA_PREVIEW_BRANCH) return false;
  return isOtaPreviewCandidate(env) &&
    (!isExactOtaPreview(env) || env.DESKTOP_AGENT_OTA_PROBE_ONLY !== '0');
}

/** @param {string | undefined} value @returns {string | null} */
export function verifiedOtaStageDatabaseUrl(value) {
  if (!value || value.trim() !== value || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.pathname !== '/postgres' ||
        url.hash || !decodeURIComponent(url.password)) return null;
    const account = decodeURIComponent(url.username);
    if (!stockPooler.test(url.hostname) || account !== 'postgres.' + OTA_STAGE_REF || url.port !== '5432') return null;
    const parameters = new Set();
    for (const [key, setting] of url.searchParams) {
      if (parameters.has(key)) return null;
      parameters.add(key);
      if (key === 'sslmode' && ['require', 'verify-full'].includes(setting)) continue;
      if (key === 'pgbouncer' && ['true', 'false'].includes(setting)) continue;
      if (['connection_limit','connect_timeout','pool_timeout'].includes(key) &&
          /^[1-9]\d{0,2}$/.test(setting) && Number(setting) <= 120) continue;
      return null;
    }
    url.searchParams.set('sslmode', 'verify-full');
    return url.toString();
  } catch {
    return null;
  }
}

/** @param {string | undefined} value */
function isRecognizableForeignRef(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    const directRef = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname)?.[1];
    if (directRef) return directRef !== OTA_STAGE_REF;
    if (/^aws-[0-9]{1,2}-[a-z]{2}(?:-[a-z]+)+-\d+\.pooler\.supabase\.com$/.test(url.hostname)) {
      const poolRef = /^[a-zA-Z_][a-zA-Z0-9_]*\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username))?.[1];
      if (poolRef) return poolRef !== OTA_STAGE_REF;
    }
  } catch {
    // Do not emit dynamic exception or connection data.
  }
  return false;
}

/** @param {string | undefined} value @returns {string | null} */
function stagingCaPem(value) {
  if (!value || value.length > 16000) return null;
  const pem = value.trim();
  return /^(?:-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]{4,80}\r?\n)+-----END CERTIFICATE-----(?:\r?\n|$))+$/.test(pem) ? pem : null;
}

/** @param {string | undefined} value */
function stagePassword(value) {
  return typeof value === 'string' && value.length >= 24 && value.length <= 256 &&
    !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}

/** Fixed build-only diagnostic names; never return values or errors.
 * @param {NodeJS.ProcessEnv} env
 */
export function otaStageConfigurationCode(env) {
  if (!isExactOtaPreview(env)) return 'ENV_METADATA';
  if (!verifiedOtaStageDatabaseUrl(env.DATABASE_URL)) {
    return isRecognizableForeignRef(env.DATABASE_URL) ? 'FOREIGN_DB_REF' : 'URL_SHAPE';
  }
  if (env.SUPABASE_URL !== stageApi && env.SUPABASE_URL !== stageApi + '/') return 'STAGE_STORAGE_SCOPE';
  if (!stagingCaPem(env.DESKTOP_AGENT_OTA_STAGING_DB_CA)) return 'STAGE_TRUST_CHAIN';
  if (!stagePassword(env.DESKTOP_AGENT_OTA_DB_PASSWORD)) return 'STAGE_ROLE_SECRET';
  return null;
}

/** @param {NodeJS.ProcessEnv} env @returns {string | undefined} */
export function guardOtaPreviewDatabaseUrl(env) {
  if (!isOtaPreviewCandidate(env)) return env.DATABASE_URL;
  if (otaStageConfigurationCode(env)) throw new Error('OTA_PREVIEW_CONFIGURATION_REJECTED');
  return verifiedOtaStageDatabaseUrl(env.DATABASE_URL) ?? undefined;
}

/** @param {NodeJS.ProcessEnv} env */
export function guardOtaPreviewDatabaseConfig(env) {
  const connectionString = guardOtaPreviewDatabaseUrl(env);
  if (!isOtaPreviewCandidate(env)) return {connectionString};
  const ca = stagingCaPem(env.DESKTOP_AGENT_OTA_STAGING_DB_CA);
  const password = stagePassword(env.DESKTOP_AGENT_OTA_DB_PASSWORD);
  if (!ca || !connectionString || !password) throw new Error('OTA_PREVIEW_CONFIGURATION_REJECTED');
  const url = new URL(connectionString);
  // node-postgres would override the separate ssl options if sslmode remained in the URI.
  // The URI has already been validated; SSL now pins the staging CA and verifies hostname.
  url.username = stageAccount;
  url.password = encodeURIComponent(password);
  url.searchParams.delete('sslmode');
  return {connectionString:url.toString(), ssl:{ca, rejectUnauthorized:true, servername:url.hostname}};
}
