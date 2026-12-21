import test from 'node:test';
import assert from 'node:assert/strict';
import { serveOtaPublisherSource as relay } from './ota-publisher-source-relay.mjs';

const key = 'x'.repeat(43);
const githubKey = 'github-read-only';
const env = { VERCEL_ENV:'production',SIG_OTA_PUBLISHER_RELAY:'1',
  SIG_OTA_PUBLISHER_RELAY_KEY:key,SIG_OTA_PUBLISHER_GITHUB_READ_TOKEN:githubKey };
const request = (query,token=key,method='GET') => new Request('https://sigactiva.vercel.app/api/internal/ota-publisher/source?'+query,
  {method,headers:{Authorization:'Bearer '+token}});
const failFetch = () => assert.fail('Unexpected outbound request');
const repo = {id:1196965553,full_name:'mkhoirulhuda86/SIG-ACTIVA'};
const commit = 'a'.repeat(40);
const run = {id:42,workflow_id:462274142,run_number:3,path:'.github/workflows/desktop-agent-ota-from-main.yml',
  repository:repo,head_repository:repo,head_branch:'main',head_sha:commit,event:'push',status:'completed',conclusion:'success'};
const artifact = {id:31,name:'desktop-agent-unsigned-'+commit,digest:'sha256:'+'1'.repeat(64),
  expired:false,workflow_run:{id:42,head_branch:'main',head_sha:commit,repository_id:repo.id,head_repository_id:repo.id}};
test('private relay disabled, wrong environment or wrong key never call upstream',async()=>{
  for(const config of [{...env,VERCEL_ENV:'preview'},{...env,SIG_OTA_PUBLISHER_RELAY:'0'}]){
    assert.equal((await relay(request('op=head'),{env:config,fetcher:failFetch})).status,404);
  }
  assert.equal((await relay(request('op=head','y'.repeat(43)),{env,fetcher:failFetch})).status,404);
});
test('reject extraneous params, path traversal, unlisted files and duplicate op',async()=>{
  for (const q of ['op=head&url=https://example.com','op=head&op=runs','op=run&id=1/2',
    'op=blob&file=../../.env&commit='+commit,'op=blob&file=package.json&commit='+commit]) {
    assert.equal((await relay(request(q),{env,fetcher:failFetch})).status,400);
  }
  assert.equal((await relay(request('op=head',key,'POST'),{env,fetcher:failFetch})).status,405);
});
test('follows only pinned GitHub artifact grant without forwarding credentials',async()=>{
  const calls=[];
  const res=await relay(request('op=download&id=31'),{env,fetcher:async(u,o)=>{
    const url=new URL(u); calls.push(url.hostname);
    if(url.hostname==='api.github.com'){
      assert.equal(o.headers.Authorization,'Bearer '+githubKey);
      if(url.pathname.endsWith('/artifacts/31')) return Response.json(artifact);
      if(url.pathname.endsWith('/runs/42')) return Response.json(run);
      if(url.pathname.endsWith('/artifacts/31/zip')) return new Response(null,{
        status:302,headers:{Location:'https://productionresultssa1.blob.core.windows.net/artifact.zip?grant=test'}});
    }
    if(url.hostname==='productionresultssa1.blob.core.windows.net'){
      assert.equal(o.headers,undefined);
      assert.equal(o.redirect,'error'); return new Response('ZIP');
    }
    assert.fail();
  }});
  assert.equal(res.status,200);assert.equal(await res.text(),'ZIP');
  assert.equal(res.headers.get('cache-control'),'private, no-store');
  assert.equal(calls.length,4);
});
test('blocks cross-workflow artifact and unsafe redirect',async()=>{
  for(const badRun of [{...run,workflow_id:2},run]){
    let calls=0;
    const res=await relay(request('op=download&id=31'),{env,fetcher:async(u)=>{
      calls++;
      if(u.endsWith('/artifacts/31')) return Response.json(artifact);
      if(u.endsWith('/runs/42')) return Response.json(badRun);
      if(u.endsWith('/zip')) return new Response(null,{status:302,headers:{Location:'https://example.com/test'}});
      assert.fail('No network to unsafe location');
    }});
    assert.equal(res.status,409);
    assert.equal(calls,badRun.workflow_id===2?2:3);
  }
});
test('redacts unrelated metadata and does not disclose upstream errors',async()=>{
  const res=await relay(request('op=run&id=42'),{env,fetcher:async()=>Response.json({...run,extra:'private'})});
  assert.equal((await res.json()).extra,undefined);
  const denied=await relay(request('op=head'),{env,fetcher:async()=>new Response('upstream secret',{status:403})});
  assert.deepEqual(await denied.json(),{reason:'OTA_RELAY_UPSTREAM'});
});
