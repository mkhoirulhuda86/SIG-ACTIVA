import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createSnapshotReader} from '@/lib/balance-monitoring/snapshot-read.mjs';
import {queryRaw} from '@/lib/balance-monitoring/raw-query.mjs';
import {HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
export async function GET(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;if(process.env.BALANCE_HYBRID_ENABLED!=='true')return NextResponse.json({error:'Pembacaan arsip belum diaktifkan'},{status:503});try{const r=await queryRaw({db:prisma,reader:createSnapshotReader({db:prisma,storage:balanceArchiveStorage()}),params:req.nextUrl.searchParams});const headers={'Cache-Control':'private, no-store'};if(r.catalog)return NextResponse.json(r.catalog,{headers});if(!r.bytes)throw Error('Missing archive response');return new NextResponse(new Uint8Array(r.bytes),{headers:{...headers,'Content-Type':'application/gzip'}});}catch(e){return NextResponse.json({error:e instanceof HybridError?e.message:'Raw snapshot belum tersedia'},{status:e instanceof HybridError?e.status:503});}}
