import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeSigActivaOiExpJob,validateSigActivaOiExpJob} from './oi-exp-scope.mjs';

const params={period:'2026.10',itemMode:'all'};
test('uses entire registered detail scope and only the configured three company codes',async()=>{
 const db={fluktuasiSheetRows:{findMany:async query=>{
  assert.deepEqual(query.select,{accountCode:true});
  assert.equal(query.where,undefined);
  return [{accountCode:'62301001'},{accountCode:'62301002'}];
 }}};
 const j=await makeSigActivaOiExpJob(db,{...params,accounts:['99999000'],companies:['1000','2100']});
 assert.deepEqual(j.accounts,['62301001','62301002']);
 assert.deepEqual(j.companies,['2000','7000','7900']);
});
test('holds the job when the account scope is empty, invalid or duplicated',async()=>{
 for(const rows of [[],[{accountCode:'SUBTOTAL'}],[{accountCode:'62301001'},{accountCode:' 62301001 '}]]) {
  await assert.rejects(makeSigActivaOiExpJob({fluktuasiSheetRows:{findMany:async()=>rows}},params));
 }
});

test('fails closed before SAP when either required filter is missing or empty',()=>{
 const valid={...params,accounts:['62301001'],companies:['2000','7900','7000']};
 assert.equal(validateSigActivaOiExpJob(valid).itemMode,'all');
 for(const key of ['accounts','companies']){
  for(const value of [undefined,[],null])assert.throws(()=>validateSigActivaOiExpJob({...valid,[key]:value}),/wajib diisi/);
 }
 for(const companies of [['7900'],['2000','2100','7000'],['2000','7000','7900','2100']])assert.throws(()=>validateSigActivaOiExpJob({...valid,companies}),/Cakupan company code/);
 for(const itemMode of ['open','cleared',undefined])assert.throws(()=>validateSigActivaOiExpJob({...valid,itemMode}),/All Items/);
});