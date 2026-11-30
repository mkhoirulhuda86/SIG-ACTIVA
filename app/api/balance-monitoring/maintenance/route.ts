import {NextRequest,NextResponse} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import {prisma} from '@/lib/prisma';
import {balanceArchiveStorage} from '@/lib/balance-monitoring/archive-storage';
import {createSnapshotReader} from '@/lib/balance-monitoring/snapshot-read.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
const response=(v:unknown,status=200)=>NextResponse.json(v,{status,headers:{'Cache-Control':'private, no-store'}});
export async function GET(req:NextRequest){
 const secret=process.env.CRON_SECRET,provided=req.headers.get('authorization')??'';
 if(!secret||secret.length<24)return response({error:'Maintenance unavailable'},503);
 const want=Buffer.from('Bearer '+secret),actual=Buffer.from(provided);
 if(want.length!==actual.length||!timingSafeEqual(want,actual))return response({error:'Unauthorized'},401);
 if(process.env.BALANCE_HYBRID_ENABLED!=='true'||process.env.BALANCE_PURGE_ENABLED!=='true')return response({enabled:false});
 try{const reader=createSnapshotReader({db:prisma,storage:balanceArchiveStorage()}),start=Date.now();let removed=0,cycles=0;
  while(cycles<8&&Date.now()-start<210000){const r=await reader.purge({limit:32});if(!r.snapshotId)break;removed+=r.removed;cycles++;}return response({enabled:true,removed,cycles});
 }catch{return response({error:'Maintenance pending; safe to retry'},503);}
}
