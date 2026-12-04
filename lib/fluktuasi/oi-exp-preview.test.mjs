import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateSigActivaOiExpJob} from './oi-exp-scope.mjs';
import {isOiExpStaging,fixtureResult,oiExpFixturePreview,restoreOiExpJob} from './oi-exp-preview.mjs';

const staging={VERCEL_ENV:'preview',OI_EXP_AGENT_STAGING:'true',DATABASE_URL:'postgresql://sig_hpp_preview_runtime.hrphqahroytajufkfkxg:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'};
const job=validateSigActivaOiExpJob({period:'2026.10',itemMode:'all',accounts:['12345678','34567890'],companies:['2000','7900','7000']});
test('only explicit preview with the exact staging database may execute',()=>{
 assert.equal(isOiExpStaging(staging),true);
 assert.equal(isOiExpStaging({...staging,VERCEL_ENV:'production'}),false);
 assert.equal(isOiExpStaging({...staging,OI_EXP_AGENT_STAGING:'false'}),false);
 assert.equal(isOiExpStaging({...staging,DATABASE_URL:staging.DATABASE_URL.replace('hrphqahroytajufkfkxg','qkduwopjxagzcdvzsddf')}),false);
 assert.equal(isOiExpStaging({...staging,DATABASE_URL:staging.DATABASE_URL.replace('pooler.supabase.com','pooler.supabase.com.evil.invalid')}),false);
});
test('queue restores canonical scope and rejects missing markers and companies',()=>{
 assert.deepEqual(restoreOiExpJob(job),job);
 assert.throws(()=>restoreOiExpJob({...job,companies:[]}));
 assert.throws(()=>restoreOiExpJob({...job,dates:{field:'clearing'}}));
});
test('hosted preview accepts exact fixture only, never SAP rows',()=>{
 const payload=fixtureResult(job);
 const preview=oiExpFixturePreview(job,payload);
 assert.equal(preview.controlTotal,-100);
 assert.equal(preview.transactionCount,2);
 assert.ok(!Object.hasOwn(preview,'accounts'));
 assert.throws(()=>oiExpFixturePreview(job,{...payload,mode:'SAP_SCRIPT'}));
 assert.throws(()=>oiExpFixturePreview(job,{...payload,accounts:[{...payload.accounts[0],documentNumber:'0001'},payload.accounts[1]]}));
 assert.throws(()=>oiExpFixturePreview(job,{...payload,accounts:[{...payload.accounts[0],amount:1},payload.accounts[1]]}));
});
