import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {adminJobState} from './admin-jobs';
import {hasSafeDesktopAdminDataTarget,remoteSapLoginConfig,isFreshLoginSignal,isSapLoginOutcome,isSapLoginClaim} from './sap-login-policy';

const id='00000000-0000-0000-0000-000000000003';
const config={VERCEL_ENV:'production',SIG_SAP_LOGIN_PRODUCTION:'true',NEXT_PUBLIC_HPP_AGENT_ENABLED:'true',
 SIG_SAP_LOGIN_DEVICE_ID:id,SIG_SAP_LOGIN_OPERATOR_ID:'17',
 DATABASE_URL:'postgresql://postgres.qkduwopjxagzcdvzsddf:placeholder@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres'};
test('login eligibility fails closed outside exact production database and paired scope',()=>{
 assert.deepEqual(remoteSapLoginConfig(config),{deviceId:id,operatorId:17});
 for(const overrides of [{VERCEL_ENV:'preview'},{SIG_SAP_LOGIN_PRODUCTION:undefined},{SIG_SAP_LOGIN_OPERATOR_ID:'0'},
  {SIG_SAP_LOGIN_DEVICE_ID:'bad'}, {DATABASE_URL:config.DATABASE_URL.replace('qkduwopjxagzcdvzsddf','hrphqahroytajufkfkxg')},
  {DATABASE_URL:config.DATABASE_URL.replace('pooler.supabase.com','pooler.supabase.com.example.invalid')}])
  assert.equal(remoteSapLoginConfig({...config,...overrides}),null);
});
test('login signal rejects stale or future status and unknown outcomes',()=>{
 const now=new Date('2026-12-13T04:59:00Z');
 assert.equal(isFreshLoginSignal(new Date(now.getTime()-44_999),now),true);
 assert.equal(isFreshLoginSignal(new Date(now.getTime()-45_000),now),false);
 assert.equal(isFreshLoginSignal(new Date(now.getTime()+1),now),false);
 assert.equal(isSapLoginOutcome('SAP_READY'),true);
 assert.equal(isSapLoginOutcome('CUSTOM_SCRIPT'),false);
 assert.equal(isSapLoginClaim('f'.repeat(64)),true);
 assert.equal(isSapLoginClaim('uppercase'.repeat(8)),false);
});
test('queue distinguishes active work, expired leases, review and completed matches',()=>{
 const n=new Date('2026-12-13T00:00:00Z'), future=new Date(n.getTime()+1);
 assert.equal(adminJobState('HPP','RUNNING',future,n),'working');
 assert.equal(adminJobState('HPP','RUNNING',n,n),'failed');
 assert.equal(adminJobState('TB','REVIEW',null,n,'PASS_IDENTICAL'),'complete');
 assert.equal(adminJobState('SETTLEMENT','POSTING',n,n),'review');
 assert.equal(adminJobState('SETTLEMENT','DONE',null,n,'ACTUAL_EXCEPTION'),'review');
 assert.equal(adminJobState('SETTLEMENT','DONE',null,n,'NO_ORDERS'),'complete');
});
test('only admin session and exact machine command routes are allowed',()=>{
 const admin=readFileSync('app/api/admin/desktop-agents/route.ts','utf8');
 const machine=readFileSync('app/api/desktop-agent/sap-login/route.ts','utf8');
 const migration=readFileSync('prisma/migrations/20261213053000_admin_desktop_agent_login/migration.sql','utf8');
 const runtime=readFileSync('lib/desktop-agent/sap-login-server.ts','utf8');
 assert.match(admin,/user\(req,false,true\)/);assert.match(admin,/user\(req,true,true\)/);
 assert.doesNotMatch(admin,/tokenHash|compactPacket|\.result,/);
 assert.match(machine,/await device\(req\)/);assert.match(machine,/Object.keys\(b\).length===5/);
 assert.match(runtime,/FOR UPDATE/);assert.match(runtime,/actor\?\.role!=='ADMIN_SYSTEM'/);
 assert.match(runtime,/claimed|claim_hash=\$\{sha\(claim\)\}/);
 assert.match(migration,/ENABLE ROW LEVEL SECURITY/);assert.match(migration,/FROM PUBLIC, anon, authenticated/);
});

test('admin Preview cannot fall back to Production database',()=>{
 const preview={...config,VERCEL_ENV:'preview',SIG_DESKTOP_ADMIN_PREVIEW:'true'};
 assert.equal(hasSafeDesktopAdminDataTarget(config),true);
 assert.equal(hasSafeDesktopAdminDataTarget(preview),false);
 assert.equal(hasSafeDesktopAdminDataTarget({...preview,DATABASE_URL:preview.DATABASE_URL.replace('qkduwopjxagzcdvzsddf','hrphqahroytajufkfkxg')}),true);
});

test('standalone security diagnostics are not a sidebar item and remain admin-only',()=>{
 const sidebar=readFileSync('app/components/Sidebar.tsx','utf8');
 const middleware=readFileSync('middleware.ts','utf8');
 const diagnostics=readFileSync('app/security-status/page.tsx','utf8');
 assert.doesNotMatch(sidebar,/href: '\/security-status'/);
 assert.match(middleware,/ADMIN_PAGE_PATHS[^\n]*'\/security-status'/);
 assert.match(diagnostics,/autoRefresh, setAutoRefresh\] = useState\(false\)/);
});
