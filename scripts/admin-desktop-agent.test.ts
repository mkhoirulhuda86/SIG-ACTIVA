import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {NextRequest} from 'next/server';
import {createSessionToken} from '../lib/session';
import {adminJobState} from '../lib/desktop-agent/admin-jobs';
import {hasSafeDesktopAdminDataTarget} from '../lib/desktop-agent/admin-data-target';

const id='00000000-0000-0000-0000-000000000003';
const nextLease=new Date(Date.now()+30_000);
const device={id,name:'Fixture PC',createdAt:new Date(),lastSeenAt:new Date(),runtimeState:'READY',revokedAt:null};
const base={id,deviceId:id,fiscalYear:2026,fiscalPeriod:11,status:'RUNNING',createdAt:new Date(),leaseUntil:nextLease};
const dummy={
 user:{findUnique:async({where:{id:userId}}:{where:{id:number}})=>({id:userId,role:'ADMIN_SYSTEM',isApproved:userId===17})},
 desktopAgentDevice:{findMany:async()=>[device],create:async({data}:{data:{name:string;tokenHash:string;createdById:number}})=>{writes.push(data);return {...device,name:data.name};}},
 hppSyncJob:{findMany:async({where:{status}}:{where:{status:Record<string,unknown>}})=>status.in?[base]:[]},
 $queryRaw:async (chunks:TemplateStringsArray)=>chunks.join('').includes('"SettlementActualJob"')?[{...base,year:2026,period:11,status:'DONE',company:'2000',outcome:'NO_ORDERS'}]:[{...base,status:'REVIEW',companyCode:'7000',reviewDisposition:'PASS_IDENTICAL'}],
 $transaction:async <T>(work:(tx:object)=>Promise<T>)=>work(dummy),
};
const writes:{name:string;tokenHash:string;createdById:number}[]=[];
const target='postgresql://postgres.qkduwopjxagzcdvzsddf:fake@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres';
const staging=target.replace('qkduwopjxagzcdvzsddf','hrphqahroytajufkfkxg');
const baseEnv={
 AUTH_SECRET:'Only an isolated test secret that cannot authenticate to production',
 VERCEL:'1',VERCEL_ENV:'production',DATABASE_URL:target,
 NEXT_PUBLIC_HPP_AGENT_ENABLED:'true',
 SETTLEMENT_ACTUAL_ENABLED:'1',SETTLEMENT_ACTUAL_COMPANIES:'2000',SETTLEMENT_ACTUAL_DEVICE_ID:id,
 COST_TB_PRODUCTION_ENABLED:'true',COST_TB_PRODUCTION_DEVICE_ID:id,COST_TB_PRODUCTION_PROJECT:'qkduwopjxagzcdvzsddf',
 COST_TB_PRODUCTION_ARCHIVE_ACCESS:'a'.repeat(64),COST_TB_PRODUCTION_ARCHIVE_BUCKET:'cost-tb-workbooks-production',
 SUPABASE_URL:'https://qkduwopjxagzcdvzsddf.supabase.co/',
 COST_TB_PREVIEW:'false',COST_TB_PREVIEW_DATABASE_URL:'',
};
const url='https://fixture.invalid/api/admin/desktop-agents';

test('isolated Admin page and API honor signed roles; status reads and registration are minimal',async()=>{
 const nodeModule=require('node:module');
 const originalLoad=nodeModule._load;
 const env=Object.fromEntries(Object.keys(baseEnv).map(k=>[k,process.env[k]]));
 Object.assign(process.env,baseEnv);
 nodeModule._load=function (request:string,parent:unknown,isMain:boolean){
  if(request==='@/lib/prisma')return {prisma:dummy};
  if(request==='server-only')return {};
  return originalLoad.call(this,request.startsWith('@/')?resolve(process.cwd(),request.slice(2)):request,parent,isMain);
 };
 try{
  const {GET,POST}=require('../app/api/admin/desktop-agents/route.ts') as typeof import('../app/api/admin/desktop-agents/route');
  const {middleware}=require('../middleware.ts') as typeof import('../middleware');
  const cookie=(session:string)=>'sigactiva_session='+session;
  const request=(s?:string)=>new NextRequest(url,s?{headers:{cookie:cookie(s)}}:undefined);
  const admin=await createSessionToken({uid:17,role:'ADMIN_SYSTEM',name:'Admin'});
  const unapproved=await createSessionToken({uid:18,role:'ADMIN_SYSTEM',name:'Unapproved'});
  const user=await createSessionToken({uid:19,role:'STAFF_ACCOUNTING',name:'Accounting'});
  const page=(s?:string)=>new NextRequest('https://fixture.invalid/admin/desktop-agents',s?{headers:{cookie:cookie(s)}}:undefined);
  assert.equal(new URL((await middleware(page())).headers.get('location')!).pathname,'/login');
  assert.equal(new URL((await middleware(page(user))).headers.get('location')!).pathname,'/');
  assert.equal((await middleware(page(admin))).status,200);
  assert.equal((await GET(request())).status,401);
  assert.equal((await GET(request(user))).status,403);
  assert.equal((await GET(request(unapproved))).status,403);
  const status=await GET(request(admin));
  assert.match(status.headers.get('cache-control')??'',/private, no-store/);
  const result=await status.json();
  assert.deepEqual(result.devices,[{...device,createdAt:device.createdAt.toISOString(),lastSeenAt:device.lastSeenAt.toISOString()}]);
  assert.deepEqual(result.jobs.map((j:{kind:string;state:string})=>[j.kind,j.state]),[['HPP','working'],['TB','complete'],['SETTLEMENT','complete']]);
  assert.equal(result.login,null);
  const post=(data:unknown,origin='https://fixture.invalid',session=admin)=>new NextRequest(url,{method:'POST',body:JSON.stringify(data),headers:{cookie:cookie(session),origin,'Content-Type':'application/json'}});
  assert.equal((await POST(post({action:'register',name:'Test'},'https://other.invalid'))).status,403);
  assert.equal((await POST(post({action:'register',name:'Test'},'https://fixture.invalid',user))).status,403);
  assert.equal((await POST(post({action:'sap-login',deviceId:id}))).status,404);
  assert.equal((await POST(post({action:'register',name:'\u0000test'}))).status,400);
  assert.equal(writes.length,0);
  const accepted=await POST(post({action:'register',name:' Agent trial '}));
  assert.equal(accepted.status,201);
  const paired=await accepted.json();
  assert.equal(paired.device.name,'Agent trial');
  assert.match(paired.token,/^[a-f0-9]{64}$/);
  assert.equal(writes[0].createdById,17);
  assert.equal(writes[0].tokenHash,createHash('sha256').update(paired.token).digest('hex'));
  assert.equal('tokenHash' in paired.device,false);
  process.env.VERCEL_ENV='preview';
  assert.equal((await GET(request(admin))).status,404);
  assert.equal((await POST(post({action:'register',name:'Not saved'}))).status,404);
  assert.equal(writes.length,1);
 } finally{
  nodeModule._load=originalLoad;
  for(const [key,value] of Object.entries(env)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
});

test('Admin preview cannot query Production; jobs retain queue and review distinctions',()=>{
 assert.equal(hasSafeDesktopAdminDataTarget(baseEnv),true);
 assert.equal(hasSafeDesktopAdminDataTarget({...baseEnv,VERCEL_ENV:'preview',SIG_DESKTOP_ADMIN_PREVIEW:'true'}),false);
 assert.equal(hasSafeDesktopAdminDataTarget({...baseEnv,VERCEL_ENV:'preview',SIG_DESKTOP_ADMIN_PREVIEW:'true',DATABASE_URL:staging}),true);
 assert.equal(hasSafeDesktopAdminDataTarget({...baseEnv,DATABASE_URL:target.replace('pooler.supabase.com','pooler.supabase.com.fixture.invalid')}),false);
 assert.equal(adminJobState('HPP','QUEUED',null,new Date()),'queued');
 assert.equal(adminJobState('TB','REVIEW',null,new Date(),'KEEP_CURRENT'),'complete');
 assert.equal(adminJobState('SETTLEMENT','UNVERIFIED',null,new Date()),'review');
 const page=readFileSync('app/admin/desktop-agents/DesktopAgentAdmin.tsx','utf8');
 assert.match(page,/listing\?\.login&&<td/);
 assert.match(page,/action:'sap-login',deviceId:confirm.id/);
 assert.match(page,/disabled=\{busy\|\|inProgress\|\|!sap\}/);
});
