import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { readFinal7000CoalReferences, readFinal7000DerivativeAllocations, readFinal7000PasarReversals } from './company-7000-final-references';

test('read only matching local H/I references by label, even when rows move',()=>{
  const sheet=XLSX.utils.aoa_to_sheet([[],['Batu bara',100],[],['Batu bara Inbound',50]]);
  sheet.B2.f="('Batu bara'!$H$14+'Batu bara'!$H$22)/1000";
  sheet.B4.f="('Batu bara'!I22+'Batu bara'!I14)/1000";
  assert.deepEqual(readFinal7000CoalReferences(sheet),[14,22]);
  sheet.B4.f="('[other.xlsx]Batu bara'!I22+'Batu bara'!I14)/1000";
  assert.throws(()=>readFinal7000CoalReferences(sheet),/tidak menunjuk/);
  sheet.B4.f="('Batu bara'!I22+'Batu bara'!I13)/1000";
  assert.throws(()=>readFinal7000CoalReferences(sheet),/tidak menunjuk/);
});

test('value-only legacy sheet does not fabricate references',()=>{
  const sheet=XLSX.utils.aoa_to_sheet([['Batu bara',100],['Batu bara Inbound',50]]);
  assert.equal(readFinal7000CoalReferences(sheet),null);
});

test('recognizes paired same-GL reclassification only against the matching negative source',()=>{
 const ws=XLSX.utils.aoa_to_sheet([[],[],[],[null,'60000001']]);
 ws.O4={t:'n',v:-125};
 ws.F4={t:'n',v:0,f:'+O4+R4+125'};
 ws.D4={t:'n',v:375,f:'+K4+L4-M4-Q4-R4-125'};
 assert.deepEqual([...readFinal7000PasarReversals(ws)],[[4,{gl:'60000001',pasarIncrease:'125.00'}]]);
 ws.D4.f='+K4+L4-M4-Q4-R4-140';
 assert.throws(()=>readFinal7000PasarReversals(ws),/tidak seimbang/);
 ws.D4.f='+K4+L4-M4-Q4-R4-125';
 ws.O4.v=-100;
 assert.throws(()=>readFinal7000PasarReversals(ws),/tidak seimbang/);
});

test('accepts the complete matched derivative leg, rejects a broken GL balance',()=>{
 const ws=XLSX.utils.aoa_to_sheet([[],[],[],[null,'68140006',null,55,0,30,15,100,100]]);
 assert.deepEqual([...readFinal7000DerivativeAllocations(ws)],[[4,{gl:'68140006',amount:'15.00',tb:'100.00'}]]);
 ws.G4.v=10;
 assert.throws(()=>readFinal7000DerivativeAllocations(ws),/tidak seimbang/);
});
