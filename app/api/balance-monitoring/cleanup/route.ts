import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireAdmin} from '@/lib/api-auth';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createSnapshotReader} from '@/lib/balance-monitoring/snapshot-read.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
export async function POST(req:NextRequest){const auth=await requireAdmin(req);if('error' in auth)return auth.error;if(process.env.BALANCE_HYBRID_ENABLED!=='true'||process.env.BALANCE_PURGE_ENABLED!=='true')return NextResponse.json({error:'Cleanup belum diaktifkan'},{status:503});try{return NextResponse.json(await createSnapshotReader({db:prisma,storage:balanceArchiveStorage()}).purge({limit:16}));}catch{return NextResponse.json({error:'Cleanup belum selesai; aman untuk retry'},{status:503});}}
