import { OTA_STAGE_REF } from './ota-stage-safety.mjs';
/** @param {string|undefined} json @param {string} ref @param {string} release @param {string} digest @returns {string|null} */
export function signedStageObject(json, ref, release, digest) {
  if (ref !== OTA_STAGE_REF || !json || json.length > 12288 ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(release) ||
      !/^[0-9a-f]{64}$/.test(digest)) return null;
  const key=release+'/'+digest+'.zip';
  try {
    const map=JSON.parse(json);
    if (!map || typeof map !== 'object' || Array.isArray(map) || Object.keys(map).length > 3 ||
       !Object.hasOwn(map,key) || typeof map[key] !== 'string') return null;
    const u=new URL(map[key]);
    if (u.href !== map[key] || u.origin !== 'https://'+ref+'.supabase.co' ||
        u.username || u.password || u.hash ||
        u.pathname !== '/storage/v1/object/sign/desktop-agent-ota/'+key ||
        [...u.searchParams.keys()].join(',') !== 'token' ||
        !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2}$/.test(u.searchParams.get('token')??'')) return null;
    return u.href;
  } catch { return null; }
}
