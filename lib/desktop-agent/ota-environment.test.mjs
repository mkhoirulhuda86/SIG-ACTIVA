import test from 'node:test';
import assert from 'node:assert/strict';
import {otaProfile,otaScope} from './ota-environment.mjs';

const canary='00000000-0000-4000-8000-000000000001';
const host='sig-activa-a1b2c3d4e-hudas-projects-b6a5213c.vercel.app';
const stageDb='hrphqahroytajufkfkxg', prodDb='qkduwopjxagzcdvzsddf';
const config=(env,ref,db)=>({
 VERCEL:'1',VERCEL_ENV:env,VERCEL_GIT_COMMIT_REF:ref,VERCEL_URL:host,
 SIG_OTA_ENABLED:'1',SIG_OTA_CANARY_DEVICE:canary,
 SUPABASE_URL:`https://${db}.supabase.co`,DATABASE_URL:`postgresql://postgres@db.${db}.supabase.co:5432/postgres`,
});
test('profiles isolate production fleet and staging canary',()=>{
 const stage=otaProfile(config('preview','feat/desktop-agent-windows-oneclick',stageDb));
 const prod=otaProfile(config('production','main',prodDb));
 assert.equal(stage.origin,'https://'+host); assert.equal(stage.channel,'staging');
 assert.equal(prod.origin,'https://sigactiva.vercel.app'); assert.equal(prod.channel,'production');
 assert.notEqual(stage.bucket,prod.bucket);
 assert.equal(otaScope(stage,stage.origin,canary),true);
 assert.equal(otaScope(stage,prod.origin,canary),false);
 assert.equal(otaScope(prod,prod.origin,'00000000-0000-4000-8000-000000000002'),true);
 assert.equal(otaScope(stage,stage.origin,'00000000-0000-4000-8000-000000000002'),false);
});
test('mismatched DB, unknown branch, other team or disabled flag never arms OTA',()=>{
 assert.equal(otaProfile(config('preview','feat/desktop-agent-windows-oneclick',prodDb)),null);
 assert.equal(otaProfile(config('production','main',stageDb)),null);
 assert.equal(otaProfile(config('preview','unreviewed',stageDb)),null);
 assert.equal(otaProfile({...config('preview','feat/desktop-agent-windows-oneclick',stageDb),VERCEL_URL:'sig-activa-a1b2c3d4e-other.vercel.app'}),null);
 assert.equal(otaProfile({...config('production','main',prodDb),SIG_OTA_ENABLED:'0'}),null);
});

test('a fleet setting cannot widen the staging canary',()=>{
 const env={...config('preview','feat/desktop-agent-windows-oneclick',stageDb),SIG_OTA_PAIRED_FLEET_ENABLED:'1'};
 const stage=otaProfile(env);
 assert.equal(stage.fleet,false);
 assert.equal(otaScope(stage,stage.origin,'00000000-0000-4000-8000-000000000002'),false);
 assert.equal(otaProfile({...env,SIG_OTA_CANARY_DEVICE:''}),null);
});
