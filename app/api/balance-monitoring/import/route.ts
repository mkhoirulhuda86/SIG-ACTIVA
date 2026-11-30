import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireFinanceWrite } from '@/lib/api-auth';
import { RAW_SHEETS, RAW_FIELDS, rawRow, date } from '@/lib/balance-monitoring/import-model.mjs';
import { validateManifest, reconcile } from '@/lib/balance-monitoring/manifest.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const reply=(error:string,status=400)=>NextResponse.json({error},{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class InputError extends Error {}
function check(ok:unknown,message:string):asserts ok { if(!ok)throw new InputError(message); }
const day=(v:unknown)=>{try{check(typeof v==='string','Tanggal tidak valid');const d=date(v);check(d,'Tanggal wajib diisi');return new Date(d+'T00:00:00Z');}catch{throw new InputError('Tanggal tidak valid');}};
function validateRow(v:unknown,id:string):Prisma.BalanceRawRowCreateManyInput{
  check(v&&typeof v==='object','Baris tidak valid');
  const r=v as Record<string,unknown>;
  check(typeof r.sourceSheet==='string'&&RAW_SHEETS.includes(r.sourceSheet),'Sheet tidak valid');
  check(typeof r.sourceRow==='number'&&Number.isInteger(r.sourceRow)&&r.sourceRow>=3&&r.sourceRow<=1048576,'Nomor baris tidak valid');
  for(const field of RAW_FIELDS){const val=r[field];check(val===null||typeof val==='string'&&val.length<=32767&&!val.includes('\u0000'),'Field SAP tidak valid: '+field);}
  let parsed;
  try{parsed=rawRow(RAW_FIELDS.map(k=>({v:r[k]})),RAW_FIELDS.map((_,i)=>i),r.sourceSheet,r.sourceRow);}catch{throw new InputError('Data SAP tidak valid di '+r.sourceSheet+' baris '+r.sourceRow);}
  check(parsed,'Baris kosong');
  const raw=parsed as Record<string,string|number|null>;
  const get=(k:string)=>String(raw[k]??'');
  for(const [k,max] of Object.entries({companyCode:20,documentNumber:40,glAccount:40,customerKey:80,vendorKey:80,localCurrency:10}))check(get(k).length<=max,'Panjang field tidak valid: '+k);
  return {importId:id,sourceSheet:r.sourceSheet,sourceRow:r.sourceRow,companyCode:get('companyCode'),documentNumber:get('documentNumber'),glAccount:get('glAccount'),customerKey:get('customerKey'),vendorKey:get('vendorKey'),postingDate:day(raw.postingDate),clearingDate:raw.clearingDate?day(raw.clearingDate):null,amountLocal:get('amountLocal'),localCurrency:get('localCurrency'),raw:raw as Prisma.InputJsonObject};
}
export async function GET(req:NextRequest){
  const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;
  const rows=await prisma.balanceImport.findMany({where:{ownerId:auth.user.uid},orderBy:{createdAt:'desc'},take:30,select:{id:true,baseline:true,movement:true,sourceName:true,expected:true,received:true,state:true,createdAt:true,readyAt:true}});
  return NextResponse.json({rows});
}
export async function POST(req:NextRequest){
  const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;
  try{
    const length=Number(req.headers.get('content-length')??0);
    if(length>2_000_000)return reply('Batch terlalu besar',413);
    const body=await req.text();if(Buffer.byteLength(body)>2_000_000)return reply('Batch terlalu besar',413);
    let v;try{v=JSON.parse(body);}catch{return reply('JSON tidak valid');}
    check(v&&typeof v==='object','Payload tidak valid');
    if(v.action==='start'){
      check(typeof v.requestId==='string'&&uuid.test(v.requestId),'Request ID tidak valid');
      const baseline=day(v.baseline),movement=day(v.movement);check(movement>=baseline,'Movement sebelum baseline');
      check(typeof v.sourceName==='string'&&v.sourceName.trim()&&v.sourceName.length<=255,'Nama sumber tidak valid');
      let manifest;try{manifest=validateManifest(v.expected,v.expectedTotals);}catch{throw new InputError('Manifest jumlah/nominal tidak valid');}
      const id:string=v.requestId;
      await prisma.balanceImport.createMany({data:[{id,baseline,movement,sourceName:v.sourceName,expected:manifest.counts,expectedTotals:manifest.totals,received:{},ownerId:auth.user.uid}],skipDuplicates:true});
      const old=await prisma.balanceImport.findUnique({where:{id}});
      if(!old||old.ownerId!==auth.user.uid)return reply('Import tidak ditemukan',404);
      let same=false;try{const prior=validateManifest(old.expected,old.expectedTotals);same=JSON.stringify(prior.counts)===JSON.stringify(manifest.counts)&&reconcile(manifest.counts,manifest.totals,prior.totals);}catch{}
      if(!same||+old.baseline!==+baseline||+old.movement!==+movement||old.sourceName!==v.sourceName)return reply('Request ID sudah digunakan dengan manifest berbeda',409);
      return NextResponse.json({id});
    }
    check(typeof v.id==='string'&&uuid.test(v.id),'Import ID tidak valid');
    const id:string=v.id;
    if(v.action==='batch'){
      check(Number.isInteger(v.batchNo)&&v.batchNo>=0&&v.batchNo<=10000,'Batch ID tidak valid');
      check(Array.isArray(v.rows)&&v.rows.length>0&&v.rows.length<=500,'Batch maksimal 500 baris');
      const rows=v.rows.map((r:unknown)=>validateRow(r,id));
      const digest=createHash('sha256').update(JSON.stringify(v.rows)).digest('hex');
      return await prisma.$transaction(async tx=>{
        const locked=await tx.$queryRaw<{ownerId:number,state:string,expected:Record<string,number>,received:Record<string,number>,expectedTotals:Prisma.JsonValue}[]>`SELECT "ownerId","state","expected","received","expectedTotals" FROM "balance_imports" WHERE "id"=${id}::uuid FOR UPDATE`;
        const upload=locked[0];if(!upload||upload.ownerId!==auth.user.uid)return reply('Import tidak ditemukan',404);
        const old=await tx.balanceImportBatch.findUnique({where:{importId_batchNo:{importId:id,batchNo:v.batchNo}}});
        if(old)return old.digest===digest?NextResponse.json({accepted:old.rowCount,retry:true}):reply('Batch ID sudah digunakan dengan data berbeda',409);
        if(upload.state!=='STAGING')return reply('Import tidak dapat diubah',409);
        const used=new Map(Object.entries(upload.received));
        for(const row of rows){const n=(used.get(row.sourceSheet)??0)+1;if(n>(upload.expected[row.sourceSheet]??0))return reply('Jumlah baris melebihi manifest',409);used.set(row.sourceSheet,n);}
        await tx.balanceRawRow.createMany({data:rows});
        await tx.balanceImportBatch.create({data:{importId:id,batchNo:v.batchNo,digest,rowCount:rows.length}});
        await tx.balanceImport.update({where:{id},data:{received:Object.fromEntries(used)}});
        return NextResponse.json({accepted:rows.length});
      },{timeout:30000});
    }
    if(v.action==='finish'||v.action==='cancel')return await prisma.$transaction(async tx=>{
      const [u]=await tx.$queryRaw<{ownerId:number,state:string,expected:Record<string,number>,received:Record<string,number>,expectedTotals:Prisma.JsonValue}[]>`SELECT "ownerId","state","expected","received","expectedTotals" FROM "balance_imports" WHERE "id"=${id}::uuid FOR UPDATE`;
      if(!u||u.ownerId!==auth.user.uid)return reply('Import tidak ditemukan',404);
      if(v.action==='finish'&&u.state==='READY')return NextResponse.json({state:'READY',partial:RAW_SHEETS.some(s=>!(s in u.expected))});
      if(u.state!=='STAGING')return reply('Import tidak dapat diubah',409);
      if(v.action==='cancel'){await tx.balanceImport.update({where:{id},data:{state:'CANCELLED'}});return NextResponse.json({state:'CANCELLED'});}
      if(Object.entries(u.expected).some(([s,n])=>(u.received[s]??0)!==n))return reply('Manifest jumlah belum terpenuhi',409);
      const actual=await tx.$queryRaw<{sheet:string;currency:string;count:number;signed:string;gross:string}[]>`SELECT "sourceSheet" AS sheet,"localCurrency" AS currency,count(*)::int AS count,sum("amountLocal")::text AS signed,sum(abs("amountLocal"))::text AS gross FROM "balance_raw_rows" WHERE "importId"=${id}::uuid GROUP BY 1,2`;
      if(!reconcile(u.expected,u.expectedTotals,actual))return reply('Rekonsiliasi jumlah/nominal database tidak sesuai manifest',409);
      const got=u.received;
      await tx.balanceImport.update({where:{id},data:{state:'READY',readyAt:new Date()}});
      return NextResponse.json({state:'READY',counts:got,partial:RAW_SHEETS.some(s=>!(s in u.expected))});
    },{timeout:30000});
    return reply('Action tidak dikenal');
  }catch(e){
    if(e instanceof InputError)return reply(e.message);
    if(e instanceof Prisma.PrismaClientKnownRequestError&&e.code==='P2002')return reply('Baris sumber atau batch duplikat',409);
    console.error('balance import failed',e instanceof Error?e.name:'unknown');return reply('Import gagal. Data aktif tidak berubah.',500);
  }
}
