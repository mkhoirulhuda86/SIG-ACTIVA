import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireFinanceWrite } from '@/lib/api-auth';
import { code } from '@/lib/balance-monitoring/import-model.mjs';
export const dynamic='force-dynamic';
const error=(message:string,status=400)=>NextResponse.json({error:message},{status});
const text=(v:unknown,max:number)=>typeof v==='string'&&v.trim()&&v.trim().length<=max&&!/[\u0000-\u001f\u007f]/.test(v)?v.trim():null;
export async function GET(req:NextRequest){
 const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;
 const kind=req.nextUrl.searchParams.get('kind'),q=(req.nextUrl.searchParams.get('q')??'').slice(0,100),after=req.nextUrl.searchParams.get('after')??'';
 if(kind==='party'){
  const rows=await prisma.balancePartyMaster.findMany({where:{code:{gt:after},OR:[{code:{contains:q}},{name:{contains:q,mode:'insensitive'}},{category:{contains:q,mode:'insensitive'}}]},orderBy:{code:'asc'},take:101});
  return NextResponse.json({rows:rows.slice(0,100),next:rows.length>100?rows[99].code:null});
 }
 if(kind==='account'){
  const rows=await prisma.balanceAccountMaster.findMany({where:{gl:{gt:after},OR:[{gl:{contains:q}},{group:{contains:q,mode:'insensitive'}}]},orderBy:{gl:'asc'},take:101});
  return NextResponse.json({rows:rows.slice(0,100),next:rows.length>100?rows[99].gl:null});
 }
 if(kind==='unmapped'){
  const id=req.nextUrl.searchParams.get('id');
  if(!id||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return error('Import ID tidak valid');
  const run=await prisma.balanceSnapshot.findFirst({where:{id,state:'READY',reconciled:true,aggregateReady:true},select:{id:true}});
  if(!run)return error('Import READY tidak ditemukan',404);
  const rows=await prisma.$queryRaw`
    WITH missing AS (
      SELECT 'party' AS kind, CASE WHEN r."customerKey"<>'' THEN r."customerKey" ELSE r."vendorKey" END AS code,r.currency,r.gross AS exposure,r.lines
      FROM "balance_snapshot_aggregates" r
      WHERE r."snapshotId"=${id}::uuid AND (r."customerKey"='' OR r."vendorKey"='' OR r."customerKey"=r."vendorKey")
      AND (r."customerKey"<>'' OR r."vendorKey"<>'') AND NOT EXISTS(SELECT 1 FROM "balance_party_master" p WHERE p.code=CASE WHEN r."customerKey"<>'' THEN r."customerKey" ELSE r."vendorKey" END)
      UNION ALL
      SELECT 'account',r."glAccount",r.currency,r.gross,r.lines FROM "balance_snapshot_aggregates" r
      WHERE r."snapshotId"=${id}::uuid AND NOT EXISTS(SELECT 1 FROM "balance_account_master" a WHERE a.gl=r."glAccount")
    ) SELECT kind,code,currency,sum(lines)::int AS count,sum(exposure)::text AS exposure FROM missing GROUP BY kind,code,currency ORDER BY count DESC,kind,code,currency LIMIT 200`;
  return NextResponse.json({rows,limit:200});
 }
 return error('Jenis master tidak valid');
}
export async function POST(req:NextRequest){
 const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;
 try{
 const body=await req.text();if(Buffer.byteLength(body)>200000)return error('Payload terlalu besar',413);
 let v;try{v=JSON.parse(body);}catch{return error('JSON tidak valid');}
 if(!v||!['party','account'].includes(v.kind)||!Array.isArray(v.rows)||v.rows.length<1||v.rows.length>100)return error('Batch master 1–100 baris');
 const seen=new Set<string>();
 const normalized=v.rows.map((r:Record<string,unknown>)=>{
  if(!r||typeof r!=='object')throw Error('Baris tidak valid');
  const key=text(v.kind==='party'?r.code:r.gl,v.kind==='party'?80:40);
  if(!key||!(r.revision===null||typeof r.revision==='number'&&Number.isSafeInteger(r.revision)&&r.revision>0))throw Error('Kode/revisi tidak valid');
  const k=code(key);if(seen.has(k))throw Error('Kode duplikat');seen.add(k);
  if(v.kind==='party'){
   const name=text(r.name,255),category=text(r.category,100);if(!name||!category)throw Error('Nama dan kategori wajib');
   return {key:k,revision:r.revision,data:{name,category}};
  }
  const group=text(r.group,150),normalSide=r.normalSide;if(!group||(normalSide!=='D'&&normalSide!=='C'&&!(v.action==='preview'&&normalSide==null)))throw Error('Grouping dan normal balance wajib');
  return {key:k,revision:r.revision,data:{group,normalSide}};
 });
 if(v.action==='preview'){
   const keys:string[]=normalized.map((x:{key:string})=>x.key);
   const fresh:Record<string,unknown>[]=[],existing:string[]=[];let identical=0;
   if(v.kind==='party'){
     const before=await prisma.balancePartyMaster.findMany({where:{code:{in:keys}}});const by=new Map(before.map(x=>[x.code,x]));
     for(const x of normalized){const old=by.get(x.key);if(!old)fresh.push({code:x.key,...x.data,revision:null});else if(old.name===x.data.name&&old.category===x.data.category)identical++;else existing.push(x.key);}
   }else{
     const before=await prisma.balanceAccountMaster.findMany({where:{gl:{in:keys}}});const by=new Map(before.map(x=>[x.gl,x]));
     for(const x of normalized){const old=by.get(x.key);if(!old)fresh.push({gl:x.key,...x.data,revision:null});else if(old.group===x.data.group&&old.normalSide===x.data.normalSide)identical++;else existing.push(x.key);}
   }
   return NextResponse.json({fresh,existing,identical});
 }
 await prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'balance-master:'+v.kind}))::text`;
  for(const item of normalized){
   const before=v.kind==='party'?await tx.balancePartyMaster.findUnique({where:{code:item.key}}):await tx.balanceAccountMaster.findUnique({where:{gl:item.key}});
   if((before?.revision??null)!==item.revision)throw new Error('CONFLICT');
   const meta={revision:(before?.revision??0)+1,updatedBy:auth.user.uid,updatedAt:new Date()};
   const after=v.kind==='party'?await tx.balancePartyMaster.upsert({where:{code:item.key},create:{code:item.key,...(item.data as {name:string,category:string}),...meta},update:{...(item.data as {name:string,category:string}),...meta}}):await tx.balanceAccountMaster.upsert({where:{gl:item.key},create:{gl:item.key,...(item.data as {group:string,normalSide:string}),...meta},update:{...(item.data as {group:string,normalSide:string}),...meta}});
   await tx.balanceMasterAudit.create({data:{kind:v.kind,code:item.key,before:before?JSON.parse(JSON.stringify(before)):Prisma.DbNull,after:JSON.parse(JSON.stringify(after)),actorId:auth.user.uid}});
  }
 },{timeout:30000});
 return NextResponse.json({saved:normalized.length});
 }catch(e){
 if(e instanceof Error&&e.message==='CONFLICT')return error('Master sudah ada atau berubah. Refresh dan review sebelum menyimpan.',409);
 // Do not expose database errors or sensitive inputs.
 if(e instanceof Prisma.PrismaClientKnownRequestError||e instanceof Prisma.PrismaClientUnknownRequestError){console.error('balance master write failed',e.name);return error('Penyimpanan gagal',500);}
 return error('Master tidak valid atau gagal disimpan');
 }
}
