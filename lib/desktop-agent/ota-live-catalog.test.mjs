import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createLiveOtaCatalog} from './ota-live-catalog.mjs';
import {createProdOtaCatalog,bindProductionOta} from './ota-prod-production-bindings.mjs';
import {otaAvailability,otaCanQueue,parseOtaListing} from '../../app/admin/desktop-agents/productionOtaView.mjs';

const now=Date.parse('2026-12-22T02:00:00Z');
const id='1d48ffcc-59b3-4d4f-97b0-fccbefcf6651', device='a148ffcc-59b3-4d4f-97b0-fccbefcf6651', baseline='a'.repeat(64);
const zip=Buffer.from('private package bytes');
const sha=x=>createHash('sha256').update(x).digest('hex');
const keyId='ota-prod-abcdef123456';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:3072});
const pem=publicKey.export({type:'spki',format:'pem'});
const profile={supabase:'https://sig-fixture.supabase.co',bucket:'desktop-agent-ota-production',channel:'production',signerPrefix:'ota-prod-',fleet:true};
const manifest=Buffer.from(JSON.stringify({schemaVersion:1,platform:'windows',architecture:'x64',channel:'production',releaseId:id,version:'1.0.11',sequence:12,packageSha256:sha(zip),packageBytes:zip.length,notBefore:new Date(now-60000).toISOString(),expiresAt:new Date(now+60000).toISOString(),files:[{path:'Run-DesktopAgent.ps1'}]}));
const row={id,channel:'production',signer:keyId,manifest,signature:sign('RSA-SHA256',manifest,privateKey),manifest_sha:sha(manifest),package_sha:sha(zip),package_bytes:zip.length,seq:12,version:'1.0.11',revoked_at:null};
const publicToken='aaa.bbb.ccc';
function fixture({rows=[row],ready=true,storage=new URL('/storage/v1/object/sign/'+profile.bucket+'/'+id+'/'+sha(zip)+'.zip?token='+publicToken,profile.supabase).pathname+'?token='+publicToken}={}){
 const calls=[];
 const db={$queryRaw:async (sql,...args)=>{
  const q=sql.join(' ');
  if(q.includes('SELECT EXISTS'))return [{ready}];
  if(q.includes('FROM desktop_ota.presence'))return [{package_sha:baseline}];
  if(q.includes('INNER JOIN'))return ready&&args[1]===baseline?rows:[];
  return rows;
 }};
 const request=async (url,opt)=>{
  calls.push({url,opt});
  if(opt.method==='POST')return new Response(JSON.stringify({signedURL:storage}),{status:200});
  return new Response(zip,{status:200,headers:{'content-type':'application/zip','content-length':String(zip.length)}});
 };
 const live=createLiveOtaCatalog({profile,prisma:db,keyId,publicKey:pem,storageKey:'test-only-key',request,clock:()=>now,makeCatalog:createProdOtaCatalog});
 return {db,calls,live,request};
}
test('signed eligible release surfaces as Update to version, without exposing IDs or ZIP',async()=>{
 const {db,live,calls}=fixture();
 const [offer]=await live.list(db,device,baseline);
 assert.deepEqual(offer,{id,version:'1.0.11',sequence:12});
 const d=parseOtaListing({device:{id:device,state:'IDLE',eligible:true,installedVersion:'1.0.10',availableRelease:null,candidateRelease:offer}});
 assert.equal(otaAvailability(d).button,'Update ke 1.0.11');
 assert.equal(otaCanQueue(d),true);
 assert.equal(calls.length,0);
 assert.equal((await live.load(id,device)).value.package_sha,sha(zip));
 assert.equal(calls[0].opt.body,'{"expiresIn":90}');
 assert.equal(await live.eligible(db,id,device,baseline),true);
});
test('missing readiness, wrong baseline and invalid signatures never appear',async()=>{
 const unready=fixture({ready:false});
 assert.deepEqual(await unready.live.list(unready.db,device,baseline),[]);
 assert.equal(await unready.live.eligible(unready.db,id,device,baseline),false);
 assert.equal((await unready.live.load(id,device)).value,null);
 const ok=fixture();assert.deepEqual(await ok.live.list(ok.db,device,'b'.repeat(64)),[]);
 const bad=fixture({rows:[{...row,signature:Buffer.alloc(384)}]});
 assert.deepEqual(await bad.live.list(bad.db,device,baseline),[]);
 assert.equal((await bad.live.object(id,sha(zip))).value,null);
 const revoked=fixture({rows:[{...row,revoked_at:new Date(now)}]});
 assert.equal(await revoked.live.eligible(revoked.db,id,device,baseline),false);
 assert.equal((await revoked.live.object(id,sha(zip))).value,null);
});
test('URL from Storage is pinned; nothing can redirect credentials or obtain a different object',async()=>{
 for(const storage of ['https://elsewhere.invalid/object/sign/x','/storage/v1/object/sign/wrong/a.zip?token=aaa.bbb.ccc']){
  const {live,calls}=fixture({storage});
  assert.equal((await live.object(id,sha(zip))).value,null);
  assert.equal(calls.length,1);
 }
});
test('dynamic catalog is opt-in and TAM distinguishes an unavailable package from queued work',()=>{
 const v=fixture();
 const bound=bindProductionOta({profile,env:{SIG_OTA_SIGNER_ID:keyId,SIG_OTA_SIGNER_PUBLIC_KEY:pem,SUPABASE_SERVICE_ROLE_KEY:'test-only-key'},prisma:v.db,verifyProcessProof:()=>true,request:v.request,clock:()=>now});
 assert.equal(bound.store,null);
 const ready=bindProductionOta({profile,env:{SIG_OTA_LIVE_CATALOG:'1',SIG_OTA_SIGNER_ID:keyId,SIG_OTA_SIGNER_PUBLIC_KEY:pem,SUPABASE_SERVICE_ROLE_KEY:'test-only-key'},prisma:v.db,verifyProcessProof:()=>true,request:v.request,clock:()=>now});
 assert.equal(typeof ready.store.list,'function');
 assert.match(otaAvailability({installedVersion:'1.0.10'}).hint,/Belum ada paket/);
 assert.match(otaAvailability({installedVersion:'1.0.10',candidateRelease:{id,version:'1.0.11'},state:'QUEUED',eligible:false}).hint,/sedang diproses/);
 assert.match(otaAvailability({installedVersion:'1.0.10',candidateRelease:{id,version:'1.0.11'},state:'IDLE',eligible:false}).hint,/antrean kosong/);
});
