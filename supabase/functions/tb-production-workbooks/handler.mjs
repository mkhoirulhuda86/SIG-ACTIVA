import { createHash, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

const partitions = new Map([
  ['production', {origin:'https://qkduwopjxagzcdvzsddf.supabase.co',bucket:'cost-tb-workbooks-production'}],
  ['staging', {origin:'https://hrphqahroytajufkfkxg.supabase.co',bucket:'cost-tb-workbooks-staging'}],
]);
const maxBytes = 25 * 1024 * 1024;
const hex = /^[a-f0-9]{64}$/;
const pathFormat = /^(?:2000|7000)\/(?:20[0-9]{2}|2100)\/(?:[1-9]|1[0-2])\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/([a-f0-9]{64})\.xlsx$/;
const response = (data, status = 200) => Response.json(data, {status,headers:{'Cache-Control':'no-store'}});
const digest = value => createHash('sha256').update(value).digest();

export function makeWorkbookArchiveHandler({ accessDigest, storageKey, partition = 'production', january2000Stage2026 = false, exactJanuaryStageJob = null, request = globalThis.fetch }) {
  const config=partitions.get(partition);
  if(exactJanuaryStageJob!==null&&(partition!=='staging'||!january2000Stage2026||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(exactJanuaryStageJob)))
    return async ()=>response({error:'Storage unavailable'},503);
  if(!config)return async ()=>response({error:'Storage unavailable'},503);
  const {origin,bucket}=config;
  const storageApi=origin+'/storage/v1';
  const vault = (path, init = {}) => request(storageApi + path, {
    ...init, cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{apikey:storageKey, ...(!storageKey.startsWith('sb_secret_')?{authorization:'Bearer '+storageKey}:{}),...init.headers},
  });
  function safeUrl(raw, operation, path) {
    if (typeof raw !== 'string') throw new Error('Missing signed URL');
    const url=new URL(raw.startsWith('/object/')?storageApi+raw:raw,origin);
    if (url.origin!==origin||url.username||url.password||url.hash||
        url.pathname!==`/storage/v1/object/${operation}/${bucket}/${path}`||!url.searchParams.get('token'))
      throw new Error('Wrong signed URL');
    return url.href;
  }
  return async req => {
    if (req.method!=='POST') return response({error:'Method not allowed'},405);
    const access=req.headers.get('x-tb-archive-access')??'';
    if (!hex.test(access)||!hex.test(accessDigest)||!timingSafeEqual(digest(access),Buffer.from(accessDigest,'hex')))
      return response({error:'Unauthorized'},401);
    if (!storageKey) return response({error:'Storage unavailable'},503);
    try {
      if (Number(req.headers.get('content-length'))>512) return response({error:'Invalid request'},400);
      const raw=await req.text();
      if (raw.length>512) return response({error:'Invalid request'},400);
      const data=JSON.parse(raw), path=data?.path ?? '', match=typeof path==='string'&&pathFormat.exec(path);
      if (!match||!['upload','verify','download'].includes(data.action))return response({error:'Invalid request'},400);
      if(partition==='staging'){
        const [company,year,period,id]=path.split('/');
        if(exactJanuaryStageJob!==null&&(company!=='2000'||year!=='2026'||period!=='1'||id!==exactJanuaryStageJob))
          return response({error:'Invalid request'},400);
        if(period==='1'&&(!january2000Stage2026||company!=='2000'||year!=='2026'))
          return response({error:'Invalid request'},400);
      }
      const stored=`/object/authenticated/${bucket}/${path}`;
      if (data.action==='upload') {
        const uploaded=await vault(stored,{method:'HEAD'});
        if (uploaded.ok) return response({alreadyUploaded:true});
        const signed=await vault(`/object/upload/sign/${bucket}/${path}`,{
          method:'POST',headers:{'Content-Type':'application/json','x-upsert':'false'},body:'{}',
        });
        if(!signed.ok) return response({error:'Storage unavailable'},502);
        return response({uploadUrl:safeUrl((await signed.json()).url,'upload/sign',path)});
      }
      if (data.action==='download') {
        const signed=await vault(`/object/sign/${bucket}/${path}`,{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expiresIn:60}),
        });
        if(!signed.ok) return response({error:'Not found'},404);
        return response({downloadUrl:safeUrl((await signed.json()).signedURL,'sign',path)});
      }
      const object=await vault(stored);
      if(!object.ok||!object.body)return response({error:'Not found'},409);
      const reader=object.body.getReader(), hash=createHash('sha256');
      let size=0, signature=Buffer.alloc(0);
      try {
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          size+=value.byteLength;
          if(size>maxBytes)return response({error:'Too large'},413);
          if(signature.length<4)signature=Buffer.concat([signature,value.subarray(0,4-signature.length)]);
          hash.update(value);
        }
        if(!signature.equals(Buffer.from([0x50,0x4b,0x03,0x04]))||hash.digest('hex')!==match[1])
          return response({error:'Workbook does not match'},409);
        return response({size});
      }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    }catch{return response({error:'Archive unavailable'},502);}
  };
}
