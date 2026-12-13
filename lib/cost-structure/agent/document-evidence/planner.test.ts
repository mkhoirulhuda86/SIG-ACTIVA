import assert from 'node:assert/strict';
import test from 'node:test';
import type { Prisma } from '@prisma/client';
import { decimal } from '../../../cost-fluctuation/analysis/math';
import { prepareDocumentEvidence } from './planner';
import { evidenceDevice, queueNextAcceptedEvidence } from './repository';

const device='11111111-1111-4111-8111-111111111111';
const run=(id:number)=>({id,isActive:true,status:'SUCCESS',uploadId:id+400,sourceSnapshotJson:{sourceMode:'SAP_LIVE'},
  upload:{isActiveVersion:true,storageProvider:'TB_SAP_ARCHIVE'}});
const current={id:10,companyId:7,fiscalYear:2026,fiscalPeriod:1,company:{companyCode:'7000'},status:'CALCULATED',
  periodEnd:new Date('2026-01-31'),activeCalculationRun:run(20)};
const prior={...current,id:9,fiscalYear:2025,fiscalPeriod:12,status:'FINALIZED',activeCalculationRun:run(19)};
function mock(currentRow=current,previousRow=prior){
  let calls=0,queued=false;
  const tx={
    costPeriod:{findFirst:async()=>currentRow.status==='FINALIZED'?{id:10}:null,findUnique:async({where}:{where:{id?:number;companyId_fiscalYear_fiscalPeriod?:unknown}})=>{
      if(where.id)return currentRow;
      assert.deepEqual(where.companyId_fiscalYear_fiscalPeriod,{companyId:7,fiscalYear:2025,fiscalPeriod:12});
      return previousRow;
    }},
    costActualLine:{findMany:async({where}:{where:{calculationRunId:number|{in:number[]}}})=>{
      const ids=typeof where.calculationRunId==='number'?[where.calculationRunId]:where.calculationRunId.in;
      return ids.map(calculationRunId=>({calculationRunId,coa:{coaCode:'67220019'},costGroupId:1,natureId:7,
       nature:{code:'N07',name:'Umum'},lineType:'COA',ruleCode:null,costGroup:{code:'ADUM',name:'ADUM'},finalAmount:decimal(calculationRunId===20?125:100)}));
    }},
    costMaterialityRule:{findMany:async()=>[{id:1,companyId:7,costGroupId:null,comparisonType:'MOM',amountThreshold:decimal(10),percentThreshold:null,
      operator:'OR',validFrom:new Date('2024-01-01'),validTo:null}]},
    $queryRaw:async(parts:TemplateStringsArray,...params:unknown[])=>{
      calls++;
      const sql=parts.join('?');
      if(sql.includes('FOR UPDATE'))return [{id:device}];
      if(sql.includes('INSERT INTO')){
        assert.match(sql,/ON CONFLICT \(lineage_key\) DO NOTHING/);
        assert.equal(params[6],'QUEUED');
        queued=true;return [{id:'job-fixture',status:'QUEUED'}];
      }
      assert.match(sql, /WHERE p.status='FINALIZED'/);
      assert.match(sql, /p.id=\? AND r.id=\?/);
      const [, , periodId, repeatedPeriodId, runId]=params;
      assert.equal(periodId,repeatedPeriodId);
      return queued||currentRow.status!=='FINALIZED'||(periodId!==null&&(periodId!==10||runId!==20))
        ?[]:[{periodId:10,runId:20}];
    },
  } as unknown as Prisma.TransactionClient;
  return {tx,calls:()=>calls};
}

test('planner reads the previous fiscal month and ignores unaccepted or superseded/invalid TB',async()=>{
  const {tx}=mock();
  assert.equal((await prepareDocumentEvidence(tx,{periodId:10,runId:20}))?.accounts[0].delta,'25.00');
  assert.equal(await prepareDocumentEvidence(tx,{periodId:10,runId:22}),null);
  assert.equal(await prepareDocumentEvidence(mock({...current,status:'UPLOADED'}).tx,{periodId:10,runId:20}),null);
  assert.equal(await prepareDocumentEvidence(mock(current,{...prior,status:'CALCULATED'}).tx,{periodId:10,runId:20}),null);
});
test('queue prepares exactly one job for the authorized device and pinned pair',async()=>{
  assert.equal(evidenceDevice(device,'another-device'),null);
  const {tx,calls}=mock({...current,status:'FINALIZED'});const pair=evidenceDevice(device,device)!;
  const rollout=new Date('2026-01-01');
  assert.equal((await queueNextAcceptedEvidence(tx,pair,rollout))?.status,'QUEUED');
  assert.equal(await queueNextAcceptedEvidence(tx,pair,rollout),null);
  assert.equal(calls(),5);
});


test('finalization handoff pins the exact finalized run and shares dedup with the poll recovery',async()=>{
  const pair=evidenceDevice(device,device)!;
  const rollout=new Date('2026-01-01');
  const target={periodId:10,runId:20};
  const {tx}=mock({...current,status:'FINALIZED'});
  assert.equal(await queueNextAcceptedEvidence(tx,pair,rollout,{...target,runId:21}),null);
  assert.equal(await queueNextAcceptedEvidence(mock().tx,pair,rollout,target),null);
  assert.equal((await queueNextAcceptedEvidence(tx,pair,rollout,target))?.status,'QUEUED');
  assert.equal(await queueNextAcceptedEvidence(tx,pair,rollout),null);
  assert.equal(await queueNextAcceptedEvidence(tx,pair,rollout,target),null);
});
