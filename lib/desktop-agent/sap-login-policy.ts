export const SAP_LOGIN_OUTCOMES=['SAP_READY','LOCAL_CREDENTIAL_MISSING','LOCAL_REARM_REQUIRED','SAP_LOGIN_NOT_CONFIRMED','SAP_UNAVAILABLE','SAP_BLOCKED'] as const;
export const isSapLoginOutcome=(x:unknown):x is typeof SAP_LOGIN_OUTCOMES[number]=>typeof x==='string'&&(SAP_LOGIN_OUTCOMES as readonly string[]).includes(x);
export const isDesktopId=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
export const isSapLoginClaim=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const isFreshLoginSignal=(seen:Date|null|undefined,now:Date)=>!!seen&&seen<=now&&now.getTime()-seen.getTime()<45_000;
type Env=Record<string,string|undefined>;
export function remoteSapLoginConfig(env:Env=process.env){
 if(env.VERCEL_ENV!=='production'||env.SIG_SAP_LOGIN_PRODUCTION!=='true'||env.NEXT_PUBLIC_HPP_AGENT_ENABLED!=='true')return null;
 const deviceId=env.SIG_SAP_LOGIN_DEVICE_ID, rawOperator=env.SIG_SAP_LOGIN_OPERATOR_ID;
 if(!isDesktopId(deviceId)||!rawOperator||!/^[1-9][0-9]{0,8}$/.test(rawOperator))return null;
 try{
  const ref='qkduwopjxagzcdvzsddf',u=new URL(env.DATABASE_URL??''),username=decodeURIComponent(u.username);
  const exact=(u.hostname===`db.${ref}.supabase.co`&&username==='postgres')||
   (/^aws-\d+-ap-southeast-1\.pooler\.supabase\.com$/.test(u.hostname)&&username.endsWith('.'+ref));
  if(!exact||!['postgres:','postgresql:'].includes(u.protocol)||u.pathname!=='/postgres'||!u.password||u.hash)return null;
  return {deviceId,operatorId:Number(rawOperator)};
 }catch{return null;}
}

export function hasSafeDesktopAdminDataTarget(env:Env=process.env) {
 const ref=env.VERCEL_ENV==='production'?'qkduwopjxagzcdvzsddf':
   env.VERCEL_ENV==='preview'&&env.SIG_DESKTOP_ADMIN_PREVIEW==='true'?'hrphqahroytajufkfkxg':null;
 if(!ref)return false;
 try{
  const u=new URL(env.DATABASE_URL??'');
  const user=decodeURIComponent(u.username);
  return ['postgres:','postgresql:'].includes(u.protocol)&&u.pathname==='/postgres'&&!!u.password&&!u.hash&&
   ((u.hostname===`db.${ref}.supabase.co`&&user==='postgres')||
    (/^aws-\d+-ap-southeast-1\.pooler\.supabase\.com$/.test(u.hostname)&&user.endsWith('.'+ref)));
 }catch{return false;}
}
