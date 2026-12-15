import type {NextRequest} from 'next/server';
import {prisma} from '@/lib/prisma';
import {ownerConfig,ownerReply,ownerSession,sameOwnerOrigin} from '@/lib/desktop-agent/ota-owner-link';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(req:NextRequest){
 const host=ownerConfig(req),session=ownerSession(req);
 if(!host||!session)return ownerReply({status:'UNAVAILABLE'},404);
 try{const [r]=await prisma.$queryRaw<{status:string}[]>`SELECT desktop_ota.preview_owner_status(${session},${host}) AS status`;
 const status=r?.status??'UNAVAILABLE';
 return ownerReply({status:['READY_1','PENDING_1','READY_2','PENDING_2','COMPLETE','BLOCKED'].includes(status)?status:'UNAVAILABLE'});}
 catch{return ownerReply({status:'UNAVAILABLE'},403);}
}
export async function POST(req:NextRequest){
 const host=ownerConfig(req),session=ownerSession(req);
 const action=req.headers.get('x-ota-owner-action');
 const ordinal=action==='queue-1'?1:action==='queue-2'?2:null;
 if(!host||!session||!sameOwnerOrigin(req,host)||ordinal===null||
    req.body||process.env.DESKTOP_AGENT_OTA_ENABLED!=='1')return ownerReply({status:'UNAVAILABLE'},403);
 try{const [r]=await prisma.$queryRaw<{accepted:boolean}[]>`SELECT desktop_ota.assign_preview_owner_grant(${session},${host},${ordinal}::integer) AS accepted`;
 return r?.accepted===true?ownerReply({status:ordinal===1?'PENDING_1':'PENDING_2'},202):ownerReply({status:'UNAVAILABLE'},409);}
 catch{return ownerReply({status:'UNAVAILABLE'},403);}
}
