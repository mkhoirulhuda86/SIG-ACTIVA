import { NextRequest, NextResponse } from 'next/server';
import { randomUUID, createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireFinanceWrite } from '@/lib/api-auth';
import { RAW_SHEETS, RAW_FIELDS, rawRow, date } from '@/lib/balance-monitoring/import-model.mjs';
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
  for(const field of RAW_FIELDS){const val=r[field];check(val===null||typeof val==='string'&&val.length<=4000&&!val.includes('\u0000'),'Field SAP tidak valid: '+field);}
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
  const rows=await prisma.balanceImport.findMany({where:{ownerId:auth.user.uid},orderBy:{createdAt:'desc'},take:30,select:{id:true,baseline:true,movement:true,sourceName:true,expected:true,state:true,createdAt:true,readyAt:true}});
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
      const baseline=day(v.baseline),movement=day(v.movement);check(movement>=baseline,'Movement sebelum baseline');
      check(typeof v.sourceName==='string'&&v.sourceName.trim()&&v.sourceName.length<=255,'Nama sumber tidak valid');
      check(v.expected&&typeof v.expected==='object'&&!Array.isArray(v.expected),'Manifest tidak valid');
      const entries=Object.entries(v.expected);
      check(entries.length>0&&entries.every(([k,n])=>RAW_SHEETS.includes(k)&&typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=1048574),'Manifest tidak valid');
      const total=entries.reduce((a,[,n])=>a+Number(n),0);check(total>0&&total<=1_000_000,'Jumlah baris tidak valid');
      const row=await prisma.balanceImport.create({data:{id:randomUUID(),baseline,movement,sourceName:v.sourceName,expected:v.expected,ownerId:auth.user.uid}});
      return NextResponse.json({id:row.id});
    }
    check(typeof v.id==='string'&&uuid.test(v.id),'Import ID tidak valid');
    const id:string=v.id;
    if(v.action==='batch'){
      check(Number.isInteger(v.batchNo)&&v.batchNo>=0&&v.batchNo<=10000,'Batch ID tidak valid');
      check(Array.isArray(v.rows)&&v.rows.length>0&&v.rows.length<=500,'Batch maksimal 500 baris');
      const rows=v.rows.map((r:unknown)=>validateRow(r,id));
      const digest=createHash('sha256').update(JSON.stringify(v.rows)).digest('hex');
      return await prisma.$transaction(async tx=>{
        const locked=await tx.$queryRaw<{ownerId:number,state:string,expected:Record<string,number>}[]>`SELECT "ownerId","state","expected" FROM "balance_imports" WHERE "id"=${id}::uuid FOR UPDATE`;
        const upload=locked[0];if(!upload||upload.ownerId!==auth.user.uid)return reply('Import tidak ditemukan',404);
        const old=await tx.balanceImportBatch.findUnique({where:{importId_batchNo:{importId:id,batchNo:v.batchNo}}});
        if(old)return old.digest===digest?NextResponse.json({accepted:old.rowCount,retry:true}):reply('Batch ID sudah digunakan dengan data berbeda',409);
        if(upload.state!=='STAGING')return reply('Import tidak dapat diubah',409);
        const counts=await tx.balanceRawRow.groupBy({by:['sourceSheet'],where:{importId:id},_count:{_all:true}});
        const used=new Map(counts.map(c=>[c.sourceSheet,c._count._all]));
        for(const row of rows){const n=(used.get(row.sourceSheet)??0)+1;if(n>(upload.expected[row.sourceSheet]??0))return reply('Jumlah baris melebihi manifest',409);used.set(row.sourceSheet,n);}
        await tx.balanceRawRow.createMany({data:rows});
        await tx.balanceImportBatch.create({data:{importId:id,batchNo:v.batchNo,digest,rowCount:rows.length}});
        return NextResponse.json({accepted:rows.length});
      },{timeout:30000});
    }
    if(v.action==='finish'||v.action==='cancel')return await prisma.$transaction(async tx=>{
      const [u]=await tx.$queryRaw<{ownerId:number,state:string,expected:Record<string,number>}[]>`SELECT "ownerId","state","expected" FROM "balance_imports" WHERE "id"=${id}::uuid FOR UPDATE`;
      if(!u||u.ownerId!==auth.user.uid)return reply('Import tidak ditemukan',404);
      if(v.action==='finish'&&u.state==='READY')return NextResponse.json({state:'READY'});
      if(u.state!=='STAGING')return reply('Import tidak dapat diubah',409);
      if(v.action==='cancel'){await tx.balanceImport.update({where:{id},data:{state:'CANCELLED'}});return NextResponse.json({state:'CANCELLED'});}
      const counts=await tx.balanceRawRow.groupBy({by:['sourceSheet'],where:{importId:id},_count:{_all:true}});
      const got=Object.fromEntries(counts.map(c=>[c.sourceSheet,c._count._all]));
      if(Object.entries(u.expected).some(([sheet,n])=>(got[sheet]??0)!==n))return NextResponse.json({error:'Manifest belum terpenuhi',counts:got},{status:409});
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
