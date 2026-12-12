import assert from 'node:assert/strict';
import test from 'node:test';
import {compareExistingTb,type TbComparableLine} from './tb-existing-comparison';
function row(coaId:number, amount:string, adjustmentAmount='0', finalAmount=amount):TbComparableLine{
 return {costGroupId:1,natureId:1,coaId,sourceAmount:amount,adjustmentAmount,finalAmount};
}
test('ignore ordering and explicit extra zero; compare accounting line amounts',()=>{
 const a=[row(1,'0.10'),row(1,'0.2'),row(2,'123456789012345678.91')];
 const b=[row(3,'-0'),row(2,'123456789012345678.91'),row(1,'0.30')];
 assert.equal(compareExistingTb(a,b).disposition,'PASS_IDENTICAL');
});
test('equal grand total with different accounts does not pass',()=>{
 const r=compareExistingTb([row(1,'900'),row(2,'300')],[row(1,'800'),row(2,'400')]);
 assert.equal(r.disposition,'REPLACE_CONFIRMATION');
 assert.equal(r.changedKeys,2);
 assert.deepEqual(r.sample[0],{key:'1:1:1',before:'900.00',after:'800.00',sourceChanged:true,adjustmentChanged:false});
});
test('different adjustment still requires confirmation with an unchanged final total',()=>{
 assert.equal(compareExistingTb([row(1,'100','15','115')],[row(1,'105','10','115')]).disposition,'REPLACE_CONFIRMATION');
});
test('do not pass missing or malformed accounting data',()=>{
 assert.equal(compareExistingTb([], [row(1,'1')]).disposition,'UNVERIFIED');
 assert.equal(compareExistingTb(null, [row(1,'1')]).disposition,'NEW');
 assert.throws(()=>compareExistingTb([row(1,'')], [row(1,'1')]));
});
