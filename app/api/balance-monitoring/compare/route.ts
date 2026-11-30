import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createSnapshotReader} from '@/lib/balance-monitoring/snapshot-read.mjs';
import {queryComparison} from '@/lib/balance-monitoring/analysis-query.mjs';
import {HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=300;
export async function GET(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;if(process.env.BALANCE_HYBRID_ENABLED!=='true')return NextResponse.json({error:'Pembacaan arsip belum diaktifkan'},{status:503});try{return NextResponse.json(await queryComparison({db:prisma,reader:createSnapshotReader({db:prisma,storage:balanceArchiveStorage()}),params:req.nextUrl.searchParams}),{headers:{'Cache-Control':'private, no-store'}});}catch(e){if(e instanceof HybridError)return NextResponse.json({error:e.message},{status:e.status});return NextResponse.json({error:'Komparasi arsip gagal; tidak ada status closed yang diasumsikan'},{status:503});}}
