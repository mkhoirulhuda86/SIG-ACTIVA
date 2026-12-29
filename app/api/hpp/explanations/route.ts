import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSessionCookieName } from '@/lib/session';
import { verifyActiveSessionToken } from '@/lib/server-session';
import { canReadHpp, canManageHpp } from '@/lib/hpp/access';
import { validScope } from '@/lib/hpp/explanations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const select = { fiscalPeriod: true, explanation: true, currentRevision: true, previousRevision: true, revision: true } as const;
const reply = (body: unknown, status = 200) => NextResponse.json(body, {status, headers: {'Cache-Control':'private, no-store'}});
class RequestError extends Error { constructor(message: string, public status: number) { super(message); } }
function handle(e: unknown) {
  if (e instanceof RequestError) return reply({error:e.message},e.status);
  if (e && typeof e === 'object' && 'code' in e && ['P2002','P2034'].includes(String(e.code))) return reply({error:'Data berubah. Muat ulang penjelasan sebelum menyimpan.'},409);
  console.error('[HPP explanations]', e instanceof Error ? e.name : 'UnknownError');
  return reply({error:'Penjelasan HPP belum tersedia atau koneksi database gagal.'},503);
}
async function actor(req: NextRequest) {
  const s=await verifyActiveSessionToken(req.cookies.get(getSessionCookieName())?.value);
  if(!s) throw new RequestError('Unauthorized',401);
  const u=await prisma.user.findUnique({where:{id:s.uid},select:{id:true,role:true,isApproved:true,emailVerified:true}});
  if(!u?.isApproved || !u.emailVerified || u.role!==s.role || !canReadHpp(u.role)) throw new RequestError('Forbidden',403);
  return u;
}
export async function GET(req: NextRequest) {
  try {
    const user=await actor(req);
    const p=req.nextUrl.searchParams;
    const fiscalYear=Number(p.get('year')), materialCode=p.get('code')??'', plant=p.get('plant')??'';
    if(!validScope(fiscalYear,materialCode,plant)) throw new RequestError('Material, plant, atau tahun tidak valid.',400);
    const notes=await prisma.hppVarianceExplanation.findMany({where:{fiscalYear,materialCode,plant},select,orderBy:{fiscalPeriod:'asc'},take:12});
    return reply({notes,canEdit:canManageHpp(user.role)});
  } catch(e){return handle(e);}
}
export async function PUT(req: NextRequest) {
  try {
    if(req.headers.get('origin')!==req.nextUrl.origin) throw new RequestError('Invalid origin',403);
    const user=await actor(req);
    if(!canManageHpp(user.role)) throw new RequestError('Forbidden',403);
    if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new RequestError('JSON diperlukan',415);
    const reader=req.body?.getReader(); if(!reader) throw new RequestError('Body kosong',400);
    const chunks:Uint8Array[]=[]; let size=0;
    try { while(true){const {done,value}=await reader.read(); if(done)break; size+=value.byteLength; if(size>24000){await reader.cancel();throw new RequestError('Body terlalu besar',413);} chunks.push(value);} } finally {reader.releaseLock();}
    let raw:unknown;try{raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new RequestError('JSON tidak valid',400);}
    if(!raw || typeof raw!=='object') throw new RequestError('Body tidak valid',400);
    const b=raw as Record<string,unknown>;
    const {fiscalYear,materialCode,plant,fiscalPeriod,currentRevision,previousRevision,revision}=b;
    const explanation=typeof b.explanation==='string'?b.explanation.trim():'';
    if(typeof fiscalYear!=='number'||typeof materialCode!=='string'||typeof plant!=='string'||!validScope(fiscalYear,materialCode,plant)||
      typeof fiscalPeriod!=='number'||!Number.isInteger(fiscalPeriod)||fiscalPeriod<1||fiscalPeriod>12||
      typeof currentRevision!=='number'||!Number.isInteger(currentRevision)||currentRevision<1||
      (previousRevision!==null&&(typeof previousRevision!=='number'||!Number.isInteger(previousRevision)||previousRevision<1))||
      typeof revision!=='number'||!Number.isInteger(revision)||revision<0||!explanation||explanation.length>4000||explanation.includes('\u0000'))
      throw new RequestError('Periode, versi, atau penjelasan tidak valid (maks. 4000 karakter).',400);
    const scope={fiscalYear,materialCode,plant,fiscalPeriod};
    const saved=await prisma.$transaction(async tx=>{
      const activeUser=await tx.user.findUnique({where:{id:user.id},select:{role:true,isApproved:true,emailVerified:true}});
      if(!activeUser?.isApproved||!activeUser.emailVerified||!canManageHpp(activeUser.role))throw new RequestError('Forbidden',403);
      const versions=await tx.hppPeriodVersion.findMany({where:{fiscalYear,fiscalPeriod:{in:fiscalPeriod===1?[1]:[fiscalPeriod-1,fiscalPeriod]},isCurrent:true,publishedAt:{not:null}},select:{id:true,fiscalPeriod:true,revision:true}});
      const current=versions.find(v=>v.fiscalPeriod===fiscalPeriod);
      const previous=versions.find(v=>v.fiscalPeriod===fiscalPeriod-1);
      if(!current||current.revision!==currentRevision||(previous?.revision??null)!==previousRevision)throw new RequestError('Versi HPP berubah. Refresh dashboard sebelum menyimpan.',409);
      const observation=await tx.hppObservation.findUnique({where:{periodVersionId_materialCode_plant:{periodVersionId:current.id,materialCode,plant}},select:{cogm:true}});
      if(observation?.cogm==null)throw new RequestError('COGM periode ini belum tersedia.',400);
      const data={explanation,currentRevision,previousRevision,updatedBy:user.id};
      if(revision===0)return tx.hppVarianceExplanation.create({data:{...scope,...data},select});
      const updated=await tx.hppVarianceExplanation.updateMany({where:{...scope,revision},data:{...data,revision:{increment:1}}});
      if(updated.count!==1)throw new RequestError('Penjelasan sudah diubah user lain. Muat ulang sebelum menyimpan.',409);
      return tx.hppVarianceExplanation.findUniqueOrThrow({where:{fiscalYear_materialCode_plant_fiscalPeriod:scope},select});
    },{isolationLevel:'Serializable',timeout:10000});
    return reply({note:saved});
  } catch(e){return handle(e);}
}
