// HTTP gate and master regression, using only signed synthetic sessions on disposable CI.
import assert from 'node:assert/strict';import {createHmac,randomUUID} from 'node:crypto';import pg from 'pg';
const base=new URL(process.env.BALANCE_TEST_URL??'http://localhost:3000'),db=new URL(process.env.DATABASE_URL??'postgresql://invalid@invalid/invalid');assert.equal(process.env.BALANCE_DISPOSABLE_TEST,'true');assert.ok(['localhost','127.0.0.1'].includes(base.hostname)&&['localhost','127.0.0.1'].includes(db.hostname)&&db.pathname==='/balance_test');const secret=process.env.AUTH_SECRET;assert.ok(secret&&secret.length>=24);
function token(uid,role){const sid=randomUUID(),exp=Math.floor(Date.now()/1000)+3600;const data=Buffer.from(JSON.stringify({sid,uid,role,name:'Synthetic validation',exp})).toString('base64url');return {sid,uid,exp,cookie:'sigactiva_session='+data+'.'+createHmac('sha256',secret).update(data).digest('base64url')};}
async function persist(db,t){await db.query('INSERT INTO public.auth_sessions(id,"userId","expiresAt") VALUES ($1,$2,to_timestamp($3))',[t.sid,t.uid,t.exp]);return t.cookie;}
let owner,reader,admin;
async function call(path,body,who=owner,expected=200,origin=base.origin){const r=await fetch(new URL('/api/balance-monitoring'+path,base),{headers:{...(who?{cookie:who}:{}),...(body?{'content-type':'application/json','sec-fetch-site':origin===base.origin?'same-origin':'cross-site',...(origin===null?{}:{origin})}:{})},redirect:'manual',...(body?{method:'POST',body:JSON.stringify(body)}:{})});const d=await r.json();assert.equal(r.status,expected,JSON.stringify({path,status:r.status,error:d.error}));return d;}
// Server authorization requires actual account fixtures, not merely a signed token.
const fixtureDb=new pg.Client({connectionString:db.toString()});await fixtureDb.connect();
try{
  for(const [id,role] of [[9000001,'STAFF_ACCOUNTING'],[9000003,'AUDITOR_INTERNAL'],[9000004,'ADMIN_SYSTEM']]){
    await fixtureDb.query('INSERT INTO "users" (id,username,email,password,name,role,"isApproved","emailVerified","updatedAt") VALUES ($1,$2,$3,$4,$5,$6::"UserRole",true,true,now()) ON CONFLICT (id) DO UPDATE SET role=EXCLUDED.role,"isApproved"=true,"emailVerified"=true',[id,'synthetic-'+id,'synthetic-'+id+'@example.invalid','not-a-login-hash','Synthetic validation',role]);
  }
  owner=await persist(fixtureDb,token(9000001,'STAFF_ACCOUNTING'));
  reader=await persist(fixtureDb,token(9000003,'AUDITOR_INTERNAL'));
  admin=await persist(fixtureDb,token(9000004,'ADMIN_SYSTEM'));
  await call('/import',undefined,token(9000999,'STAFF_ACCOUNTING').cookie,401);
  await fixtureDb.query('UPDATE "users" SET "isApproved"=false WHERE id=9000001');
  await call('/import',undefined,owner,401);
  await fixtureDb.query('UPDATE "users" SET "isApproved"=true,"emailVerified"=false WHERE id=9000001');
  await call('/import',undefined,owner,401);
  await fixtureDb.query(`UPDATE "users" SET "emailVerified"=true,role='AUDITOR_INTERNAL' WHERE id=9000001`);
  await call('/import',undefined,owner,401);
  await fixtureDb.query(`UPDATE "users" SET role='STAFF_ACCOUNTING' WHERE id=9000001`);
  await call('/import',undefined,owner,401);
  owner=await persist(fixtureDb,token(9000001,'STAFF_ACCOUNTING'));
}finally{await fixtureDb.end();}
await call('/import',undefined,null,401);await call('/import',undefined,reader,403);await call('/import',{action:'start'},owner,403,'https://example.invalid');await call('/import',{action:'start'},owner,403,null);await call('/import',{action:'start'},owner,503);const {rows}=await call('/import');const current=rows.find(r=>r.state==='READY'&&r.monthly&&r.rowCount>0);assert.ok(current,'Lifecycle service integration must run before HTTP test');
await call('/analysis',undefined,null,401);await call('/analysis',undefined,reader,403);const analysis=await call('/analysis?current='+current.id);assert.equal(analysis.current.id,current.id);assert.equal(analysis.model.kpis.length,5);await call('/compare?baseline='+current.id+'&current='+current.id,undefined,owner,503);await call('/cleanup',{},owner,403);await call('/cleanup',{},admin,503);await call('/maintenance',undefined,null,503);await call('/follow-up',{},reader,403);await call('/follow-up',{},owner,503);
await call('/report',undefined,null,401);await call('/report',undefined,reader,403);const rep=await call('/report?baseline='+current.id+'&current='+current.id+'&level=summary');assert.ok(Array.isArray(rep.summary));const trend=await call('/analysis?current='+current.id+'&mode=running&only=trend');assert.ok(Array.isArray(trend.trend));assert.equal(trend.model,undefined);await call('/raw?baseline='+current.id+'&current='+current.id,undefined,owner,503);
const unmapped=await call('/masters?kind=unmapped&id='+current.id);assert.ok(Array.isArray(unmapped.rows));const party={code:'987654322',name:'Synthetic vendor',category:'Third Party',revision:null};assert.equal((await call('/masters',{action:'preview',kind:'party',rows:[party]})).fresh.length,1);await call('/masters',{kind:'party',rows:[party]});assert.equal((await call('/masters',{action:'preview',kind:'party',rows:[party]})).identical,1);await call('/masters',{kind:'party',rows:[party]},owner,409);const different={...party,name:'Updated vendor'};await call('/masters',{kind:'party',rows:[{...different,revision:1}]});await call('/masters',{kind:'party',rows:[{...different,revision:1}]},owner,409);await call('/masters',{kind:'account',rows:[{gl:'21212002',group:'Synthetic AP',normalSide:'C',revision:1}]});assert.ok(!(await call('/masters?kind=unmapped&id='+current.id)).rows.some(r=>['987654322','21212002'].includes(r.code)));console.log('PASS: HTTP auth, origin protection, disabled hybrid write gate, typed aggregate unmapped and master revisions');
