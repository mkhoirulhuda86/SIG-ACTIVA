import {pinnedProdArtifact,verifyProdRelease} from './ota-prod-server-scope-candidate.mjs';

const maxRows=5;
const isId=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
export function createLiveOtaCatalog({profile,prisma,keyId,publicKey,storageKey,request=fetch,clock=Date.now,makeCatalog}){
 if(profile?.channel!=='production'||!prisma||!keyId||!publicKey||!storageKey||typeof makeCatalog!=='function')return null;
 const verified=row=>row&&verifyProdRelease(row,keyId,publicKey,clock(),profile.channel);
 async function find(db,id){
  if(!isId(id))return null;
  const [row]=await db.$queryRaw`SELECT release_id::text AS id,channel,signer,manifest,signature,manifest_sha,package_sha,package_bytes,seq,version,revoked_at
    FROM desktop_ota.publisher_candidate WHERE release_id=${id}::uuid`;
  return row??null;
 }
 async function prepared(db,id,device,baseline){
  const [row]=await db.$queryRaw`SELECT EXISTS(SELECT 1 FROM desktop_ota.publisher_candidate_ready
    WHERE release_id=${id}::uuid AND device_id=${device} AND baseline_package_sha=${baseline}) AS ready`;
  return row?.ready===true;
 }
 async function eligible(db,id,device,baseline){
  const row=await find(db,id);
  return row===null||(!row.revoked_at&&!!verified(row)&&await prepared(db,id,device,baseline));
 }
 async function list(db,device,baseline){
  if(typeof baseline!=='string')return [];
  const rows=await db.$queryRaw`SELECT c.release_id::text AS id,c.channel,c.signer,c.manifest,c.signature,c.manifest_sha,c.package_sha,c.package_bytes,c.seq,c.version
    FROM desktop_ota.publisher_candidate c INNER JOIN desktop_ota.publisher_candidate_ready r USING (release_id)
    WHERE r.device_id=${device} AND r.baseline_package_sha=${baseline} AND c.revoked_at IS NULL
      AND c.not_before<=clock_timestamp() AND c.expires_at>clock_timestamp() ORDER BY c.seq DESC LIMIT ${maxRows}`;
  return rows.filter(verified).map(r=>({id:r.id,version:r.version,sequence:r.seq}));
 }
 async function signedUrl(row){
  const tail=profile.bucket+'/'+row.id+'/'+row.package_sha+'.zip';
  const response=await request(profile.supabase+'/storage/v1/object/sign/'+tail,{method:'POST',redirect:'error',
   cache:'no-store',signal:AbortSignal.timeout(5000),
   headers:{authorization:'Bearer '+storageKey,apikey:storageKey,'content-type':'application/json'},
   body:JSON.stringify({expiresIn:90})});
  if(!response.ok)return null;
  const v=(await response.json())?.signedURL;
  if(typeof v!=='string'||v.length>4096)return null;
  // Storage returns a relative path. A catalog row can never supply a host.
  const path=v.startsWith('/object/sign/')?'/storage/v1'+v:v;
  return pinnedProdArtifact(profile,profile.supabase+path,row.id,row.package_sha);
 }
 async function object(id,sha){
  const row=await find(prisma,id);
  if(!row)return {managed:false,value:null};
  if(row.revoked_at||!verified(row)||row.package_sha!==sha)return {managed:true,value:null};
  return {managed:true,value:await signedUrl(row)};
 }
 async function load(id,device){
  const row=await find(prisma,id);
  if(!row)return {managed:false,value:null};
  if(row.revoked_at||!verified(row))return {managed:true,value:null};
  const [p]=await prisma.$queryRaw`SELECT package_sha FROM desktop_ota.presence WHERE device_id=${device}`;
  if(!p||!await prepared(prisma,id,device,p.package_sha))return {managed:true,value:null};
  const url=await signedUrl(row);
  if(!url)return {managed:true,value:null};
  const raw=JSON.stringify([{artifactUrl:url,manifestBase64:Buffer.from(row.manifest).toString('base64'),signatureBase64:Buffer.from(row.signature).toString('base64')}]);
  const catalog=makeCatalog({profile,raw,keyId,publicKey,request,clock});
  return {managed:true,value:await catalog?.ingress.lookupVerifiedProductionObject(id)??null};
 }
 return {eligible,list,object,load};
}
