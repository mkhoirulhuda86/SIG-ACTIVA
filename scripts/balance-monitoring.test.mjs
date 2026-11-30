import test from 'node:test';
import assert from 'node:assert/strict';
import {RAW_HEADERS,rawHeaderMap,rawRow,partyMaster,accountMaster,resolveMaster} from '../lib/balance-monitoring/import-model.mjs';
import {classify,aggregate} from '../lib/balance-monitoring/engine.mjs';
test('only source SAP headers; ignore derived formula, preserve document code',()=>{
 const map=rawHeaderMap([...RAW_HEADERS.map(v=>({v})),{v:'Status'}]);
 const data=['2000','00001234','','KR',45930,45930,'-10.25','IDR','-10.25','IDR','','','','','','','21212001','','000123','','USER',''].map(v=>({v}));
 data.push({f:'NOW()',v:'incorrect'});
 const row=rawRow(data,map,'AP',3);
 assert.equal(row.documentNumber,'00001234');assert.equal(row.vendorKey,'123');assert.equal(row.amountLocal,'-10.25');assert.equal(row.status,undefined);
 assert.throws(()=>rawRow(data.map((c,i)=>i===6?{f:'SUM(A1)',v:12}:c),map,'AP',4));
 const parties=partyMaster([['00123','A','Related Party'],['123','B','Third Party'],['9','C','Third Party']]);
 assert.deepEqual(parties.conflicts,['123']);assert.equal(parties.valid.length,1);
 const accounts=accountMaster([['Trade Payable','21212001'],['','21212002']]);
 assert.equal(accounts.valid[1].group,'Trade Payable');
 const resolved=resolveMaster(row,new Map(parties.valid.map(p=>[p.code,p])),new Map(accounts.valid.map(a=>[a.gl,a])));
 assert.equal(resolved.partyStatus,'UNMAPPED');assert.equal(resolved.normalSide,'C');
});
test('cutoff, master-controlled signs and gross/net amounts',()=>{
 const base={postingDate:'2025-09-29',clearingDate:null,amountLocal:'-10.25',localCurrency:'IDR'},b='2026-09-30',m='2026-11-20';
 const c=(row={},account={normalSide:'C'})=>classify({...base,...row},account,b,m);
 assert.equal(c().status,'LO');assert.equal(c({postingDate:'2025-09-30'}).status,'OS');
 assert.equal(c({amountLocal:'10'}).status,'AB');assert.equal(c({},null).status,'UNMAPPED');
 assert.equal(c({clearingDate:b}),null);assert.equal(c({clearingDate:m}).movement,'Closed');
 assert.equal(c({postingDate:'2026-10-01'}),null);
 const [a]=aggregate([c(),c({clearingDate:m})]);assert.equal(a.baseline,a.open+a.closed);assert.equal(a.grossOpen,10250000000000n);
});
