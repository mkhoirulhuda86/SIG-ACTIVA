import {test} from 'node:test';
import assert from 'node:assert/strict';
import {decodeFagll03Alv,parseFagll03Idr} from './fagll03-alv.mjs';

const scope={periods:['2026.10'],accounts:['12345678'],companies:['2000','7900','7000'],currency:'IDR'};
const row={BUKRS:'2000',HKONT:'0012345678',BELNR:'0000000001',BUDAT:'31.10.2026',HWAER:'IDR',DMSHB:'1.005-'};
const total={HWAER:'IDR',DMSHB:'2.010-'};
test('keeps same-looking transactions and verifies the footer separately',()=>{
 const out=decodeFagll03Alv([row,row,total,{},{}],scope);
 assert.equal(out.rows.length,2);
 assert.equal(out.total,-2010);
 assert.equal(out.groups.size,1);
});
test('rejects missing footer, bad footer, out-of-scope rows and misordered records',()=>{
 assert.throws(()=>decodeFagll03Alv([row],scope),/kontrol/);
 assert.throws(()=>decodeFagll03Alv([row,total],scope),/kontrol/);
 assert.throws(()=>decodeFagll03Alv([row,total,row],scope),/setelah/);
 assert.throws(()=>decodeFagll03Alv([row,{...row,BUKRS:'2100'},total],scope),/outside/);
 assert.throws(()=>decodeFagll03Alv([total],scope));
});
test('IDR parser accepts only the observed notation and zero fractions',()=>{
 assert.equal(parseFagll03Idr('1.234,00-'),-1234);
 assert.equal(parseFagll03Idr('0-'),0);
 for(const v of ['1,01','-10','1,000.00','','9.007.199.254.740.992'])assert.throws(()=>parseFagll03Idr(v));
});
