import assert from 'node:assert/strict';
import test from 'node:test';
import {loadDesktopMaster} from './desktop-master';
import {TB_STAGING_ORIGIN,TB_STAGING_PROJECT} from './tb-staging-database';

const january:Parameters<typeof loadDesktopMaster>[1]={companyCode:'2000',fiscalYear:2026,fiscalPeriod:1};
const env={VERCEL_ENV:'preview',COST_TB_MULTIPERIOD_STAGING_ENABLED:'true',
 COST_TB2000_JANUARY_STAGING_ENABLED:'true',COST_TB_STAGING_PILOT_PERIOD:'2026-01',
 COST_TB_PRODUCTION_ENABLED:'false',COST_TB_PRODUCTION_ARCHIVE_ACCESS:'',
 COST_TB2000_FORM_PILOT_ENABLED:'false',COST_TB_PREVIEW_DATABASE_URL:'',
 SUPABASE_URL:TB_STAGING_ORIGIN,DATABASE_URL:`postgres://postgres:test@db.${TB_STAGING_PROJECT}.supabase.co/postgres`};
function fixture(kind:'exact'|'denied'|'description'|'mapping'='exact'){
 const note='Stage TB2000 January approved mapping snapshot';
 const rows=Array.from({length:195},(_,i)=>({id:i+1,coaId:i+1,note:i===0&&kind==='mapping'?'Other period':note}));
 const accounts=rows.map(({id})=>({id,coaCode:String(10000000+id)}));
 let calls=0;
 const db={
  costPeriod:{findFirst:async()=>({id:1,companyId:1,periodStart:new Date('2026-01-01'),company:{groups:[]},adjustments:[],uploads:[]})},
  costCoaMapping:{findMany:async()=>rows},
  costCoa:{findMany:async (args:{where:{active:boolean;id?:{in:number[]};accountGroup?:null}})=>{
   calls++;
   if(args.where.active)return accounts.slice(9);
   assert.deepEqual(args.where,{active:false,id:{in:[1,2,3,4,5,6,7,8,9]},accountGroup:null});
   if(kind==='denied')return [];
   return accounts.slice(0,9).map(c=>({...c,coaDescription:kind==='description'?'Not a code-only reference':c.coaCode}));
  }}
 };
 return {db:db as unknown as Parameters<typeof loadDesktopMaster>[0],calls:()=>calls};
}
test('only the armed January Stage includes the exact 9 inactive code references',async()=>{
 const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,env);
  const exact=fixture(); const master=await loadDesktopMaster(exact.db,january);
  assert.equal(exact.calls(),2); assert.equal(master?.coaDirectory.length,195);
  assert.equal(master?.coaDirectory[0]?.id,1);
  for(const scenario of ['denied','description','mapping'] as const)assert.equal(await loadDesktopMaster(fixture(scenario).db,january),null);
  for(const scope of [{...january,fiscalPeriod:9},{...january,companyCode:'7000' as const},{...january,fiscalYear:2025}]){
   const old=fixture(); assert.equal((await loadDesktopMaster(old.db,scope))?.coaDirectory.length,186);
   assert.equal(old.calls(),1);
  }
  process.env.VERCEL_ENV='production';
  const prod=fixture(); assert.equal((await loadDesktopMaster(prod.db,january))?.coaDirectory.length,186);
  assert.equal(prod.calls(),1);
 }finally{
  for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
});
