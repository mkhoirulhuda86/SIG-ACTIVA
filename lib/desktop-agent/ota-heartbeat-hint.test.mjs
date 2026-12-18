import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {createProdOtaStore} from './ota-prod-store-candidate.mjs';
const id='00000000-0000-4000-8000-000000000001';
const rel='00000000-0000-4000-8000-000000000002';
const keyId='ota-prod-unit';
const keys=generateKeyPairSync('rsa',{modulusLength:3072});
const make=(row,release)=>{
 let reads=0;
 const query=async (...args)=>{reads++;return args[0][0].includes('FROM desktop_ota.release')?(release?[release]:[]):(row?[row]:[]);};
 const prisma={$queryRaw:query,$transaction:f=>f({$queryRaw:query})};
 return {store:createProdOtaStore({prisma,canary:id,keyId,publicKey:keys.publicKey.export({type:"spki",format:"pem"}),ingress:{},verifyProcessProof:()=>false}),reads:()=>reads};
};
test('no hints for other device, unknown device, or armed barrier',async()=>{
 const a=make({phase:'ARMED',seq:1,fresh:true});
 assert.equal(await a.store.heartbeatHint(rel),null);assert.equal(a.reads(),0);
 assert.equal(await a.store.heartbeatHint(id),null);
 assert.equal(await make(null).store.heartbeatHint(id),null);
});
test('enrollment and refresh hints do not authorize starting updater',async()=>{
 assert.deepEqual(await make({phase:null}).store.heartbeatHint(id),{protocol:1,baseline:'ENROLL',assigned:false});
 assert.deepEqual(await make({phase:'IDLE',seq:1,fresh:false}).store.heartbeatHint(id),{protocol:1,baseline:'RENEW',assigned:false});
});
test('unavailable or invalid signed assignment cannot trigger updater',async()=>{
 const row={phase:'IDLE',seq:1,fresh:true,highest_seq:1,state:'QUEUED',target_id:id,release_id:rel};
 assert.deepEqual(await make(row).store.heartbeatHint(id),{protocol:1,baseline:'READY',assigned:false});
 assert.deepEqual(await make(row,{channel:'production',signer:keyId}).store.heartbeatHint(id),{protocol:1,baseline:'READY',assigned:false});
});
test('signed current assignment yields hint only for pending noninstalled release',async()=>{
 const digest='a'.repeat(64),version='1.2.3', manifest=Buffer.from(JSON.stringify({schemaVersion:1,channel:'production',platform:'windows',architecture:'x64',releaseId:rel,version,sequence:2,packageSha256:digest,packageBytes:100,notBefore:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),files:[{}]}));
 const release={id:rel,channel:'production',signer:keyId,manifest,signature:sign('RSA-SHA256',manifest,keys.privateKey),manifest_sha:createHash('sha256').update(manifest).digest('hex'),package_sha:digest,package_bytes:100,seq:2,version};
 const row={phase:'IDLE',seq:1,fresh:true,highest_seq:1,state:'QUEUED',target_id:id,release_id:rel};
 assert.deepEqual(await make(row,release).store.heartbeatHint(id),{protocol:1,baseline:'READY',assigned:true,targetId:id,releaseId:rel});
 assert.equal((await make({...row,highest_seq:2},release).store.heartbeatHint(id)).assigned,false);
});
