import { isExactOtaPreview, isOtaPreviewLocked } from './ota-stage-safety.mjs';

/** @param {NodeJS.ProcessEnv} env @param {string} origin @param {string} path @param {string} method @returns {200|404|503|null} */
export function otaPreviewRouteStatus(env, origin, path, method) {
  if (isOtaPreviewLocked(env)) return 503;
  if (!isExactOtaPreview(env)) return null;
  const host = env.VERCEL_URL;
  if (!host || !/^sig-?activa-[a-z0-9-]+\.vercel\.app$/.test(host) || origin !== 'https://' + host) return 404;

  if (env.DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED === '1' &&
      ((path === '/ota-preview' && method === 'GET') ||
       (path === '/ota-preview/redeem' && method === 'POST') ||
       (path === '/ota-preview/session' && (method === 'GET' || method === 'POST')))) return 200;
  if (env.DESKTOP_AGENT_OTA_ENABLED === '1' && method === 'POST' &&
      (path === '/api/desktop-agent/ota' || path === '/api/desktop-agent/ota/artifact')) return 200;

  return 404;
}
