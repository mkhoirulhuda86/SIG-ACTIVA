import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { PGlite } from '@electric-sql/pglite';
import ts from 'typescript';
import {parseAdjustmentDraft,impactFromTarget,isCoalAdjustmentTarget} from '../lib/cost-structure/adjustments/input.ts';
import * as coalReference from '../lib/cost-structure/adjustments/coal-reference.ts';
const audit=[], rows=[];
const p={id:1,companyId:7,company:{companyCode:'7000'},status:'CALCULATED',activeCalculationRunId:42,uploads:[{id:50}]};
const run={id:42,isActive:true};
const group={id:2,code:'HPP',name:'HPP',companyId:7,active:true};
const nature={id:4,name:'Bahan Baku',costGroupId:2,calculationType:'MAPPED',active:true,costGroup:group};
let running=false,locks=0;
const tx={
 costPeriod:{findUnique:async()=>p,update:async({data})=>Object.assign(p,data)},
 costCalculationRun:{findFirst:async()=>running?{id:100}:null,updateMany:async({data})=>{Object.assign(run,data);return {count:1};}},
 costNature:{findFirst:async({where})=>where.costGroupId===2&&where.id===4&&where.costGroup.companyId===7?nature:null},
 costCoa:{findFirst:async()=>null},
 costAdjustment:{
  findFirst:async({where})=>rows.find(x=>where.id?x.id===where.id&&x.periodId===where.periodId:
   x.periodId===where.periodId&&x.uploadId===where.uploadId&&x.createdById===where.createdById&&x.amount.equals(where.amount)&&
   x.costGroupId===where.costGroupId&&x.natureId===where.natureId&&x.reason===where.reason&&x.reference===where.reference&&where.status.in.includes(x.status))??null,
  create:async({data})=>{const row={id:rows.length+1,...data,costGroup:group,nature,coa:null};rows.push(row);return row;},
  update:async({where,data})=>Object.assign(rows.find(x=>x.id===where.id),data),
 },
 costAuditLog:{create:async({data})=>{audit.push(data);return data;}},
};
const mocks={'@prisma/client':{Prisma},'@/lib/prisma':{prisma:{$transaction:async fn=>await fn(tx)}},'./input':{impactFromTarget,isCoalAdjustmentTarget},
 './coal-reference':coalReference,
 './period-lock':{lockAdjustmentPeriod:async()=>{locks++;}}};
const src=readFileSync(new URL('../lib/cost-structure/adjustments/service.ts',import.meta.url),'utf8');
const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const m={exports:{}};new Function('require','module','exports',js)(name=>{assert.ok(name in mocks,name);return mocks[name];},m,m.exports);
const {createPeriodAdjustment:create,reviewPeriodAdjustment:review}=m.exports;
const draft=parseAdjustmentDraft({groupId:2,natureId:4,amount:'125.50',direction:'ADD',reason:'Koreksi uji Bahan Baku',reference:'TEST'});
try{
 await assert.rejects(create(1,1,{...draft,groupId:9}),/Subgrup/);
 const a=await create(1,1,draft);
 assert.equal(a.status,'APPROVED');assert.equal(a.shouldRecalculate,true);
 assert.equal(run.isActive,false);assert.equal(p.activeCalculationRunId,null);assert.equal(p.status,'SOURCE_RECONCILED');
 assert.equal(rows[0].impactKind,'HPP_BASIS_AND_NATURE');assert.equal(rows[0].reviewedById,1);
 assert.equal((await create(1,1,draft)).id,a.id);assert.equal(rows.length,1);
 const old={...rows[0],id:2,status:'DRAFT',reviewedById:null};rows.push(old);
 p.uploads=[{id:51}];await assert.rejects(review(1,2,1,'approve',false),/Versi upload/);
 p.uploads=[{id:50}];running=true;await assert.rejects(review(1,2,1,'approve',false),/sedang berjalan/);running=false;
 assert.equal((await review(1,2,1,'approve',false)).status,'APPROVED');
 p.status='NOT_STARTED';p.uploads=[];
 const deferred=await create(1,1,{...draft,reason:'Penyesuaian sebelum upload siap'});
 assert.equal(deferred.status,'APPROVED');assert.equal(deferred.shouldRecalculate,false);assert.equal(rows.at(-1).uploadId,null);
 assert.deepEqual(audit.map(e=>e.action),['SAVE_COST_ADJUSTMENT','APPROVE_COST_ADJUSTMENT','SAVE_COST_ADJUSTMENT']);
 p.status='FINALIZED';await assert.rejects(create(1,1,draft),/sudah final/);
 assert.ok(locks>=8);
 const db=new PGlite();
 try{
  await db.exec('CREATE TABLE users(id integer primary key); CREATE TABLE cost_adjustments(id integer primary key, "periodId" integer); INSERT INTO cost_adjustments VALUES(1,1);');
  await db.exec(readFileSync(new URL('../prisma/migrations/20261211232000_cost_adjustment_workflow/migration.sql',import.meta.url),'utf8'));
  const legacy=(await db.query('SELECT status,"impactKind" FROM cost_adjustments WHERE id=1')).rows[0];
  assert.deepEqual(legacy,{status:'APPROVED',impactKind:'NATURE'});
  await assert.rejects(db.exec("INSERT INTO cost_adjustments(id,\"periodId\",\"impactKind\") VALUES(2,1,'TOTAL_OVERRIDE');"),/check constraint/);
 }finally{await db.close();}
 console.log('adjustment smoke: category and subgroup, direct apply, wait for source, stale upload and finalization guards, recalculation, legacy migration');
}catch(e){console.error(e);process.exitCode=1;}
