import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMature7000Control, recoverMature7000AdumTail, rincian7000Primary } from './mature-7000-controls';
import type { ParsedSourceRow, LogicalSourceCode } from './types';

const row = (source:LogicalSourceCode, n:number, gl:string|null, amount:string|null, rawDataJson:Record<string,string|null>={}, descriptionRaw:string|null=null):ParsedSourceRow=>({
  logicalSourceCode:source,originalSheetName:source,sourceRowNumber:n,coaCodeRaw:gl,amount,amountRaw:amount,rawDataJson,
  descriptionRaw,sourceGroupRaw:null,
});
const sourceRows = [
  row('CC_PROD',14,'52100001','-15'),
  row('CC_PROD',15,'61110001','20'),row('CC_PROD',16,'62140001','80'),
  row('CC_PROD',17,'97000476',null),row('CC_PROD',18,null,'150',{},'* Debit'),
  row('CC_WHRPG',14,'62140001','50'),row('CC_WHRPG',15,'97000476',null),row('CC_WHRPG',16,null,'60',{},'* Debit'),
  row('AUDIT_RINCIAN',3,null,null,{COLUMN_1:'G/L acc',COLUMN_10:'prod',COLUMN_13:'by umum'}),
  row('AUDIT_RINCIAN',4,null,null,{COLUMN_1:'61110001',COLUMN_10:'20',COLUMN_13:'0'}),
  row('AUDIT_RINCIAN',5,null,null,{COLUMN_1:'62140001',COLUMN_10:'80',COLUMN_13:'0'}),
  row('AUDIT_RINCIAN',6,null,null,{COLUMN_1:'64220005',COLUMN_10:'0',COLUMN_13:'-2'}),
  row('AUDIT_RINCIAN',7,null,null,{COLUMN_1:'67110002',COLUMN_10:'0',COLUMN_13:'15'}),
];

test('final CC_PROD uses a GL-by-GL comparison, retains SAP Debit difference',()=>{
  const result=evaluateMature7000Control(sourceRows,'CC_PROD',null);
  assert.equal(result?.primaryAmount,'100.00');
  assert.equal(result?.rawDebitAmount,'150.00');
  assert.equal(result?.rawDebitDifference,'-65.00');
  const corrupt=sourceRows.map(r=>r.logicalSourceCode==='AUDIT_RINCIAN'&&r.sourceRowNumber===4?{...r,rawDataJson:{...r.rawDataJson,COLUMN_10:'21'}}:
    r.logicalSourceCode==='AUDIT_RINCIAN'&&r.sourceRowNumber===5?{...r,rawDataJson:{...r.rawDataJson,COLUMN_10:'79'}}:r);
  assert.equal(evaluateMature7000Control(corrupt,'CC_PROD',null),null,'equal total is not enough');
  assert.equal(evaluateMature7000Control(sourceRows.map(r=>r.coaCodeRaw==='61110001'?{...r,amount:null}:r),'CC_PROD',null),null,'blank primary GL is not permitted');
});
test('WHRPG requires verified workbook helper control, with blank internal GL only',()=>{
  assert.equal(evaluateMature7000Control(sourceRows,'CC_WHRPG','50.00')?.rawDebitDifference,'-10.00');
  assert.equal(evaluateMature7000Control(sourceRows,'CC_WHRPG','51.00'),null);
  assert.equal(evaluateMature7000Control(sourceRows,'CC_WHRPG',null),null);
});
test('appended ADUM details must be unique, match Rincian by GL and close original Debit exactly',()=>{
  const base=[row('CC_ADUM',14,'61110001','100'),row('CC_ADUM',15,null,'113',{},'* Debit')];
  const tail=[row('CC_ADUM',17,'64220005','-2'),row('CC_ADUM',18,'67110002','15')];
  const expected=rincian7000Primary(sourceRows,'by umum');
  assert.deepEqual(recoverMature7000AdumTail(base,tail,expected),tail);
  assert.deepEqual(recoverMature7000AdumTail(base,[{...tail[0],amount:'-1'},{...tail[1],amount:'14'}],expected),[]);
  assert.deepEqual(recoverMature7000AdumTail(base,[...tail,tail[0]],expected),[]);
});
