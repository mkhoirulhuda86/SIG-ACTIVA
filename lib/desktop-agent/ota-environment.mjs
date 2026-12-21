// One promotion artifact; only these trusted deployment profiles may select a channel.
const PRODUCTION='qkduwopjxagzcdvzsddf', STAGING='hrphqahroytajufkfkxg';
const PROD_ORIGIN='https://sigactiva.vercel.app';
const PREVIEW_BRANCHES=new Set(['feat/desktop-agent-ota-promotable','feat/desktop-agent-windows-oneclick']);
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PREVIEW_HOST=/^sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$/;
export function otaProfile(env){
 if(env.VERCEL!=='1'||env.SIG_OTA_ENABLED!=='1')return null;
 const prod=env.VERCEL_ENV==='production'&&env.VERCEL_GIT_COMMIT_REF==='main';
 // Production uses paired per-device proofs; trusted previews remain scoped to one test device.
 const fleet=prod;
 const deviceId=!fleet&&UUID.test(env.SIG_OTA_CANARY_DEVICE??'')?env.SIG_OTA_CANARY_DEVICE:null;
 if(!fleet&&!deviceId)return null;
 const preview=env.VERCEL_ENV==='preview'&&PREVIEW_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF)&&PREVIEW_HOST.test(env.VERCEL_URL??'');
 if(!prod&&!preview)return null;
 const channel=prod?'production':'staging',project=prod?PRODUCTION:STAGING;
 const supabase='https://'+project+'.supabase.co';
 if(env.SUPABASE_URL!==supabase)return null;
 try{
  const u=new URL(env.DATABASE_URL??''),user=decodeURIComponent(u.username);
  const direct=u.hostname==='db.'+project+'.supabase.co'&&user==='postgres'&&(!u.port||u.port==='5432');
  const pool=/^aws-[0-9]{1,2}-ap-southeast-1\.pooler\.supabase\.com$/.test(u.hostname)&&user==='postgres.'+project&&['5432','6543'].includes(u.port);
  if(!['postgresql:','postgres:'].includes(u.protocol)||u.pathname!=='/postgres'||u.hash||(!direct&&!pool))return null;
 }catch{return null;}
 return Object.freeze({origin:prod?PROD_ORIGIN:'https://'+env.VERCEL_URL,channel,project,supabase,fleet,deviceId,bucket:prod?'desktop-agent-ota-production':'desktop-agent-ota',signerPrefix:prod?'ota-prod-':'ota-staging-'});
}
export function otaScope(profile,origin,device){
 return !!profile&&profile.origin===origin&&UUID.test(device??'')&&(profile.fleet||profile.deviceId===device);
}
