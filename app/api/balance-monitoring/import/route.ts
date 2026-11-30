import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createHybridUpload,HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const reply=(error:string,status:number)=>NextResponse.json({error},{status});
export async function GET(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;try{return NextResponse.json(await createHybridUpload({db:prisma,storage:null}).list(auth.user.uid));}catch{return reply('Database snapshot belum siap',503);}}
export async function POST(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;
 if(process.env.BALANCE_HYBRID_ENABLED!=='true')return reply('Upload hybrid belum diaktifkan',503);
 try{const length=Number(req.headers.get('content-length')??0);if(length>1600000)return reply('Partisi terlalu besar',413);const body=await req.text();if(Buffer.byteLength(body)>1600000)return reply('Partisi terlalu besar',413);let payload;try{payload=JSON.parse(body);}catch{return reply('JSON transport tidak valid',400);}return NextResponse.json(await createHybridUpload({db:prisma,storage:balanceArchiveStorage()}).dispatch(payload,auth.user.uid));}catch(e){if(e instanceof HybridError)return reply(e.message,e.status);console.error('Balance hybrid operation failed',e instanceof Error?e.name:'unknown');return reply('Proses hybrid gagal; snapshot aktif tidak berubah',503);}}
