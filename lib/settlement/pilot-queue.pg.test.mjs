import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

class AgentError extends Error {
  constructor(message,status){super(message);this.status=status;}
}

test('real PostgreSQL pilot lifecycle: enqueue, claim once, validate result, block retries', async () => {
  const db = new PGlite();
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
  const migration = new URL('../../prisma/migrations/20261211094500_add_settlement_pilot_job/migration.sql',import.meta.url);
  await db.exec(await readFile(migration,'utf8'));
  const wrap = (pg) => {
    const sql = (strings,vars)=> strings.reduce((a,x,i)=>a+(i ? '$'+i : '')+x,'');
    return {
      async $queryRaw(strings,...vars){return (await pg.query(sql(strings,vars), vars)).rows;},
      async $executeRaw(strings,...vars){return (await pg.query(sql(strings,vars), vars)).affectedRows;},
      async $transaction(fn){return pg.transaction(tx=>fn(wrap(tx)));},
    };
  };
  globalThis.__pilotFixture={prisma:wrap(db),AgentError,secret:()=>randomBytes(32).toString('hex'),
    sha:s=>createHash('sha256').update(s).digest('hex')};
  const fixture = name => 'data:text/javascript,'+encodeURIComponent('export const {'+name+'}=globalThis.__pilotFixture;');
  const hooks = registerHooks({resolve(spec, context, next){
    if(spec==='@/lib/prisma') return {url:fixture('prisma'),shortCircuit:true};
    if(spec==='@/lib/hpp/agent-server') return {url:fixture('AgentError,secret,sha'),shortCircuit:true};
    if(spec==='./agent-result') return next('./agent-result.ts',context);
    return next(spec,context);
  }});
  try {
    const q = await import('./pilot-queue.ts');
    const scope = {company:'7000',deviceId:'00000000-0000-4000-8000-000000000001'};
    const other = {...scope,deviceId:'00000000-0000-4000-8000-000000000002'};
    const created = await q.enqueue(scope,21,2026,12);
    assert.equal(await q.hasPending(scope),true);
    assert.equal(await q.hasPending(other),false);
    await assert.rejects(q.enqueue(scope,21,2026,12),{status:409});
    assert.equal(await q.claim(other),null);
    const first = await q.claim(scope);
    assert.equal(first.id,created.id);
    assert.equal(first.parameters.mode,'TEST_RUN');
    assert.equal(await q.claim(scope),null);
    const result = {...first.parameters,status:'TEST_PASSED',orders:2500,artifacts:['private.json']};
    await assert.rejects(q.finish(scope,first.id,'0'.repeat(64),result),{status:409});
    await assert.rejects(q.finish(scope,first.id,first.lease,{...result,company:'2000'}),{status:400});
    assert.deepEqual(await q.finish(scope,first.id,first.lease,result),{status:'DONE'});
    const report=(await q.readJobs(scope))[0].result;
    assert.equal(report.orders,2500);
    assert.equal(report.posted,false);
    assert.equal(report.artifacts,undefined);
    await assert.rejects(q.finish(scope,first.id,first.lease,result),{status:409});
    await q.enqueue(scope,21,2026,12);
    const next=await q.claim(scope);
    await db.query('UPDATE "SettlementPilotJob" SET "leaseUntil"=now()-interval \'1 second\' WHERE "id"=$1',[next.id]);
    assert.equal(await q.claim(scope),null);
    assert.equal((await q.readJobs(scope)).find(row=>row.id===next.id).status,'UNVERIFIED');
    await assert.rejects(q.enqueue(scope,21,2026,12),{status:409});
    await db.exec('SET ROLE anon');
    await assert.rejects(db.query('SELECT * FROM "SettlementPilotJob"'));
    await db.exec('RESET ROLE');
  } finally {
    hooks.deregister();
    delete globalThis.__pilotFixture;
    await db.close();
  }
});
