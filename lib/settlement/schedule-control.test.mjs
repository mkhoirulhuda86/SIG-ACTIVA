import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { nextScheduleWib, settlementDueWib, validateScheduleRequest, scheduleAvailability } from './schedule-control.ts';

const plan={revision:1, paused:false, minuteOfDay:480,daysMask:31,excludedDates:['2026-12-25']};
test('schedule time is Jakarta, skips weekend, holidays and duplicate workday',()=>{
  assert.equal(nextScheduleWib(plan,new Date('2026-12-24T02:00:00Z')), '2026-12-28T01:00:00.000Z');
  assert.deepEqual(settlementDueWib(plan,new Date('2027-01-01T01:15:00Z')), {date:'2027-01-01',year:2027,period:1});
  assert.equal(settlementDueWib(plan,new Date('2026-12-24T01:20:00Z'),'2026-12-24'),null);
  assert.equal(settlementDueWib(plan,new Date('2026-12-24T02:00:00Z')),null);
  assert.equal(nextScheduleWib({...plan,paused:true},new Date('2026-12-24T01:00:00Z')),null);
});
test('schedule bounds and deployment scope',()=>{
  assert.throws(()=>validateScheduleRequest({...plan,daysMask:0}));
  assert.throws(()=>validateScheduleRequest({...plan,minuteOfDay:1440}));
  assert.throws(()=>validateScheduleRequest({...plan,excludedDates:['2026-02-29']}));
  assert.throws(()=>validateScheduleRequest({...plan,posting:true}));
  assert.equal(scheduleAvailability({VERCEL:'1',VERCEL_ENV:'production'}),null);
  assert.equal(scheduleAvailability({VERCEL:'1',VERCEL_ENV:'production',SETTLEMENT_SCHEDULE_UI_ENABLED:'1'}),'production');
  assert.equal(scheduleAvailability({VERCEL:'1',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'another',SETTLEMENT_SCHEDULE_UI_ENABLED:'1'}),null);
});
test('PostgreSQL daily queue is private and commits at most one intent per workday',async()=>{
  const db=new PGlite();
  try{
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    await db.exec(await readFile(new URL('../../prisma/migrations/20261211121500_add_settlement_schedule_control/migration.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../../prisma/migrations/20261211122500_add_settlement_daily_intent/migration.sql',import.meta.url),'utf8'));
    const tick=async d=>(await db.query('SELECT settlement_enqueue_daily($1::timestamptz)::text AS work_day',[d])).rows[0].work_day;
    assert.equal(await tick('2026-12-24T01:03:00Z'),null);
    await db.exec(`UPDATE "SettlementScheduleControl" SET "paused"=false,"updatedBy"=41,"excludedDates"=ARRAY['2026-12-25']`);
    assert.equal(await tick('2026-12-24T00:59:00Z'),null);
    assert.equal(await tick('2026-12-24T02:00:00Z'),null);
    assert.equal(await tick('2026-12-24T01:03:00Z'),'2026-12-24');
    assert.equal(await tick('2026-12-24T01:03:00Z'),null);
    assert.equal(await tick('2026-12-25T01:03:00Z'),null);
    assert.equal(await tick('2026-12-26T01:03:00Z'),null);
    await db.exec(`UPDATE "SettlementScheduleControl" SET "paused"=true`);
    assert.equal((await db.query('select * from settlement_claim_daily()')).rows.length,0);
    assert.equal((await db.query('select "status" from "SettlementDailyIntent"')).rows[0].status,'QUEUED');
    assert.equal(await tick('2026-12-28T01:03:00Z'),null);
    await db.exec('SET ROLE anon');
    await assert.rejects(db.query('select settlement_enqueue_daily()'));
    await assert.rejects(db.query('select * from "SettlementScheduleControl"'));
    await assert.rejects(db.query('select * from "SettlementDailyIntent"'));
    await db.exec('RESET ROLE');
    await db.exec(`DELETE FROM "SettlementDailyIntent"; UPDATE "SettlementScheduleControl" SET "paused"=false`);
    await db.exec(`INSERT INTO "SettlementDailyIntent" ("workDate","fiscalYear","fiscalPeriod","scheduleRevision","createdBy") SELECT (now() AT TIME ZONE 'Asia/Jakarta')::date,2026,12,1,41`);
    const claimed=(await db.query('select * from settlement_claim_daily()')).rows;assert.equal(claimed.length,1);assert.equal(claimed[0].status,'RUNNING');
    assert.equal((await db.query('select * from settlement_claim_daily()')).rows.length,0);
    await db.exec(`UPDATE "SettlementScheduleControl" SET "paused"=true`);
    assert.equal((await db.query('select status from "SettlementDailyIntent"')).rows[0].status,'RUNNING');
  } finally {await db.close();}
});
