import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { makeWorkbookArchiveHandler } from './handler.mjs';

const access='a'.repeat(64);
const hash=(b)=>createHash('sha256').update(b).digest('hex');
const bytes=Buffer.from([80,75,3,4,45,42]);
const path='7000/2026/11/00000000-0000-4000-8000-000000000003/'+hash(bytes)+'.xlsx';
const origin='https://qkduwopjxagzcdvzsddf.supabase.co';
const bucket='cost-tb-workbooks-production';
const req=(action='verify',relative=path,key=access)=>new Request('https://example.invalid/archive',{
  method:'POST',headers:{'x-tb-archive-access':key},body:JSON.stringify({action,path:relative}),
});

test('auth and period refusal make no storage call',async()=>{
  let calls=0;
  const handler=makeWorkbookArchiveHandler({accessDigest:hash(access),storageKey:'sb_secret_test',request:()=>{calls++;}});
  assert.equal((await handler(req('verify',path,'b'.repeat(64)))).status,401);
  assert.equal((await handler(req('verify',path.replace('/11/','/13/')))).status,400);
  assert.equal((await handler(req('verify',path.replace('7000/','2009/')))).status,400);
  assert.equal(calls,0);
});

test('archive verifies private bytes on production and rejects changed content',async()=>{
  let body=bytes;
  const handler=makeWorkbookArchiveHandler({accessDigest:hash(access),storageKey:'sb_secret_test',request:(url,init)=>{
    assert.equal(url,origin+'/storage/v1/object/authenticated/'+bucket+'/'+path);
    assert.equal(init.redirect,'error');
    return new Response(body);
  }});
  assert.deepEqual(await (await handler(req())).json(), {size:bytes.length});
  body=Buffer.from([80,75,3,4,12,34]);
  assert.equal((await handler(req())).status,409);
});

test('refuses cross-project signed URL even after valid auth',async()=>{
  const handler=makeWorkbookArchiveHandler({accessDigest:hash(access),storageKey:'sb_secret_test',request:()=>{
    return Response.json({signedURL:'https://preview.invalid/storage/v1/object/sign/'+bucket+'/'+path+'?token=unit'});
  }});
  assert.equal((await handler(req('download'))).status,502);
});

test('2000 November uses its own authenticated private archive path',async()=>{
 const company2000=path.replace('7000/','2000/');
 const handler=makeWorkbookArchiveHandler({accessDigest:hash(access),storageKey:'sb_secret_test',request:(url)=>{
  assert.equal(url,origin+'/storage/v1/object/authenticated/'+bucket+'/'+company2000);
  return new Response(bytes);
 }});
 assert.deepEqual(await (await handler(req('verify',company2000))).json(),{size:bytes.length});
});

test('non-November archive uses only its exact private company/year/month path',async()=>{
 const target=path.replace('7000/2026/11','2000/2025/9');
 const handler=makeWorkbookArchiveHandler({accessDigest:hash(access),storageKey:'sb_secret_test',request:(url)=>{
  assert.equal(url,origin+'/storage/v1/object/authenticated/'+bucket+'/'+target);
  return new Response(bytes);
 }});
 assert.deepEqual(await (await handler(req('verify',target))).json(),{size:bytes.length});
});

test('staging archive never signs or reads from the production storage origin',async()=>{
 const stageOrigin='https://hrphqahroytajufkfkxg.supabase.co';
 const stageBucket='cost-tb-workbooks-staging';
 const october=path.replace('/11/','/10/');
 let read=false;
 const handler=makeWorkbookArchiveHandler({partition:'staging',accessDigest:hash(access),storageKey:'sb_secret_stage_test',request:(url)=>{
  assert.ok(url.startsWith(stageOrigin+'/storage/v1/'));
  const expected=stageOrigin+'/storage/v1/object/authenticated/'+stageBucket+'/'+october;
  if(url===expected){read=true;return new Response(bytes);}
  assert.equal(url,stageOrigin+'/storage/v1/object/sign/'+stageBucket+'/'+october);
  return Response.json({signedURL:origin+'/storage/v1/object/sign/'+bucket+'/'+october+'?token=unit'});
 }});
 assert.deepEqual(await (await handler(req('verify',october))).json(),{size:bytes.length});
 assert.equal(read,true);
 assert.equal((await handler(req('download',october))).status,502);
 const unknown=makeWorkbookArchiveHandler({partition:'unknown',accessDigest:hash(access),storageKey:'sb_secret_stage_test',request:()=>assert.fail('Must never reach storage')});
 assert.equal((await unknown(req('verify',october))).status,503);
});

test('Stage January upload, verify and download are explicit 2000/2026/1 only',async()=>{
 const stageOrigin='https://hrphqahroytajufkfkxg.supabase.co';
 const stageBucket='cost-tb-workbooks-staging';
 const exact=path.replace('7000/2026/11','2000/2026/1');
 let calls=0;
 const setup={partition:'staging',accessDigest:hash(access),storageKey:'sb_secret_stage_test',
  request:(url,init)=>{
   calls++;
   assert.ok(url.startsWith(stageOrigin+'/storage/v1/'));
   assert.ok(url.includes('/'+stageBucket+'/'+exact));
   if(init.method==='HEAD')return new Response(null,{status:404});
   if(url.includes('/object/upload/sign/'))return Response.json({url:url+'?token=unit'});
   if(url.includes('/object/sign/'))return Response.json({signedURL:url+'?token=unit'});
   return new Response(bytes);
  }};
 const disabled=makeWorkbookArchiveHandler(setup);
 const armed=makeWorkbookArchiveHandler({...setup,january2000Stage2026:true});
 for(const action of ['upload','verify','download']){
  assert.equal((await disabled(req(action,exact))).status,400);
  for(const bad of [exact.replace('2026','2025'),exact.replace('2000','7000'),exact.replace('/1/','/01/'),
    exact.replace('/1/','/%31/'),exact.replace('/1/','/1/../1/')]){
   assert.equal((await armed(req(action,bad))).status,400);
  }
 }
 assert.equal(calls,0);
 for(const action of ['upload','verify','download'])assert.equal((await armed(req(action,exact))).status,200);
 assert.equal(calls,4);
});

test('dedicated January staging archive refuses every other job or period',async()=>{
 const job='00000000-0000-4000-8000-000000000003';
 const exact=path.replace('7000/2026/11','2000/2026/1');
 let calls=0;
 const config={partition:'staging',accessDigest:hash(access),storageKey:'sb_secret_stage_test',
  january2000Stage2026:true,exactJanuaryStageJob:job,request:()=>{calls++;return new Response(bytes);}};
 const h=makeWorkbookArchiveHandler(config);
 for(const [company,year,period,id] of [['7000','2026','1',job],['2000','2025','1',job],['2000','2026','11',job],
    ['2000','2026','1','00000000-0000-4000-8000-000000000004']])
   assert.equal((await h(req('verify',`${company}/${year}/${period}/${id}/${hash(bytes)}.xlsx`))).status,400);
 assert.equal(calls,0);
 assert.equal((await h(req('verify',exact))).status,200);
 assert.equal(calls,1);
 assert.equal((await makeWorkbookArchiveHandler({...config,partition:'production'})(req('verify',exact))).status,503);
});
