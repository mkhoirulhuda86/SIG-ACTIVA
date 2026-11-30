// Storage transport invoked ONLY by server-side code. Never pass a key to the browser.
const objectKeyPattern=/^balance\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9]{6}\.csv\.gz$/i;
const cap=3*1024*1024;
function validateKey(key){if(typeof key!=='string'||!objectKeyPattern.test(key))throw Error('Invalid balance archive object key');return key;}
export function createPrivateArchiveStorage({url,serviceKey,bucket,fetchImpl=fetch}){
 const root=new URL(url);if(root.protocol!=='https:'||root.username||root.password||root.search||root.hash||root.pathname!=='/'||!serviceKey||!/^[-a-z0-9]{3,63}$/.test(bucket))throw Error('Invalid archive storage config');
 const base=root.origin+'/storage/v1';
 const call=(path,init={})=>fetchImpl(base+path,{...init,redirect:'error',cache:'no-store',headers:{authorization:'Bearer '+serviceKey,apikey:serviceKey,...init.headers}});
 let privateCheck;async function assertPrivate(){if(!privateCheck)privateCheck=(async()=>{const r=await call('/bucket/'+bucket);if(!r.ok)throw Error('Archive bucket not available ('+r.status+')');const d=await r.json();if(d.public!==false)throw Error('Archive bucket must be private');})();try{await privateCheck;}catch(e){privateCheck=undefined;throw e;}}
 async function upload(key,bytes){validateKey(key);if(!(bytes instanceof Uint8Array)||bytes.byteLength<1||bytes.byteLength>cap)throw Error('Archive upload size invalid');await assertPrivate();const r=await call('/object/'+bucket+'/'+key,{method:'POST',headers:{'content-type':'application/gzip','x-upsert':'false'},body:bytes});if(!r.ok)throw Error('Archive upload failed ('+r.status+')');}
 async function download(key,expectedSize){validateKey(key);if(!Number.isInteger(expectedSize)||expectedSize<1||expectedSize>cap)throw Error('Archive expected size invalid');await assertPrivate();const r=await call('/object/'+bucket+'/'+key);if(!r.ok||!r.body)throw Error('Archive download failed ('+r.status+')');const reader=r.body.getReader(),chunks=[];let count=0;try{for(;;){const {value,done}=await reader.read();if(done)break;count+=value.byteLength;if(count>expectedSize)throw Error('Archive download exceeds expected size');chunks.push(value);}if(count!==expectedSize)throw Error('Archive download size mismatch');const out=new Uint8Array(count);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.byteLength;}return out;}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}}
 // Caller must hold a verified deletion lease and confirm object is no longer a retained snapshot.
 async function remove(key){validateKey(key);await assertPrivate();const r=await call('/object/'+bucket,{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({prefixes:[key]})});if(!r.ok)throw Error('Archive removal failed ('+r.status+')');}
 return {assertPrivate,upload,download,remove};
}
