const {test}=require('node:test'), a=require('node:assert/strict'),fs=require('node:fs'), vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const ts=require('typescript');
const {generateKeyPairSync,sign,createHash}=require('node:crypto');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const dev=uid(1),other=uid(4);
const digest=s=>createHash('sha256').update(s).digest('hex');
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const cfg={admin:1,ref:'aaaaaaaaaaaaaaaaaaaa',keyId:'offline-test',publicKey:publicKey.export({type:'spki',format:'pem'})};
const migration=fs.readFileSync('prisma/migrations/20261214225000_add_desktop_agent_ota/migration.sql','utf8');
const schema=`CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE TABLE public.desktop_agent_devices(id varchar(36) PRIMARY KEY,name text NOT NULL DEFAULT 'Fixture PC',"runtimeState" text,"lastSeenAt" timestamptz,"revokedAt" timestamptz);
 CREATE TABLE public.hpp_sync_jobs("deviceId" varchar(36),status text);
 CREATE TABLE public.cost_tb_agent_jobs("deviceId" varchar(36),status text);
 CREATE TABLE public."SettlementActualJob"("deviceId" varchar(36),status text);
 CREATE TABLE public."SettlementPilotJob"("deviceId" varchar(36),status text);
 CREATE TABLE public.desktop_agent_sap_login(device_id varchar(36),state text);`;
const mod=(path,mocks,globals={})=>{
 const js=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const scope={exports:{}};vm.runInThisContext('(function(require,module,exports,fetch,process){'+js+'\n})')(key=>key in mocks?mocks[key]:require(key),scope,scope.exports,globals.fetch??fetch,globals.process??process);return scope.exports;
};
test('real PGlite migration, exact signed release and device/claim/arm/finish route policy',async()=>{
 const db=new PGlite();await db.exec(schema);await db.exec(migration);
 const sql=(p,v)=>p.reduce((s,x,i)=>s+(i?'$'+i:'')+x,'');
 const wrap=t=>({$queryRaw:async(p,...v)=>(await t.query(sql(p,v),v)).rows,$executeRaw:async(p,...v)=>(await t.query(sql(p,v),v)).affectedRows??0});
 const ok=(expr)=>a.equal(expr,true);
 class AgentError extends Error{constructor(msg,status){super(msg);this.status=status;}}
 const auth={AgentError,sha:digest,equalHash:(x,y)=>x===y,user:async(req,mut,admin)=>{if(!admin||!req.actor||(mut&&!req.origin))throw new AgentError('denied',403);return {id:req.actor};},
 device:async req=>{if(!req.paired)throw new AgentError('denied',401);return req.paired;},
 body:async req=>req.payload,reply:(json,code=200)=>({code,json}),fail:e=>({code:e.status??500})};
 const service=mod('lib/desktop-agent/ota-server.ts',{'@/lib/prisma':{prisma:{...wrap(db),$transaction:fn=>db.transaction(t=>fn(wrap(t)))}},'@/lib/hpp/agent-server':auth});
 a.equal(service.otaConfig({}),null);
 const cfgEnv={VERCEL:'1',VERCEL_ENV:'preview',DATABASE_URL:'postgresql://x@db.'+cfg.ref+'.supabase.co/a',DESKTOP_AGENT_OTA_ENABLED:'1',DESKTOP_AGENT_OTA_STAGING_REF:cfg.ref,DESKTOP_AGENT_OTA_ADMIN_UID:'1',DESKTOP_AGENT_OTA_KEY_ID:cfg.keyId,DESKTOP_AGENT_OTA_PUBLIC_KEY:cfg.publicKey};
 ok(!!service.otaConfig(cfgEnv));
 a.equal(service.otaConfig({...cfgEnv,VERCEL_ENV:'production'}),null);
 a.equal(service.otaConfig({...cfgEnv,DATABASE_URL:'postgresql://x@db.qkduwopjxagzcdvzsddf.supabase.co/a'}),null);
 await db.query('insert into public.desktop_agent_devices(id,"runtimeState","lastSeenAt","revokedAt") values ($1,$2,now(),null),($3,$2,now(),null)',[dev,'READY',other]);
 const t0=new Date(Date.now()-60000).toISOString(),t1=new Date(Date.now()+3600000).toISOString();
 const release=async(seq,version,packageSha256)=>{
  const releaseId=uid(seq+100);
  const m=Buffer.from(JSON.stringify({schemaVersion:1,platform:'windows',architecture:'x64',channel:'staging',releaseId,version,sequence:seq,notBefore:t0,expiresAt:t1,packageSha256,packageBytes:32,files:[{path:'runner.exe'}]}));
  const signature=sign('RSA-SHA256',m,privateKey);
  await db.query('INSERT INTO desktop_ota.release(id,channel,seq,version,manifest,signature,signer,manifest_sha,package_sha,package_bytes,not_before,expires_at,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)',[releaseId,'staging',seq,version,m,signature,cfg.keyId,digest(m),packageSha256,32,t0,t1]);
  return releaseId;
 };
 const alpha='a'.repeat(64),beta='b'.repeat(64),claim='c'.repeat(64),restart='d'.repeat(64);
 await release(1,'1.0.0',alpha);const rid=await release(2,'2.0.0',beta);
 const use={...service,requireConfig:()=>cfg};
 const admin=mod('app/api/admin/desktop-agent/ota/route.ts',{'@/lib/hpp/agent-server':auth,'@/lib/desktop-agent/ota-server':use});
 const machine=mod('app/api/desktop-agent/ota/route.ts',{'@/lib/hpp/agent-server':auth,'@/lib/desktop-agent/ota-server':use});
 const post=(b,paired=dev)=>machine.POST({paired,payload:{protocol:1,...b}});
 const first={action:'heartbeat',startId:uid(20),version:'1.0.0',sequence:1,packageSha256:alpha,healthy:true};
 a.equal((await post(first,null)).code,401);a.equal((await post(first)).code,200);
 const request={action:'assign',deviceIds:[dev],releaseId:rid};
 const assign=(actor=1,origin=true)=>admin.POST({actor,origin,payload:request});
 a.equal((await assign(2)).code,403);a.equal((await assign(1,false)).code,403);
 const mixed=await admin.POST({actor:1,origin:true,payload:{...request,deviceIds:[other,dev]}});
 a.equal(mixed.code,409);
 a.equal((await db.query('select count(*)::integer as n from desktop_ota.target')).rows[0].n,0,'rollback all when any target cannot be validated');
 const job=(await assign()).json.targets[0];a.ok(job?.id);a.equal((await assign()).json.targets[0].id,job.id);
 a.equal((await post({action:'claim',claimToken:claim},other)).json.target,null);
 a.equal((await post({action:'claim',claimToken:claim})).json.target.id,job.id);
 a.equal((await post({action:'claim',claimToken:alpha})).json.target,null);
 const arm={action:'arm',targetId:job.id,claimToken:claim,restartNonce:restart};
 await db.query('INSERT INTO public.hpp_sync_jobs values($1,$2)',[dev,'RUNNING']);
 a.equal((await post(arm)).json.armed,false);
 await db.exec("UPDATE public.hpp_sync_jobs SET status='DONE'");a.equal((await post(arm)).json.armed,true);
 for(const [table,dcol,scol,state] of [["hpp_sync_jobs",'"deviceId"','status','RUNNING'],["cost_tb_agent_jobs",'"deviceId"','status','RUNNING'],['"SettlementActualJob"','"deviceId"','status','POSTING'],['"SettlementPilotJob"','"deviceId"','status','RUNNING'],['desktop_agent_sap_login','device_id','state','RUNNING']]){
  await a.rejects(db.query('INSERT INTO public.'+table+' ('+dcol+','+scol+') values($1,$2)',[dev,state]),e=>e.code==='55000');
 }
 const result={action:'finish',outcome:'SUCCEEDED',targetId:job.id,restartNonce:restart,startId:uid(21),version:'2.0.0',sequence:2,packageSha256:beta,healthy:true};
 a.equal((await post({...result,startId:uid(20)})).json.status,'UNVERIFIED');
 a.equal((await post(result)).json.status,'SUCCEEDED');a.equal((await post(result)).json.status,'SUCCEEDED');
 await db.query('INSERT INTO public.hpp_sync_jobs values($1,$2)',[dev,'RUNNING']);
 const listing=(await admin.GET({actor:1})).json;
 a.equal(listing.progress[0].state,'VERIFIED');a.equal(listing.devices.length,2);
 a.equal(listing.releases.length,2);a.equal(Object.keys(listing.releases[0]).sort().join(','),'id,version');
  await db.exec("UPDATE public.hpp_sync_jobs SET status='DONE'");
  const bytes=Buffer.from('fixture payload only, no execution');
  const zipSha=digest(bytes), version='3.0.0', releaseId=uid(103);
  const manifest=Buffer.from(JSON.stringify({schemaVersion:1,platform:'windows',architecture:'x64',channel:'staging',releaseId,version,
   sequence:3,notBefore:t0,expiresAt:t1,packageSha256:zipSha,packageBytes:bytes.length,files:[{path:'runner.exe',bytes:bytes.length,sha256:zipSha}]}));
  await db.query('INSERT INTO desktop_ota.release(id,channel,seq,version,manifest,signature,signer,manifest_sha,package_sha,package_bytes,not_before,expires_at,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,1)',
   [releaseId,'staging',3,version,manifest,sign('RSA-SHA256',manifest,privateKey),cfg.keyId,digest(manifest),zipSha,bytes.length,t0,t1]);
  a.equal((await post({...first,startId:uid(40)},other)).code,200);
  const fleet=await admin.POST({actor:1,origin:true,payload:{action:'assign',deviceIds:[other,dev],releaseId}});
  a.equal(fleet.code,202);a.equal(fleet.json.targets.length,2);
  const artifact=mod('app/api/desktop-agent/ota/artifact/route.ts',{'@/lib/hpp/agent-server':auth,'@/lib/desktop-agent/ota-server':use},{
   process:{env:{DESKTOP_AGENT_OTA_STAGING_STORAGE_TOKEN:'fixture-key'}},
   fetch:async(url,opts)=>{
    a.equal(url,'https://'+cfg.ref+'.supabase.co/storage/v1/object/authenticated/desktop-agent-ota/'+releaseId+'/'+zipSha+'.zip');
    a.equal(opts.redirect,'error');
    return new Response(bytes,{headers:{'content-length':String(bytes.length)}});
   }
  });
  const {createStagingOtaTransport}=await import('../../scripts/desktop-agent/ota/staging-transport.mjs');
  const origin='https://sigactiva-ota-test.vercel.app';
  for(const [i,paired,before,rollback] of [[0,dev,{startId:uid(21),version:'2.0.0',sequence:2,packageSha256:beta,healthy:true},false],
   [1,other,{...first,startId:uid(40)},true]]){
   const bearer=digest('test-bearer'+i),claimToken=digest('test-claim'+i),restartNonce=digest('test-restart'+i);
   delete before.action;
   const transport=createStagingOtaTransport({origin,deviceToken:bearer,keyId:cfg.keyId,publicKeyPem:cfg.publicKey,request:async req=>{
    a.equal(req.headers.Authorization,'Bearer '+bearer);
    const payload=JSON.parse(req.body);
    if(req.endpoint===origin+'/api/desktop-agent/ota/artifact'){
     const res=await artifact.POST({paired,payload});a.equal(res.status,200);a.equal(res.headers.get('content-type'),'application/zip');
     return Buffer.from(await res.arrayBuffer());
    }
    a.equal(req.endpoint,origin+'/api/desktop-agent/ota');
    const res=await machine.POST({paired,payload});a.equal(res.code,200);
    return Buffer.from(JSON.stringify(res.json));
   }});
   const prepared=await transport.prepare(before,claimToken,async stage=>{
    a.deepEqual(stage.zip,bytes);
    return {status:'STAGED',releaseId,sequence:3,version,manifestSha256:digest(manifest)};
   });
   const activated=await transport.activate({before,prepared,claimToken,restartNonce,supervise:async({arm})=>{
    a.equal(await arm(),true);
    const observed=rollback?{...before,startId:uid(60+i)}:{startId:uid(60+i),version,sequence:3,packageSha256:zipSha,healthy:true};
    return {status:rollback?'ROLLED_BACK':'HEALTHY',observed};
   }});
   a.equal(activated.status,rollback?'ROLLED_BACK':'SUCCEEDED');
  }
  const evidence=(await admin.GET({actor:1})).json.progress.filter(x=>x.releaseId===releaseId);
  a.deepEqual(evidence.map(x=>x.state).sort(),['ROLLED_BACK','VERIFIED']);
 await db.close();
});
