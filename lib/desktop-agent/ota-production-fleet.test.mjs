import {test} from 'node:test';
import assert from 'node:assert/strict';
import {otaProfile,otaScope} from './ota-environment.mjs';
import {makeProdOtaHandlers} from './ota-prod-route-candidate.mjs';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const env={VERCEL:'1',SIG_OTA_ENABLED:'1',VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main',SUPABASE_URL:'https://qkduwopjxagzcdvzsddf.supabase.co',DATABASE_URL:'postgresql://postgres@db.qkduwopjxagzcdvzsddf.supabase.co/postgres'};
const profile=otaProfile(env);
test('production is not pinned to a particular device or release',()=>{
 assert.equal(profile.fleet,true);
 assert.equal(profile.deviceId,null);
 for(const id of [a,b])assert.equal(otaScope(profile,profile.origin,id),true);
 assert.equal(otaScope(profile,'https://other.example',a),false);
 assert.equal(otaProfile({...env,SIG_OTA_ENABLED:'0'}),null);
 assert.equal(otaProfile({...env,VERCEL_GIT_COMMIT_REF:'preview'}),null);
 assert.equal(otaProfile({...env,SUPABASE_URL:'https://invalid.example'}),null);
});
test('admin request targets the chosen device and only accepts a release ID',async()=>{
 const seen=[];
 const handler=makeProdOtaHandlers({profile,user:async()=>({id:a}),device:async()=>b,
  reply:(body,status=200)=>({body,status}),authFailure:()=>({status:403}),store:{
  list:async(d)=>{seen.push(['list',d]);return {device:null};},
  publish:async(d,actor,id)=>{seen.push(['publish',d,actor,id]);return {state:'PUBLISHED'};},
  enqueue:async(d,actor,id)=>{seen.push(['enqueue',d,actor,id]);return {state:'QUEUED'};}
 }});
 const make=(action,id)=>{const url=new URL(profile.origin+'/api/admin/desktop-agents/ota');if(id)url.searchParams.set('deviceId',id);
  return Object.assign(new Request(url,action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,releaseId:a})}:{}),{nextUrl:url});};
 assert.equal((await handler.read(make(null,b))).status,200);
 assert.equal((await handler.adminWrite(make('publish',b))).status,202);
 assert.equal((await handler.adminWrite(make('enqueue',a))).status,202);
 assert.equal((await handler.adminWrite(make('enqueue'))).status,404);
 assert.deepEqual(seen,[['list',b],['publish',b,a,a],['enqueue',a,a,a]]);
});
