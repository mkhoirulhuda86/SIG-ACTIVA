import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import {createElement} from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';

const sha=s=>createHash('sha256').update(s).digest('hex');
class AgentError extends Error { constructor(message,status){super(message);this.status=status;} }
const server={
 AgentError,sha,equalHash:(a,b)=>a===b,body:async req=>req.body,
 reply:(data,status=200)=>({data,status}),fail:e=>({data:{error:e.message},status:e.status??500}),
 device:async()=> 'D1',user:async()=>({id:7,role:'ADMIN_SYSTEM'}),
};
function load(path,imports={}){
 const raw=readFileSync(new URL(path,import.meta.url),'utf8');
 const output=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const loaded={exports:{}};
 const req=(key)=>{if(!(key in imports))throw Error('Unexpected test import '+key);return imports[key]};
 new Function('require','module','exports',output)(req,loaded,loaded.exports);
 return loaded.exports;
}
const importer=load('./import-model.ts'), policy=load('./agent-publish-policy.ts'), model=load('./agent-model.ts'), access=load('./access.ts'),presence=load('./agent-presence.ts');
const history=load('./agent-history.ts');
const queueOrder=load('../cost-structure/agent/tb-queue-order.ts');
const pickerModel=load('../desktop-agent/device-picker.ts');
const picker=load('../../components/DesktopAgentDevicePicker.tsx',{
 'react/jsx-runtime':jsxRuntime,'@/lib/desktop-agent/device-picker':pickerModel,
});
const writer=load('./agent-publish.ts',{'./agent-server':server,'./agent-model':model,'./import-model':importer,'./agent-publish-policy':policy,'./agent-history':history});
async function scenario({current='none',before=null,incoming='2',flag=true,mode='SAP_SCRIPT',approved=true,otaHint=null}={}){
 const oldFlag=process.env.HPP_AGENT_AUTO_FILL_ENABLED,oldPublish=process.env.HPP_AGENT_SAP_PUBLISH_ENABLED,oldAgent=process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED;
 process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED='true';
 process.env.HPP_AGENT_SAP_PUBLISH_ENABLED='true';
 process.env.HPP_AGENT_AUTO_FILL_ENABLED=String(flag);
 const scope=[{code:'TEST',plant:'7302',name:'Fixture'}],lease='a'.repeat(64);
 const result={year:2099,period:10,mode,rows:scope.map(r=>({...r,cogm:incoming,deliveryQty:incoming}))};
 const job={id:'J1',deviceId:'D1',status:'RUNNING',baselineId:7,requestedById:7,result:null,resultHash:null,leaseUntil:new Date(Date.now()+60000),leaseHash:sha(lease),scope,fiscalYear:2099,fiscalPeriod:10};
 const versions=current==='none'?[]:[{id:9,revision:1,isCurrent:true}];
 const asDecimal=x=>x===null?null:{toFixed:()=>x};
 const observations=current==='none'?[]:[{periodVersionId:9,materialCode:'TEST',materialName:'Fixture',plant:'7302',cogm:asDecimal(before),deliveryQty:asDecimal(before),currency:null,priceUnit:null,quantityUnit:null}];
 const changed=[],otaCalls=[];
 const tx={
  desktopAgentDevice:{updateMany:async()=>({count:1}),findMany:async()=>[]},
  hppSyncJob:{
   findFirst:async({where}={})=>where?.status==='QUEUED'?{createdAt:new Date(0)}:job,findUnique:async()=>job,
   findMany:async()=>[{...job,published:versions.find(v=>v.id===job.publishedId)??null}],
   updateMany:async({where,data})=>{if(!(typeof where.status==='string'?job.status===where.status:where.status.in.includes(job.status)))return {count:0};Object.assign(job,data);return {count:1}},
  },
  user:{findUnique:async()=>({id:7,isApproved:approved,role:'ADMIN_SYSTEM'})},
  hppPeriodVersion:{
   findFirst:async()=>versions.find(x=>x.isCurrent)??null,
   aggregate:async()=>({_max:{revision:versions.at(-1)?.revision??null}}),
   create:async({data})=>{const v={id:10,...data};versions.push(v);return v;},
   updateMany:async({where,data})=>{const v=versions.find(x=>x.id===where.id&&x.isCurrent);if(!v)return {count:0};Object.assign(v,data);changed.push(v.id);return {count:1}},
   update:async({where,data})=>Object.assign(versions.find(x=>x.id===where.id),data)
  },
  hppObservation:{
   findMany:async({where})=>observations.filter(x=>x.periodVersionId===where.periodVersionId),
   createMany:async({data})=>{observations.push(...data);return {count:data.length}}
  },
 };
 const prisma={...tx,$transaction:async(fn,opts)=>{assert.ok([undefined,'Serializable','RepeatableRead'].includes(opts?.isolationLevel));return fn(tx)}};
 const imports={'@/lib/prisma':{prisma},'@/lib/hpp/agent-server':server,'@/lib/hpp/agent-model':model,'@/lib/hpp/agent-presence':presence,'@/lib/hpp/access':access,'@/lib/hpp/agent-publish':writer,'@/lib/hpp/agent-publish-policy':policy,'@/lib/hpp/agent-history':history,'node:crypto':{randomUUID:()=> 'UUID'}};
 Object.assign(imports,{
  '@/lib/desktop-agent/sap-login-server':{hasActiveSapLogin:()=>false,recordSapLoginHeartbeat:()=>false},
  '@/lib/settlement/actual-queue':{actualConfig:()=>null},
  '@/lib/settlement/actual-device-policy':{scopeSettlementDevice:()=>null},
  '@/lib/cost-structure/agent/tb-production-release':{productionTbArchiveConfig:()=>null},
  '@/lib/cost-structure/agent/tb-queue':{},
  '@/lib/cost-structure/agent/tb-protocol':{TB_EXTRACT_KIND:'COST_TB_EXTRACT'},
  '@/lib/cost-structure/agent/tb-queue-order':queueOrder,
  '@/lib/desktop-agent/ota-prod-disabled-bindings':{normalHeartbeatOta:async (_req,id)=>{otaCalls.push(id);return otaHint;}},
 });
 const machine=load('../../app/api/desktop-agent/route.ts',imports), human=load('../../app/api/hpp/sync/route.ts',imports);
 const heartbeat=(state,otaProtocol)=>machine.POST({body:{protocol:1,action:'heartbeat',state,otaProtocol}});
 const complete=()=>machine.POST({body:{protocol:1,action:'complete',kind:'HPP_EXTRACT',jobId:'J1',lease,result}});
 const publish=(replace,overrides={})=>human.POST({body:{action:'publish',jobId:'J1',hash:job.resultHash,currentId:9,reason:'Reviewed forecast',confirm:true,confirmReplace:replace,...overrides}});
 const keep=(overrides={})=>human.POST({body:{action:'keep-current',jobId:'J1',hash:job.resultHash,currentId:9,confirmKeep:true,...overrides}});
 const cancel=()=>human.POST({body:{action:'cancel',jobId:'J1'}});
 const list=()=>human.GET({nextUrl:new URL('https://fixture.test/api/hpp/sync')});
 const review=()=>human.GET({nextUrl:new URL('https://fixture.test/api/hpp/sync?jobId=J1')});
 const restore=()=>{for(const [k,v] of [['HPP_AGENT_AUTO_FILL_ENABLED',oldFlag],['HPP_AGENT_SAP_PUBLISH_ENABLED',oldPublish],['NEXT_PUBLIC_HPP_AGENT_ENABLED',oldAgent]]){if(v===undefined)delete process.env[k];else process.env[k]=v}};
 return {job,versions,observations,changed,otaCalls,heartbeat,complete,publish,keep,cancel,list,review,restore};
}
test('new period fills once and machine retry is idempotent',async()=>{
 const x=await scenario();try{
  assert.equal((await x.complete()).data.status,'PUBLISHED');
  assert.equal((await x.complete()).data.status,'PUBLISHED');
  const row=(await x.list()).data.jobs[0];assert.equal(row.action,'none');assert.match(row.note,/terisi otomatis/);assert.equal((await x.review()).status,409);
  assert.equal(x.versions.length,1);assert.equal(x.versions[0].isCurrent,true);assert.equal(x.observations.length,1);
 }finally{x.restore()}
});
test('placeholder period fills with retained revision; no populated values overwritten',async()=>{
 const x=await scenario({current:'exists'});try{
  assert.equal((await x.complete()).data.status,'PUBLISHED');
  assert.deepEqual(x.versions.map(v=>v.isCurrent),[false,true]);assert.equal(x.observations.length,2);
 }finally{x.restore()}
});
test('existing zero needs explicit replacement and fresh version/hash before commit',async()=>{
 const x=await scenario({current:'exists',before:'0'});try{
  assert.equal((await x.complete()).data.status,'REVIEW');
  assert.equal(x.versions.length,1);assert.equal((await x.publish(false)).status,400);
  assert.equal((await x.publish(true,{currentId:8})).status,409);
  assert.equal((await x.publish(true,{hash:'old'})).status,409);

  assert.equal(x.versions.length,1);assert.equal(x.versions[0].isCurrent,true);
  assert.equal((await x.list()).data.jobs[0].action,'review');
  assert.equal((await x.publish(true)).data.status,'PUBLISHED');
  const finished=(await x.list()).data.jobs[0];assert.equal(finished.action,'none');assert.match(finished.note,/Diganti setelah review.*Reviewed forecast/);
  assert.deepEqual(x.versions.map(v=>v.isCurrent),[false,true]);assert.equal(x.observations[0].cogm.toFixed(),'0');
 }finally{x.restore()}
});
test('identical is marked unchanged with no new version',async()=>{
 const x=await scenario({current:'exists',before:'2'});try{
  assert.equal((await x.complete()).data.status,'UNCHANGED');assert.equal(x.versions.length,1);assert.equal(x.changed.length,0);
 }finally{x.restore()}
});
test('synthetic, unapproved and disabled auto never write dashboard',async()=>{
 for(const opts of [{mode:'SYNTHETIC'},{approved:false},{flag:false}]){
  const x=await scenario(opts);try{
   assert.equal((await x.complete()).data.status,'REVIEW');assert.equal(x.versions.length,0);
   if(opts.mode==='SYNTHETIC')assert.equal((await x.publish(true,{currentId:null})).status,403);
  }finally{x.restore()}
 }
});

test('identical older job has no action and cannot be opened directly',async()=>{
 const x=await scenario({current:'exists',before:'2',flag:false});try{
  assert.equal((await x.complete()).data.status,'REVIEW');
  assert.equal((await x.review()).status,409);
  const [row]=(await x.list()).data.jobs;
  assert.equal(row.label,'Complete');assert.equal(row.action,'none');assert.match(row.note,/identik/);
  assert.equal(x.job.status,'REVIEW');assert.equal(x.versions.length,1);
 }finally{x.restore()}
});
test('keep-current closes review without changing active data and persists the note',async()=>{
 const x=await scenario({current:'exists',before:'0'});try{
  await x.complete();
  assert.equal((await x.review()).status,200);
  assert.equal((await x.cancel()).status,409);
  assert.equal((await x.keep({confirmKeep:false})).status,400);
  assert.equal((await x.keep({currentId:8})).status,409);
  assert.equal((await x.keep()).data.status,'UNCHANGED');
  assert.equal(x.job.reviewedById,7);
  assert.equal(x.versions.length,1);assert.equal(x.versions[0].isCurrent,true);assert.equal(x.changed.length,0);
  const [row]=(await x.list()).data.jobs;
  assert.equal(row.label,'Complete');assert.equal(row.action,'none');assert.match(row.note,/Data lama dipertahankan setelah review/);
  assert.equal((await x.publish(true)).status,409);
 }finally{x.restore()}
});
test('an empty period is never published through manual review',async()=>{
 const x=await scenario({flag:false});try{
  await x.complete();
  const [row]=(await x.list()).data.jobs;
  assert.equal(row.action,'none');assert.match(row.note,/belum ditampilkan/);
  assert.equal((await x.publish(true,{currentId:null})).status,409);
  assert.equal(x.versions.length,0);
 }finally{x.restore()}
});
test('HppSync renders Review only on the actionable row',async()=>{
 const x=await scenario({current:'exists',before:'0'});try{
  await x.complete();
  const pending=(await x.list()).data.jobs[0];
  await x.keep();
  const done=(await x.list()).data.jobs[0];
  const data={devices:[],jobs:[{...pending,id:'pending'},{...done,id:'done'}],isAdmin:false,sapPublishEnabled:true,autoFillEnabled:true,checkedAt:Date.now()};
  const hooks={useEffect:()=>{},useRef:v=>({current:v}),useState:v=>[v,()=>{}]};
  const icon=()=>null;
  const {default:Page}=load('../../app/hpp-cost-intelligence/sap-sync/HppSync.tsx',{
   'react':hooks,'react/jsx-runtime':jsxRuntime,'lucide-react':{RefreshCw:icon,Monitor:icon,Play:icon,ShieldCheck:icon},'sonner':{toast:{}},'../HppUx':{HppLoadingBar:icon,HppSkeleton:icon,useHppReveal:icon},'@/lib/hpp/import-model':importer,'@/lib/hpp/agent-presence':presence,'@/components/DesktopAgentDevicePicker':picker,
   '@/app/components/ui/workspace-feedback':{WorkspaceFeedback:icon},
   '@/hooks/useAdminListing':{useAdminListing:()=>({data,error:null,pending:false,refresh:async()=>{}})},
  });
  const html=renderToStaticMarkup(createElement(Page));
  assert.equal((html.match(/>Review<\/button>/g)??[]).length,1);
  const row=html.match(/<tr[^>]*>(?:(?!<\/tr>).)*Data lama dipertahankan setelah review(?:(?!<\/tr>).)*<\/tr>/)?.[0];
  assert.ok(row);assert.doesNotMatch(row,/<button/);
 }finally{x.restore()}
});

test('ordinary heartbeat keeps HPP routing with OTA disabled or not advertised',async()=>{
 const x=await scenario();try{
  const baseline=await x.heartbeat('READY');
  assert.equal(baseline.status,200);
  assert.equal(baseline.data.nextKind,'HPP_EXTRACT');
  assert.equal('ota' in baseline.data,false);
  assert.deepEqual(x.otaCalls,[]);
  assert.deepEqual(await x.heartbeat('READY',1),baseline);
  assert.deepEqual(await x.heartbeat('RUNNING',1),baseline);
  assert.deepEqual(x.otaCalls,['D1']);
  assert.equal(x.job.status,'RUNNING');
  assert.equal(x.versions.length,0);
 }finally{x.restore()}
});

test('OTA heartbeat adds an advisory hint without claiming or publishing HPP',async()=>{
 const otaHint={protocol:1,baseline:'READY',assigned:true,targetId:'fixture',releaseId:'fixture'};
 const x=await scenario({otaHint});try{
  const baseline=(await x.heartbeat('READY')).data;
  assert.deepEqual((await x.heartbeat('READY',1)).data,{...baseline,ota:otaHint});
  assert.deepEqual(x.otaCalls,['D1']);
  assert.equal(x.job.status,'RUNNING');
  assert.equal(x.versions.length,0);
 }finally{x.restore()}
});
