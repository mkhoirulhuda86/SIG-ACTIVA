import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fagll03Job} from './fagll03-job.mjs';
const data={period:'2026.11',accounts:['62301001'],companies:['7000'],itemMode:'all'};
test('derives bounds independently for each posting month',()=>{
 assert.deepEqual(fagll03Job(data).dates,{field:'posting',from:'2026-11-01',to:'2026-11-30'});
 assert.equal(fagll03Job({...data,period:'2028.02'}).dates.to,'2028-02-29');
 assert.equal(fagll03Job({...data,period:'2026.12'}).dates.to,'2026-12-31');
});
test('rejects dates left over from the previous job or in reverse order',()=>{
 assert.throws(()=>fagll03Job({...data,from:'2026-10-01'}));
 assert.throws(()=>fagll03Job({...data,from:'2026-11-25',to:'2026-11-10'}));
});
test('requires complete explicit scope and item mode',()=>{
 for(const change of [{companies:[]},{accounts:[]},{itemMode:undefined},{itemMode:'__proto__'}])assert.throws(()=>fagll03Job({...data,...change}));
});
test('keeps Open key date and Cleared clearing date distinct from Posting Date',()=>{
 assert.deepEqual(fagll03Job({...data,itemMode:'open',keyDate:'2026-11-30'}).dates,{field:'key-date',keyDate:'2026-11-30'});
 assert.throws(()=>fagll03Job({...data,itemMode:'open',from:'2026-11-01'}));
 assert.throws(()=>fagll03Job({...data,itemMode:'cleared'}));
 assert.equal(fagll03Job({...data,itemMode:'cleared',from:'2026-11-01',to:'2026-11-30'}).dates.field,'clearing');
});
test('job stores a copy of the scope for each month',()=>{
 const accounts=['62301001'],companies=['7000'];
 const a=fagll03Job({...data,accounts,companies});
 accounts[0]='62301002';companies[0]='2000';
 const b=fagll03Job({...data,period:'2026.12',accounts,companies});
 assert.deepEqual(a.accounts,['62301001']);assert.deepEqual(a.companies,['7000']);
 assert.deepEqual(b.accounts,['62301002']);assert.deepEqual(b.companies,['2000']);
 assert.ok(Object.isFrozen(a.accounts));
});
