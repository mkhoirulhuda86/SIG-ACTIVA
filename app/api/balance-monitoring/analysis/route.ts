import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {queryExecutive} from '@/lib/balance-monitoring/analysis-query.mjs';
import {HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
export async function GET(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;try{return NextResponse.json(await queryExecutive(prisma,req.nextUrl.searchParams),{headers:{'Cache-Control':'private, no-store'}});}catch(e){if(e instanceof HybridError)return NextResponse.json({error:e.message},{status:e.status});return NextResponse.json({error:'Query dashboard belum tersedia'},{status:503});}}
