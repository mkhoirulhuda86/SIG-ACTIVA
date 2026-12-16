// Candidate only. Node runtime. No app secrets included.
import {createHash,createPublicKey,verify} from 'node:crypto';
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HASH=/^[0-9a-f]{64}$/;
export function pinnedProdArtifact(profile,value,id,sha){
 if(!profile||!UUID.test(id??'')||!HASH.test(sha??'')||typeof value!=='string'||value.length>4096)return null;
 const prefix=profile.supabase+'/storage/v1/object/sign/'+profile.bucket+'/'+id+'/'+sha+'.zip?token=';
 return value.startsWith(prefix)&&/^[-_a-zA-Z0-9]+(?:\.[-_a-zA-Z0-9]+){2}$/.test(value.slice(prefix.length))?value:null;
}
export function verifyProdRelease(row,keyId,publicPem,now=Date.now(),channel='production'){
 try{
  if(row.signer!==keyId||row.channel!==channel||!UUID.test(row.id)||!HASH.test(row.manifest_sha)||!HASH.test(row.package_sha))return null;
  const bytes=Buffer.from(row.manifest);if(bytes.length>131072||createHash('sha256').update(bytes).digest('hex')!==row.manifest_sha)return null;
  const key=createPublicKey(publicPem);if(key.asymmetricKeyType!=='rsa'||(key.asymmetricKeyDetails?.modulusLength??0)<3072||!verify('RSA-SHA256',bytes,key,Buffer.from(row.signature)))return null;
  const d=JSON.parse(bytes.toString('utf8'));return d.schemaVersion===1&&d.channel===channel&&d.platform==='windows'&&d.architecture==='x64'&&
   d.releaseId===row.id&&d.version===row.version&&d.sequence===row.seq&&Number.isSafeInteger(d.sequence)&&d.sequence>0&&
   d.packageSha256===row.package_sha&&d.packageBytes===row.package_bytes&&Number.isSafeInteger(d.packageBytes)&&d.packageBytes>0&&d.packageBytes<=8*1024*1024&&
   Date.parse(d.notBefore)<=now&&Date.parse(d.expiresAt)>now&&Array.isArray(d.files)&&d.files.length>0&&d.files.length<=500?d:null;
 }catch{return null;}
}
