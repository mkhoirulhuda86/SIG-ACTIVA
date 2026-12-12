import "server-only";
import type { WorkbookStorage } from "./types";
import { resolveSupabaseStorageSignedUrl } from "./signed-url";

const bucket =
  process.env.COST_STRUCTURE_STORAGE_BUCKET || "cost-structure-source";

function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error("Supabase Storage server configuration is incomplete");
  return { url: `${url.replace(/\/$/, "")}/storage/v1`, key };
}

async function storageFetch(path: string, init: RequestInit = {}) {
  const { url, key } = config();
  return fetch(`${url}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${key}`, apikey: key, ...init.headers },
  });
}

export const costStructureStorage: WorkbookStorage = {
  async upload(objectKey, bytes, contentType) {
    const response = await storageFetch(
      `/object/${bucket}/${encodeURI(objectKey)}`,
      {
        method: "POST",
        headers: { "content-type": contentType, "x-upsert": "false" },
        body: Buffer.from(bytes),
      },
    );
    if (!response.ok)
      throw new Error(`Storage upload failed (${response.status})`);
  },
  async createSignedUpload(objectKey) {
    const response = await storageFetch(
      `/object/upload/sign/${bucket}/${encodeURI(objectKey)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ upsert: false }),
      },
    );
    if (!response.ok)
      throw new Error(`Storage signed upload failed (${response.status})`);
    const data = (await response.json()) as { url?: string; token?: string };
    const signedUrl = resolveSupabaseStorageSignedUrl(
      config().url,
      data.url || "",
    );
    const token =
      data.token || new URL(signedUrl).searchParams.get("token") || "";
    if (!token)
      throw new Error("Supabase Storage did not return a signed upload token");
    return { signedUrl, token };
  },
  async download(objectKey) {
    const response = await storageFetch(
      `/object/${bucket}/${encodeURI(objectKey)}`,
    );
    if (!response.ok)
      throw new Error(`Storage download failed (${response.status})`);
    return new Uint8Array(await response.arrayBuffer());
  },
  async remove(objectKey) {
    const response = await storageFetch(`/object/${bucket}`, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prefixes: [objectKey] }),
    });
    if (!response.ok)
      throw new Error(`Storage remove failed (${response.status})`);
  },
  async exists(objectKey) {
    const slash = objectKey.lastIndexOf("/"),
      name = objectKey.slice(slash + 1);
    const response = await storageFetch(`/object/list/${bucket}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prefix: objectKey.slice(0, slash),
        search: name,
        limit: 1,
      }),
    });
    if (!response.ok)
      throw new Error(`Storage list failed (${response.status})`);
    const data = (await response.json()) as { name: string }[];
    return data.some((item) => item.name === name);
  },
};

/** Sign an existing, database-resolved final workbook. No server download/re-upload. */
export async function signUploadedTbWorkbook(objectKey: string, scope: string, version: number): Promise<string> {
  if (!/^[a-z0-9_-]+\/\d{4}\/(0[1-9]|1[0-2])$/i.test(scope) || !Number.isSafeInteger(version) ||
      version < 1 || !/^[a-z0-9_-]+$/i.test(bucket)) throw new Error('Invalid archive scope');
  const prefix = `cost-structure/${scope}/`;
  if (!objectKey.startsWith(prefix)) throw new Error('Archive outside its period');
  const base = objectKey.slice(prefix.length);
  if (!/^[a-z0-9 _().-]+\.(xlsx|xlsm)$/i.test(base) || base.includes('..')) throw new Error('Invalid archive file');
  const path = `/object/sign/${bucket}/${objectKey.split('/').map(encodeURIComponent).join('/')}`;
  const response = await storageFetch(path,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({expiresIn:60}),redirect:'error',cache:'no-store'});
  if(!response.ok)throw new Error('Archive is unavailable');
  const payload = await response.json() as { signedURL?: string };
  const api = new URL(config().url);
  const url = new URL(resolveSupabaseStorageSignedUrl(api.href,payload.signedURL??''));
  if(url.origin!==api.origin || url.pathname!==`/storage/v1${path}` || !url.searchParams.get('token') ||
      url.username || url.password || url.hash)throw new Error('Unexpected archive destination');
  url.searchParams.set('download',`TB-${scope.replaceAll('/','-')}-v${version}.${base.toLowerCase().endsWith('.xlsm')?'xlsm':'xlsx'}`);
  return url.href;
}
