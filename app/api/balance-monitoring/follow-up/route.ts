import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {requireFinanceWrite} from '@/lib/api-auth';
import {saveFollowUp} from '@/lib/balance-monitoring/follow-up.mjs';
import {HybridError} from '@/lib/balance-monitoring/hybrid-upload.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(req:NextRequest){const auth=await requireFinanceWrite(req);if('error' in auth)return auth.error;if(process.env.BALANCE_HYBRID_ENABLED!=='true')return NextResponse.json({error:'Maintenance catatan belum diaktifkan'},{status:503});
 try{if(Number(req.headers.get('content-length')??0)>40000)return NextResponse.json({error:'Catatan terlalu besar'},{status:413});const body=await req.text();if(Buffer.byteLength(body)>40000)return NextResponse.json({error:'Catatan terlalu besar'},{status:413});let input;try{input=JSON.parse(body);}catch{return NextResponse.json({error:'JSON tidak valid'},{status:400});}return NextResponse.json(await saveFollowUp(prisma,input,auth.user.uid),{headers:{'Cache-Control':'private, no-store'}});
 }catch(e){return NextResponse.json({error:e instanceof HybridError?e.message:'Catatan gagal disimpan'},{status:e instanceof HybridError?e.status:503});}}
