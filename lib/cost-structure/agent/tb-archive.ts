import 'server-only';
import { AgentError } from '@/lib/hpp/agent-server';
import type { TbJobScope } from './tb-preview';

const ORIGIN = 'https://hrphqahroytajufkfkxg.supabase.co';
const BUCKET = 'cost-tb-workbooks-preview';
const MAX = 25 * 1024 * 1024;
const hex = /^[a-f0-9]{64}$/;

export function archiveTbEnabled() {
  return process.env.VERCEL_ENV === 'preview' && process.env.COST_TB_PREVIEW === 'true' &&
    process.env.COST_TB_ARCHIVE_ENABLED === 'true';
}

export function tbArchivePath(scope: TbJobScope, id: string, digest: string) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) || !hex.test(digest))
    throw new AgentError('Identitas workbook tidak valid.', 400);
  return `${scope.companyCode}/${scope.fiscalYear}/${scope.fiscalPeriod}/${id}/${digest}.xlsx`;
}

async function archive(action: 'upload'|'download'|'verify', path: string) {
  const access = process.env.COST_TB_PREVIEW_ARCHIVE_ACCESS ?? '';
  if (!archiveTbEnabled() || !hex.test(access)) throw new AgentError('Storage workbook staging belum dikonfigurasi.',503);
  const res=await fetch(ORIGIN+'/functions/v1/tb-preview-workbooks',{
    method:'POST', headers:{'Content-Type':'application/json','x-tb-archive-access':access},
    body:JSON.stringify({action,path}),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),
  });
  if(!res.ok)throw new AgentError(action==='verify'?'Workbook asli belum tersedia atau tidak cocok.':'Storage workbook belum tersedia.',
    [404,409,413].includes(res.status)?res.status:502);
  return await res.json();
}

function signed(raw: unknown, action: 'sign'|'upload/sign', path: string) {
  if (typeof raw !== 'string' || !raw) throw new AgentError('Tautan workbook tidak tersedia.', 502);
  const url=new URL(raw);
  if (url.origin!==ORIGIN||url.username||url.password||url.hash||
    url.pathname!==`/storage/v1/object/${action}/${BUCKET}/${path}`||!url.searchParams.get('token'))
    throw new AgentError('Tautan workbook tidak valid.',502);
  return url;
}

export async function signTbWorkbookUpload(path: string) {
  const data=await archive('upload',path);
  if(data.alreadyUploaded===true)return {alreadyUploaded:true as const};
  return {uploadUrl:signed(data.uploadUrl,'upload/sign',path).href};
}
export async function verifyTbWorkbook(path: string) {
  const data=await archive('verify',path);
  if(!Number.isSafeInteger(data.size)||data.size<4||data.size>MAX)throw new AgentError('Ukuran workbook tidak valid.',409);
  return data.size as number;
}
export async function signTbWorkbookDownload(path: string, filename: string) {
  const data=await archive('download',path);
  const url=signed(data.downloadUrl,'sign',path);
  url.searchParams.set('download',filename);
  return url.href;
}
