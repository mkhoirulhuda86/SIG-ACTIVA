import assert from 'node:assert/strict';
import { otaPreviewRouteStatus as f } from './ota-preview-route-policy.mjs';
const host='sig-activa-exact-hudas-projects-b6a5213c.vercel.app', origin='https://'+host;
const env={NODE_ENV:'production',VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'feat/desktop-agent-ota-staging',VERCEL_URL:host,DESKTOP_AGENT_OTA_STAGING_REF:'hrphqahroytajufkfkxg',DESKTOP_AGENT_OTA_ENABLED:'1',DESKTOP_AGENT_OTA_PROBE_ONLY:'0',DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED:'1'};
const cases=[
['/ota-preview','GET',200],['/ota-preview/redeem','POST',200],['/ota-preview/session','GET',200],['/ota-preview/session','POST',200],
['/api/desktop-agent/ota','POST',200],['/api/desktop-agent/ota/artifact','POST',200],
['/ota-preview/','GET',404],['/ota-preview','POST',404],['/ota-preview/redeem','GET',404],['/ota-preview/session/other','POST',404],
['/api/desktop-agent/ota','GET',404],['/api/desktop-agent/ota/artifact/foo','POST',404],['/api/hpp/sync','POST',404],['/api/desktop-agent','POST',404],
['/api/desktop-agent/sap-login','POST',404],['/api/settlement-actual/agent','POST',404],['/login','GET',404],['/api/admin/desktop-agent/ota','POST',404],
];
for (const [p,m,s] of cases) assert.equal(f(env,origin,p,m),s,p+' '+m);
assert.equal(f({...env,DESKTOP_AGENT_OTA_PROBE_ONLY:'1'},origin,'/ota-preview','GET'),503);
assert.equal(f({...env,DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED:'0'},origin,'/ota-preview','GET'),404);
assert.equal(f({...env,DESKTOP_AGENT_OTA_ENABLED:'0'},origin,'/api/desktop-agent/ota','POST'),404);
assert.equal(f({...env,VERCEL_URL:'sig-activa.vercel.app'},'https://sig-activa.vercel.app','/ota-preview','GET'),404);
assert.equal(f(env,'https://sig-activa-other.vercel.app','/ota-preview','GET'),404);
assert.equal(f({NODE_ENV:'production',VERCEL_GIT_COMMIT_REF:'main'},origin,'/login','GET'),null);
assert.equal(f({...env,VERCEL_ENV:'production'},origin,'/ota-preview','GET'),503);
assert.equal(f({...env,DESKTOP_AGENT_OTA_STAGING_REF:'qkduwopjxagzcdvzsddf'},origin,'/ota-preview','GET'),503);
console.log('26 Preview routing checks passed');
