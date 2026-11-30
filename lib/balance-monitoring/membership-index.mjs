// Exact composite presence index, compressed tabular key strings; never probabilistic.
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {itemKey} from './snapshot-model.mjs';
const LIMIT=12000,MAX_PLAIN=4*1024*1024,MAX_COMPRESSED=3*1024*1024;
const sha=b=>createHash('sha256').update(b).digest('hex');
export function keyCompany(key){
 if(typeof key!=='string'||key.length>340)throw Error('Invalid membership key');
 const fields=[];let p=0;for(let i=0;i<4;i++){const colon=key.indexOf(':',p);if(colon<0)throw Error('Invalid membership key');const n=key.slice(p,colon);if(!/^[1-9]\d?$/.test(n)||+n>80)throw Error('Invalid membership key length');p=colon+1;fields.push(key.slice(p,p+ +n));p+=+n;}
 const [companyCode,glAccount,documentType,documentNumber]=fields;
 if(p!==key.length||companyCode.length>20||itemKey({companyCode,glAccount,documentType,documentNumber})!==key)throw Error('Invalid membership key');return companyCode;
}
export function buildMembershipParts(keys){
 if(!Array.isArray(keys)||keys.length>1000000)throw Error('Membership limit');const grouped=new Map(),seen=new Set();
 for(const k of keys){const companyCode=keyCompany(k);if(seen.has(k))throw Error('Duplicate membership key');seen.add(k);let a=grouped.get(companyCode);if(!a)grouped.set(companyCode,a=[]);a.push(k);}
 const parts=[];for(const companyCode of [...grouped.keys()].sort()){const a=grouped.get(companyCode).sort();for(let i=0;i<a.length;i+=LIMIT){const chunk=a.slice(i,i+LIMIT),plain=Buffer.from(chunk.join('\n')+'\n');const payload=gzipSync(plain,{level:5});if(plain.length>MAX_PLAIN||payload.length>MAX_COMPRESSED)throw Error('Membership part exceeds cap');parts.push({partNo:parts.length,companyCode,keyCount:chunk.length,plainBytes:plain.length,compressedBytes:payload.length,sha256:sha(payload),payload});}}
 return parts;
}
export function decodeMembershipPart(part){
 if(!(part.payload instanceof Uint8Array)||!Number.isSafeInteger(part.keyCount)||part.keyCount<1||part.keyCount>LIMIT||part.payload.length!==part.compressedBytes||part.payload.length>MAX_COMPRESSED||sha(part.payload)!==part.sha256)throw Error('Membership hash/size mismatch');
 const raw=gunzipSync(part.payload,{maxOutputLength:MAX_PLAIN});if(raw.length!==part.plainBytes)throw Error('Membership expansion mismatch');const s=new TextDecoder('utf-8',{fatal:true}).decode(raw);if(!s.endsWith('\n'))throw Error('Membership framing');const keys=s.slice(0,-1).split('\n');if(keys.length!==part.keyCount||keys.some((k,i)=>keyCompany(k)!==part.companyCode||i>0&&keys[i-1]>=k))throw Error('Membership keys invalid');return keys;
}
