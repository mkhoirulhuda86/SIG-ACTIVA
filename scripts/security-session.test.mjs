import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { createSessionToken, verifySessionToken } from '../lib/session.ts';
process.env.AUTH_SECRET = 'synthetic-session-test-only-not-production';
const roles = ['ADMIN_SYSTEM','STAFF_ACCOUNTING','SUPERVISOR_ACCOUNTING','AUDITOR_INTERNAL','STAFF_PRODUCTION'];
const exp = () => Math.floor(Date.now()/1000)+600;
const signed = payload => {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return encoded+'.'+createHmac('sha256',process.env.AUTH_SECRET).update(encoded).digest('base64url');
};
test('all configured roles retain valid signed sessions', async () => {
  for (const role of roles) {
    const token = await createSessionToken({uid:42,role,name:'Synthetic'});
    assert.equal((await verifySessionToken(token)).role,role);
  }
});
test('reject missing, malformed, tampered, and expired sessions', async () => {
  const valid = await createSessionToken({uid:42,role:'STAFF_ACCOUNTING',name:'Synthetic'});
  for (const token of [null,'invalid',valid+'.suffix','x'.repeat(4097),valid.split('.')[0]+'.'+'A'.repeat(43),signed({uid:42,role:'STAFF_ACCOUNTING',name:'Synthetic',exp:Math.floor(Date.now()/1000)})]) {
    assert.equal(await verifySessionToken(token),null);
  }
});
test('reject signed payloads with invalid identity, role or expiry shape', async () => {
  const valid = { sid:crypto.randomUUID(), uid:42,role:'STAFF_ACCOUNTING',name:'Synthetic',exp:exp() };
  for (const patch of [{sid:undefined},{sid:'invalid'},{uid:0},{uid:-1},{uid:'42'},{uid:1.5},{role:'UNKNOWN'},{role:[]},{name:null},{exp:'9999999999'},{exp:1.5}]) {
    assert.equal(await verifySessionToken(signed({...valid,...patch})),null);
  }
});

// Test actual API guard/login modules with only DB and rate limiter mocked.
// No production credentials, network requests or state mutations.
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { NextRequest } from 'next/server.js';
import bcrypt from 'bcryptjs';
import * as sessionModule from '../lib/session.ts';
const require = createRequire(import.meta.url);
function loadTs(relative, replacements) {
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
  const mockedModule = {exports:{}};
  new Function('require','module','exports',compiled)(name=>Object.hasOwn(replacements,name)?replacements[name]:require(name),mockedModule,mockedModule.exports);
  return mockedModule.exports;
}
test('API role matrix rejects privilege escalation, invalid sessions and unauthorized writes', async () => {
  let account;
  const server = loadTs('../lib/server-session.ts',{'@/lib/session':sessionModule,'@/lib/prisma':{prisma:{$queryRaw:async()=>account?.isApproved&&account.emailVerified?[account]:[]}}});
  const guards = loadTs('../lib/api-auth.ts',{'@/lib/session':sessionModule,'@/lib/server-session':server});
  for (const role of roles) {
    account={id:42,role,name:'Current name',isApproved:true,emailVerified:true};
    const token = await createSessionToken({uid:42,role,name:'Synthetic'});
    const req = new NextRequest('http://localhost/api/test',{headers:{cookie:'sigactiva_session='+token}});
    assert.equal('error' in await guards.requireSession(req),false);
    assert.equal('error' in await guards.requireFinanceRead(req),false);
    assert.equal('error' in await guards.requireFinanceWrite(req),!['ADMIN_SYSTEM','STAFF_ACCOUNTING'].includes(role));
    assert.equal('error' in await guards.requireAdmin(req),role!=='ADMIN_SYSTEM');
  }
  const request = new NextRequest('http://localhost/api/test');
  for (const guard of [guards.requireSession,guards.requireAdmin,guards.requireFinanceRead,guards.requireFinanceWrite]) {
    assert.equal((await guard(request)).error.status,401);
  }
});
test('login verifies credentials before checking state and never auto-approves any user', async () => {
  const password = 'synthetic-correct-password';
  const hash = await bcrypt.hash(password,4);
  let fixture = null, writes = 0;
  const prisma = {user:{findUnique: async()=>fixture,update:async()=>{writes++;throw Error('Unexpected login mutation');}}};
  const issueActiveSession=async user=>createSessionToken({uid:user.id,role:user.role,name:user.name});
  const {POST} = loadTs('../app/api/auth/login/route.ts',{
    '@/lib/session':sessionModule,
    '@/lib/security-events':{securityEvent:()=>{}},
    '@/lib/prisma':{prisma},
    '@/lib/server-session':{issueActiveSession},
    '@/lib/rate-limit':{getClientIp:()=> 'synthetic',checkRateLimit:async()=>({allowed:true})}
  });
  const request = (pass)=>new NextRequest('http://localhost/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'synthetic@example.invalid',password:pass})});
  const user = {id:42,username:'synthetic',name:'Synthetic',role:'ADMIN_SYSTEM',password:hash,emailVerified:true,isApproved:true};
  assert.equal((await POST(request(password))).status,401);
  for (const role of roles) {
    fixture={...user,role,emailVerified:false,isApproved:false};
    assert.equal((await POST(request('wrong'))).status,401);
    assert.equal((await POST(request(password))).status,403);
    fixture={...user,role,isApproved:false};
    assert.equal((await POST(request(password))).status,403);
    fixture={...user,role};
    const res=await POST(request(password));
    assert.equal(res.status,200);
    assert.equal((await res.json()).user.role,role);
    assert.equal((await verifySessionToken(res.cookies.get('sigactiva_session').value)).role,role);
  }
  assert.equal(writes,0);
});
test('email hardening prevents file/URL attachment access and escapes user content', async () => {
  const messages=[];
  const {sendVerificationEmail,sendAdminNotification}=loadTs('../lib/email.ts',{
    nodemailer:{createTransport(options){
      assert.equal(options.disableFileAccess,true);
      assert.equal(options.disableUrlAccess,true);
      return {sendMail:async message=>{messages.push(message);}};
    }}
  });
  process.env.NEXT_PUBLIC_APP_URL='https://example.invalid';
  process.env.ADMIN_EMAIL='admin@example.invalid';
  const html='<img src=x onerror=alert(1)>';
  assert.equal((await sendVerificationEmail('synthetic@example.invalid','token&value',html)).success,true);
  assert.equal((await sendAdminNotification(html,'synthetic@example.invalid',42)).success,true);
  for(const message of messages) {
    assert.ok(!message.html.includes(html));
    assert.ok(message.html.includes('&lt;img'));
  }
  assert.ok(messages[0].html.includes('token%26value'));
});
test('ExcelJS patched unzipper roundtrip with streaming XLSX reads', async () => {
  const ExcelJS = require('exceljs');
  const {Readable} = await import('node:stream');
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Synthetic').addRows([['Document','Amount'],['0000000001',-1.25]]);
  const bytes = await book.xlsx.writeBuffer();
  const roundtrip=new ExcelJS.Workbook();
  await roundtrip.xlsx.load(bytes);
  assert.deepEqual(roundtrip.getWorksheet('Synthetic').getRow(2).values.slice(1),['0000000001',-1.25]);
  const rows=[];
  const reader=new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(bytes),{sharedStrings:'cache',worksheets:'emit'});
  for await(const sheet of reader) for await(const row of sheet) rows.push(row.values.slice(1));
  assert.deepEqual(rows,[['Document','Amount'],['0000000001',-1.25]]);
});
test('patched Nodemailer can build a message locally without sending mail', async () => {
  const nm=require('nodemailer');
  const t=nm.createTransport({streamTransport:true,buffer:true,disableFileAccess:true,disableUrlAccess:true});
  const sent=await t.sendMail({from:'sender@example.invalid',to:'recipient@example.invalid',subject:'Synthetic',html:'<p>test</p>'});
  assert.ok(sent.message.toString().includes('Subject: Synthetic'));
});
test('patched domutils works through the existing Resend email rendering dependency', async () => {
  const resendRequire=createRequire(require.resolve('resend'));
  const renderRequire=createRequire(resendRequire.resolve('@react-email/render'));
  const h=renderRequire('html-to-text');
  assert.equal(h.convert('<p>One</p><p>Two</p>').replace(/\s+/g,' '),'One Two');
});
test('patched minimatch is used by the ESLint TypeScript parser and preserves glob matching', () => {
  const configRequire=createRequire(require.resolve('eslint-config-next'));
  const tsEslintRequire=createRequire(configRequire.resolve('typescript-eslint'));
  const estreeRequire=createRequire(tsEslintRequire.resolve('@typescript-eslint/typescript-estree'));
  const {version}=estreeRequire('minimatch/package.json');
  const [major,minor,patch]=version.split('.').map(Number);
  assert.ok(major>11 || (major===11 && (minor>0 || patch>=31)), 'GHSA-p9q2-3w37-w9wr and GHSA-j45f-28x4-x885 require minimatch 11.0.31 or later');
  const {minimatch,Minimatch}=estreeRequire('minimatch');
  assert.equal(minimatch('src/nested/index.ts','src/**/*.{ts,tsx}'),true);
  assert.equal(minimatch('src/nested/index.js','src/**/*.{ts,tsx}'),false);
  assert.equal(minimatch('src/.hidden/index.ts','src/**/*.ts'),false);
  assert.equal(minimatch('src/.hidden/index.ts','src/**/*.ts',{dot:true}),true);
  const extglob=new Minimatch('src/@(api|lib)/**/*.ts');
  assert.equal(extglob.match('src/api/nested/route.ts'),true);
  assert.equal(extglob.match('src/lib/route.ts'),true);
  assert.equal(extglob.match('src/components/route.ts'),false);
});
test('patched js-yaml is used by ESLint and preserves ordinary YAML parsing', () => {
  const eslintRequire=createRequire(require.resolve('eslint'));
  const configRequire=createRequire(eslintRequire.resolve('@eslint/eslintrc'));
  const {version}=configRequire('js-yaml/package.json');
  const [major,minor,patch]=version.split('.').map(Number);
  assert.ok(major>4 || (major===4 && (minor>3 || (minor===3 && patch>=3))), 'GHSA-2xrw-5p2q-h55j requires js-yaml 4.3.3 or later');
  const yaml=configRequire('js-yaml');
  const fixture='defaults: &defaults\n  enabled: true\n  rules: [lint, test]\nconfig:\n  <<: *defaults\n  count: 2\n';
  assert.deepEqual(yaml.load(fixture).config,{enabled:true,rules:['lint','test'],count:2});
  assert.deepEqual(yaml.load(yaml.dump({value:'a:b',list:[1,2]})),{value:'a:b',list:[1,2]});
});
test('ExcelJS official browser entry still produces valid workbook', async () => {
  const BrowserExcel=require('exceljs/dist/exceljs.min.js');
  const wb=new BrowserExcel.Workbook();
  wb.addWorksheet('Synthetic').addRow(['0000000001',-1.25]);
  const bytes=await wb.xlsx.writeBuffer();
  const nodeBook=new (require('exceljs').Workbook)();
  await nodeBook.xlsx.load(bytes);
  assert.deepEqual(nodeBook.getWorksheet('Synthetic').getRow(1).values.slice(1),['0000000001',-1.25]);
});

test('active session requires current database approval, email verification and unchanged role', async () => {
  const valid={id:42,role:'STAFF_ACCOUNTING',name:'Current name',isApproved:true,emailVerified:true};
  let account=valid, calls=0, unavailable=false;
  const server=loadTs('../lib/server-session.ts',{'@/lib/session':sessionModule,'@/lib/prisma':{prisma:{$queryRaw:async (_strings,_sid,uid,role)=>{
    calls++; assert.equal(uid,42);
    if(unavailable) throw new Error('Synthetic DB failure');
    return account?.isApproved&&account.emailVerified&&account.role===role?[account]:[];
  }}}});
  const token=await createSessionToken({uid:42,role:valid.role,name:'Stale name'});
  assert.equal(await server.verifyActiveSessionToken('invalid'),null);
  assert.equal(calls,0);
  assert.equal((await server.verifyActiveSessionToken(token)).name,valid.name);
  for(const state of [null,{...valid,isApproved:false},{...valid,emailVerified:false},{...valid,role:'AUDITOR_INTERNAL'}]){
    account=state; assert.equal(await server.verifyActiveSessionToken(token),null);
  }
  account=valid; unavailable=true; assert.equal(await server.verifyActiveSessionToken(token),null);
});

test('formerly middleware-only financial endpoints enforce server-side authorization before work', async () => {
  const cases = [
    ['notifications/route.ts','GET','requireFinanceRead'],
    ['notifications/push/route.ts','POST','requireAdmin'],
    ['dashboard/summary/route.ts','GET','requireFinanceRead'],
    ['accrual/jurnal/download/route.ts','GET','requireFinanceRead'],
    ['accrual/realisasi/import/route.ts','POST','requireFinanceWrite'],
    ['accrual/periode-costcenter/import/route.ts','POST','requireFinanceWrite'],
    ['fluktuasi/akun-periodes/route.ts','GET','requireFinanceRead'],
    ['fluktuasi/akun-periodes/route.ts','POST','requireFinanceWrite'],
    ['fluktuasi/akun-periodes/route.ts','DELETE','requireFinanceWrite'],
  ];
  for (const [file,method,guard] of cases) {
    let calls=0;
    const denied={status:401};
    const source=readFileSync(new URL('../app/api/'+file,import.meta.url),'utf8');
    const imports = Object.fromEntries([...source.matchAll(/from ['"](@\/lib\/[^'"]+)['"]/g)].map(m=>[m[1],{}]));
    imports['@/lib/api-auth']={[guard]:async()=>{calls++;return {error:denied};}};
    const route=loadTs('../app/api/'+file,imports);
    const request=new NextRequest('http://localhost/api/test',{method});
    assert.equal(await route[method](request),denied,file+' '+method);
    assert.equal(calls,1);
  }
});

test('security events record only fixed fields and numeric IDs', async () => {
  const {securityEvent}=await import('../lib/security-events.ts');
  const original=console.info;
  let entry;
  try {console.info=(json)=>{entry=JSON.parse(json)};securityEvent('login-success',42, 'synthetic-secret');}
  finally {console.info=original;}
  assert.equal(entry.kind,'security');
  assert.equal(entry.event,'login-success');
  assert.equal(entry.actorId,42);
  assert.equal(entry.targetId,undefined);
  assert.deepEqual(Object.keys(entry).sort(),['actorId','event','kind','timestamp']);
});
test('production security headers explicitly block inline event handler scripts', () => {
  const {applySecurityHeaders}=loadTs('../lib/security-headers.ts',{});
  const r=applySecurityHeaders(new Response());
  const csp=r.headers.get('content-security-policy');
  assert.ok(csp.includes("script-src-attr 'none'"));
  const script = csp.match(/script-src ([^;]+);/)[1];
  assert.match(script, /'nonce-[A-Za-z0-9+/=]+'/);
  assert.ok(!script.includes('unsafe-inline'));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
});


// Exercise the actual migration and real server session SQL using disposable PGlite.
test('persisted grants: logout, password/role changes, admin revocation, legacy rejection and RLS', async () => {
  const {PGlite}=await import('@electric-sql/pglite');
  const db=new PGlite();
  try {
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.users(id integer PRIMARY KEY, name text, email text, password text, role text, "isApproved" boolean, "emailVerified" boolean);
      INSERT INTO users VALUES(42,'Synthetic','synthetic@example.invalid','synthetic-hash','STAFF_ACCOUNTING',true,true);`);
    const migration=readFileSync(new URL('../supabase/migrations/20261223140000_auth_session_revocation.sql',import.meta.url),'utf8');
    assert.equal(migration,readFileSync(new URL('../prisma/migrations/20261223140000_auth_session_revocation/migration.sql',import.meta.url),'utf8'));
    await db.exec(migration);
    const query=(strings,...args)=>db.query(strings.reduce((s,x,i)=>s+(i?'$'+i:'')+x,''),args);
    const prisma={$queryRaw:async (...args)=>(await query(...args)).rows,
      $executeRaw:async (...args)=>(await query(...args)).affectedRows,
      $transaction:fn=>fn(prisma)};
    const server=loadTs('../lib/server-session.ts',{'@/lib/session':sessionModule,'@/lib/prisma':{prisma}});
    const user={id:42,role:'STAFF_ACCOUNTING',name:'Synthetic',password:'synthetic-hash'};
    const first=await server.issueActiveSession(user), second=await server.issueActiveSession(user);
    assert.ok(first&&second&&first!==second);
    assert.equal((await server.verifyActiveSessionToken(first)).uid,42);
    assert.equal(await server.verifyActiveSessionToken(await createSessionToken({uid:42,role:user.role,name:user.name})),null);
    assert.equal(await server.verifyActiveSessionToken(signed({uid:42,role:user.role,name:user.name,exp:exp()})),null);
    const logout=loadTs('../app/api/auth/logout/route.ts',{'@/lib/session':sessionModule,'@/lib/server-session':server,'@/lib/security-events':{securityEvent:()=>{}}});
    const req=origin=>new NextRequest('http://localhost/api/auth/logout',{method:'POST',headers:{origin,cookie:'sigactiva_session='+first}});
    assert.equal((await logout.POST(req('https://invalid.example'))).status,403);
    assert.ok(await server.verifyActiveSessionToken(first));
    assert.equal((await logout.POST(req('http://localhost'))).status,200);
    assert.equal(await server.verifyActiveSessionToken(first),null);
    assert.ok(await server.verifyActiveSessionToken(second));
    await db.exec("UPDATE users SET password='changed' WHERE id=42");
    assert.equal(await server.verifyActiveSessionToken(second),null);
    assert.equal(await server.issueActiveSession(user),null);
    const changed={...user,password:'changed'};
    const third=await server.issueActiveSession(changed);
    await db.exec("UPDATE users SET role='AUDITOR_INTERNAL' WHERE id=42; UPDATE users SET role='STAFF_ACCOUNTING' WHERE id=42;");
    assert.equal(await server.verifyActiveSessionToken(third),null);
    const fourth=await server.issueActiveSession(changed);
    const fifth=await server.issueActiveSession(changed);
    assert.equal(await server.revokeAllUserSessions(42),2);
    assert.equal(await server.verifyActiveSessionToken(fourth),null);
    assert.equal(await server.verifyActiveSessionToken(fifth),null);
    assert.equal((await db.query("SELECT has_table_privilege('anon','public.auth_sessions','SELECT') AS allowed")).rows[0].allowed,false);
    assert.equal((await db.query("SELECT has_table_privilege('authenticated','public.auth_sessions','SELECT') AS allowed")).rows[0].allowed,false);
    assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='public.auth_sessions'::regclass")).rows[0].relrowsecurity,true);
  } finally { await db.close(); }
});
test('account status requires admin and login only discloses state after correct password', async () => {
  let reads=0; const route=loadTs('../app/api/users/check/route.ts',{
    '@/lib/prisma':{prisma:{user:{findUnique:async()=>{reads++;return {emailVerified:true,isApproved:true}}}}},
    '@/lib/api-auth':{requireAdmin:async()=>({error:new Response(null,{status:401})})},
    '@/lib/rate-limit':{getClientIp:()=> 'fixture',checkRateLimit:async()=>({allowed:true})}
  });
  const req=new NextRequest('http://localhost/api/users/check',{method:'POST',body:JSON.stringify({email:'fixture@example.invalid'})});
  assert.equal((await route.POST(req)).status,401);
  assert.equal(reads,0);
});
test('nonce varies, matches forwarded request CSP, and protected responses are non-cacheable', async () => {
  const {createCspNonce,contentSecurityPolicy,applySecurityHeaders}=loadTs('../lib/security-headers.ts',{});
  const a=createCspNonce(),b=createCspNonce();assert.notEqual(a,b);
  const policy=contentSecurityPolicy(a);
  assert.match(policy,new RegExp("nonce-"+a.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&')));
  const resp=applySecurityHeaders(new Response(),a);
  assert.equal(resp.headers.get('content-security-policy'),policy);
  assert.ok(!policy.match(/script-src ([^;]+);/)[1].includes('unsafe-inline'));
  assert.ok(policy.includes("worker-src 'self' blob:"));
});

test('registration response is generic for new and duplicate accounts', async () => {
  let duplicate=false, sent=0;
  const route=loadTs('../app/api/auth/register/route.ts',{
    '@/lib/prisma':{prisma:{user:{create:async()=>{if(duplicate)throw {code:'P2002'};return {id:1}}}}},
    '@/lib/email':{sendVerificationEmail:async()=>{sent++}},
    '@/lib/rate-limit':{getClientIp:()=> 'fixture',checkRateLimit:async()=>({allowed:true})},
    bcryptjs:{hash:async()=> 'synthetic-hash'}
  });
  const req=()=>new NextRequest('http://localhost/api/auth/register',{method:'POST',body:JSON.stringify({username:'fixture',email:'fixture@example.invalid',password:'Test1234',name:'Fixture'})});
  const fresh=await route.POST(req());duplicate=true;
  const existing=await route.POST(req());
  assert.equal(fresh.status,existing.status);assert.deepEqual(await fresh.json(),await existing.json());
  assert.equal(sent,1);
});
