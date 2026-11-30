import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createSnapshotReader} from '@/lib/balance-monitoring/snapshot-read.mjs';
import {queryReport} from '@/lib/balance-monitoring/analysis-query.mjs';
import {HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=300;
export async function GET(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;try{const movement=req.nextUrl.searchParams.get('movement');const reader=(movement==='Open'||movement==='Closed'||req.nextUrl.searchParams.get('compare')==='1')&&process.env.BALANCE_HYBRID_ENABLED==='true'?createSnapshotReader({db:prisma,storage:balanceArchiveStorage()}):null;const result=await queryReport({db:prisma,reader,params:req.nextUrl.searchParams});if(Buffer.byteLength(JSON.stringify(result))>3500000)throw new HybridError('Report terlalu besar; persempit filter',413);return NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}});}catch(e){if(e instanceof HybridError)return NextResponse.json({error:e.message},{status:e.status});return NextResponse.json({error:'Report belum tersedia; tidak ada nilai yang diasumsikan'}, {status:503});}}
