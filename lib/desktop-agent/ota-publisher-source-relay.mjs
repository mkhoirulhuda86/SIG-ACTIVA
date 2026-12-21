import { timingSafeEqual } from 'node:crypto';

const repo = 'mkhoirulhuda86/SIG-ACTIVA';
const repoId = 1196965553;
const workflow = 462274142;
const workflowPath = '.github/workflows/desktop-agent-ota-from-main.yml';
const api = 'https://api.github.com/repos/' + repo;
const stageMax = 3 * 1024 * 1024;
const jsonMax = 6 * 1024 * 1024;
const paths = new Set([
  'Run-DesktopAgent.ps1', 'Run-SettlementActual.ps1',
  'settlement/settlement_actual_adapter.py', 'settlement/settlement_test_adapter.py',
  'settlement/settlement_koc4_parallel.py',
]);
const sha = /^[a-f0-9]{40}$/;
const archiveHost = /^productionresultssa[0-9]+\.blob\.core\.windows\.net$/;
const secret = /^[a-zA-Z0-9_-]{43,128}$/;
const validId = x => typeof x === 'string' && /^[1-9][0-9]{0,14}$/.test(x);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const status = (code, reason) => Response.json({ reason }, { status: code, headers });
const unavailable = () => status(404, 'OTA_RELAY_NOT_AVAILABLE');
const proofDenied = () => status(409, 'OTA_UNVERIFIED_SOURCE');

function authorized(request, expected) {
  const actual = request.headers.get('authorization');
  if (!actual?.startsWith('Bearer ') || !secret.test(actual.slice(7))) return false;
  const x = Buffer.from(actual.slice(7)), y = Buffer.from(expected);
  return x.length === y.length && timingSafeEqual(x,y);
}

function parse(request) {
  const u = new URL(request.url);
  const pairs = [...u.searchParams.keys()];
  const op = u.searchParams.get('op');
  const allowed = {
    head: [], runs: [], compare: ['a','b'], run: ['id'],
    artifacts: ['id'], blob: ['commit','file'], download: ['id'],
  };
  if (!Object.hasOwn(allowed,op)) return null;
  const keys = new Set(['op', ...allowed[op]]);
  if (pairs.length !== keys.size || new Set(pairs).size !== keys.size ||
      pairs.some(k => !keys.has(k))) return null;
  const q = Object.fromEntries(u.searchParams);
  if (['run','artifacts','download'].includes(op) && !validId(q.id)) return null;
  if (op === 'compare' && (!sha.test(q.a) || !sha.test(q.b))) return null;
  if (op === 'blob' && (!sha.test(q.commit) || !paths.has(q.file))) return null;
  return q;
}

async function bounded(res, limit) {
  const declared = Number(res.headers.get('content-length') || 0);
  if ((declared && declared > limit) || !res.body) {
    await res.body?.cancel(); throw new Error('OTA_RELAY_BODY');
  }
  const reader = res.body.getReader(), chunks = [];
  let len = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks,len);
      len += value.byteLength;
      if (len > limit) throw new Error('OTA_RELAY_BODY');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function pinnedRun(r, id) {
  return Number(r?.id) === Number(id) && Number(r?.workflow_id) === workflow &&
    r?.repository?.id === repoId && r?.head_repository?.id === repoId &&
    r?.repository?.full_name === repo && r?.head_repository?.full_name === repo &&
    r?.path === workflowPath && r?.head_branch === 'main' && r?.event === 'push' &&
    sha.test(r?.head_sha || '');
}
function goodRun(r,id) {
  return pinnedRun(r,id) && r.status === 'completed' && r.conclusion === 'success';
}
function pinnedArtifact(a, r) {
  const w = a?.workflow_run;
  return a?.expired === false && a.name === 'desktop-agent-unsigned-' + r.head_sha &&
    w?.id === r.id && w?.repository_id === repoId && w?.head_repository_id === repoId &&
    w?.head_branch === 'main' && w?.head_sha === r.head_sha &&
    /^sha256:[a-f0-9]{64}$/.test(a?.digest || '');
}
function redactRun(r) {
  const {id, workflow_id, run_number, status, conclusion, event, head_branch, head_sha, path} = r;
  return {id, workflow_id, run_number, status, conclusion, event, head_branch, head_sha, path,
    repository:{id:repoId,full_name:repo},head_repository:{id:repoId,full_name:repo}};
}
function redactArtifact({id,name,expired,digest,workflow_run}) {
  const {id:runId,repository_id,head_repository_id,head_branch,head_sha} = workflow_run;
  return {id,name,expired,digest,workflow_run:{id:runId,repository_id,head_repository_id,head_branch,head_sha}};
}

/**
 * @param {Request} request
 * @param {{env?: Record<string, string | undefined>, fetcher?: typeof fetch}} [options]
 */
export async function serveOtaPublisherSource(request, { env, fetcher = fetch } = {}) {
  const bearer = env?.SIG_OTA_PUBLISHER_RELAY_KEY;
  const upstream = env?.SIG_OTA_PUBLISHER_GITHUB_READ_TOKEN;
  if (env?.SIG_OTA_PUBLISHER_RELAY !== '1' || env?.VERCEL_ENV !== 'production' ||
      !secret.test(bearer || '') || !upstream || !authorized(request,bearer)) return unavailable();
  if (request.method !== 'GET') return status(405, 'OTA_RELAY_METHOD');
  const q = parse(request);
  if (!q) return status(400,'OTA_RELAY_QUERY');
  const github = (path,redirect = 'error') => fetcher(api+path,{
    headers: { Authorization: 'Bearer '+upstream, Accept:'application/vnd.github+json',
      'User-Agent':'SIGActiva-OTA-Publisher', 'X-GitHub-Api-Version':'2022-11-28' },
    redirect, cache:'no-store', signal:AbortSignal.timeout(8000),
  });
  async function json(path) {
    const r = await github(path);
    if (!r.ok) { await r.body?.cancel(); throw new Error('OTA_RELAY_UPSTREAM'); }
    return JSON.parse((await bounded(r,jsonMax)).toString('utf-8'));
  }
  let body;
  try {
    switch(q.op) {
      case 'head': {
        const d = await json('/git/ref/heads/main');
        body = {ref:d.ref,object:{sha:d.object?.sha}};
        break;
      }
      case 'runs': {
        const d = await json('/actions/workflows/'+workflow+'/runs?branch=main&event=push&per_page=30');
        if (!Array.isArray(d.workflow_runs) || d.workflow_runs.length > 30 ||
            d.workflow_runs.some(r => !pinnedRun(r,r.id))) return proofDenied();
        body = {workflow_runs:d.workflow_runs.map(redactRun)};
        break;
      }
      case 'compare': {
        const d = await json('/compare/'+q.a+'...'+q.b+'?per_page=1');
        body = {status:d.status,merge_base_commit:{sha:d.merge_base_commit?.sha},
          files:d.files?.map(({filename,previous_filename})=>({filename,previous_filename}))};
        break;
      }
      case 'run': {
        const r = await json('/actions/runs/'+q.id);
        if (!goodRun(r,q.id)) return proofDenied();
        body = redactRun(r);
        break;
      }
      case 'artifacts': {
        const r = await json('/actions/runs/'+q.id);
        if (!goodRun(r,q.id)) return proofDenied();
        const d = await json('/actions/runs/'+q.id+'/artifacts?name=desktop-agent-unsigned-'+r.head_sha);
        if (!Array.isArray(d.artifacts) || d.artifacts.length !== 1 ||
            !pinnedArtifact(d.artifacts[0],r)) return proofDenied();
        body = {artifacts:d.artifacts.map(redactArtifact)};
        break;
      }
      case 'blob': {
        const f = 'scripts/desktop-agent/'+q.file;
        const d = await json('/contents/'+f+'?ref='+q.commit);
        if (d.type !== 'file' || d.path !== f || d.encoding !== 'base64' ||
            !sha.test(d.sha || '') || typeof d.content !== 'string' ||
            d.content.length > 2800000) return proofDenied();
        body = {type:d.type,path:d.path,encoding:d.encoding,sha:d.sha,content:d.content};
        break;
      }
      case 'download': {
        const a = await json('/actions/artifacts/'+q.id);
        const runId = String(a.workflow_run?.id);
        if (!validId(runId) || String(a.id) !== q.id) return proofDenied();
        const r = await json('/actions/runs/'+runId);
        if (!goodRun(r,runId) || !pinnedArtifact(a,r)) return proofDenied();
        const redirect = await github('/actions/artifacts/'+q.id+'/zip','manual');
        const location = redirect.headers.get('location');
        await redirect.body?.cancel();
        if (redirect.status !== 302 || !location || location.length > 4096) return proofDenied();
        const url = new URL(location);
        if (url.protocol !== 'https:' || !archiveHost.test(url.host) ||
            url.username || url.password || url.hash) return proofDenied();
        // No GitHub or publisher credentials are forwarded to storage.
        const raw = await fetcher(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
        if (!raw.ok) { await raw.body?.cancel(); return status(502,'OTA_RELAY_ARTIFACT'); }
        const bytes = await bounded(raw,stageMax);
        return new Response(bytes,{headers:{...headers,'Content-Type':'application/zip'}});
      }
      default: return unavailable();
    }
    return Response.json(body,{headers});
  } catch {
    // Do not return upstream payload, request URL, or signed storage grant.
    return status(502,'OTA_RELAY_UPSTREAM');
  }
}
