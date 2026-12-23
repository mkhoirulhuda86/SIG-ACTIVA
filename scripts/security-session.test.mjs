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
  const valid = { uid:42,role:'STAFF_ACCOUNTING',name:'Synthetic',exp:exp() };
  for (const patch of [{uid:0},{uid:-1},{uid:'42'},{uid:1.5},{role:'UNKNOWN'},{role:[]},{name:null},{exp:'9999999999'},{exp:1.5}]) {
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
  const server = loadTs('../lib/server-session.ts',{'@/lib/session':sessionModule,'@/lib/prisma':{prisma:{user:{findUnique:async()=>account}}}});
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
  const {POST} = loadTs('../app/api/auth/login/route.ts',{
    '@/lib/session':sessionModule,
    '@/lib/security-events':{securityEvent:()=>{}},
    '@/lib/prisma':{prisma},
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
  const server=loadTs('../lib/server-session.ts',{'@/lib/session':sessionModule,'@/lib/prisma':{prisma:{user:{findUnique:async query=>{
    calls++; assert.equal(query.where.id,42);
    if(unavailable) throw new Error('Synthetic DB failure');
    return account;
  }}}}});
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
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.equal(r.headers.get('x-content-type-options'),'nosniff');
});
