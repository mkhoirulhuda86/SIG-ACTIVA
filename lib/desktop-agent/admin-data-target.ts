export const isDesktopId=(x:unknown):x is string=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
type Env=Record<string,string|undefined>;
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
