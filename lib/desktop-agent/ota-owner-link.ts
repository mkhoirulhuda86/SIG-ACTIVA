import {createHash,randomBytes} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {isExactOtaPreview,isOtaPreviewLocked} from './ota-stage-safety.mjs';

export const OWNER_COOKIE='sig-ota-owner';
const TOKEN=/^[a-f0-9]{64}$/;
export const ownerConfig=(req:NextRequest)=>{
 const env=process.env;
 const host=env.VERCEL_URL;
 if(!isExactOtaPreview(env)||isOtaPreviewLocked(env)||env.DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED!=='1'||
    !host||!/^sig-?activa-[a-z0-9-]+\.vercel\.app$/.test(host)||req.nextUrl.origin!=='https://'+host)return null;
 return host;
};
export const ownerHash=(kind:'link'|'session',value:string)=>createHash('sha256').update('sig-ota-owner:'+kind+':'+value).digest('hex');
export const ownerReply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
export const sameOwnerOrigin=(req:NextRequest,host:string)=>req.headers.get('origin')==='https://'+host;
export function ownerSession(req:NextRequest){
 const value=req.cookies.get(OWNER_COOKIE)?.value??'';
 return TOKEN.test(value)?ownerHash('session',value):null;
}
export async function ownerRedeem(req:NextRequest,host:string){
 try{
  if(!sameOwnerOrigin(req,host)||req.headers.get('content-type')?.split(';')[0]!=='application/json'||!req.body)return ownerReply({ok:false},403);
  const reader=req.body.getReader();const decoder=new TextDecoder();let size=0,out='';
  try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>128){await reader.cancel();return ownerReply({ok:false},400);}out+=decoder.decode(x.value,{stream:true});}out+=decoder.decode();}
  finally{reader.releaseLock();}
  const data=JSON.parse(out);
  if(!data||Object.keys(data).length!==1||typeof data.token!=='string'||!TOKEN.test(data.token))return ownerReply({ok:false},400);
  const session=randomBytes(32).toString('hex');
  const [grant]=await prisma.$queryRaw<{accepted:boolean}[]>`SELECT desktop_ota.redeem_preview_owner_grant(${ownerHash('link',data.token)},${ownerHash('session',session)},${host}) AS accepted`;
  if(grant?.accepted!==true)return ownerReply({ok:false},403);
  const response=ownerReply({ok:true});
  response.cookies.set(OWNER_COOKIE,session,{secure:true,httpOnly:true,sameSite:'strict',path:'/ota-preview',maxAge:900});
  return response;
 }catch{return ownerReply({ok:false},403);}
}
