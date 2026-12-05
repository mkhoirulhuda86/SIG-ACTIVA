import test from 'node:test';import assert from 'node:assert/strict';import {compareAccountGroups,compareCategories,compareBalanceParts,compareReportRows} from '../lib/balance-monitoring/balance-order.mjs';
test('dashboard groups, unknown categories, raw source partition order and numeric GL order',()=>{
 assert.deepEqual(['Accrual','GRIR','Account Payable','Advance','Account Receivable','Other Receivable','Unmapped','New group'].sort(compareAccountGroups),['Account Receivable','Other Receivable','Advance','Account Payable','GRIR','Accrual','New group','Unmapped']);
 assert.deepEqual(['Trade AR - Related Party','Trade AR - Third Party','Trade AR - Unmapped','TOTAL'].sort(compareCategories),['Trade AR - Third Party','Trade AR - Related Party','Trade AR - Unmapped','TOTAL']);
 assert.deepEqual([{sheet:'AP',partNo:2},{sheet:'Advance',partNo:3},{sheet:'AR',partNo:1},{sheet:'GRIR',partNo:8},{sheet:'OP ThirdPar',partNo:4}].sort(compareBalanceParts).map(p=>p.partNo),[1,3,2,8,4]);
 assert.deepEqual([{category:'Advances',glAccount:'12'},{category:'Advances',glAccount:'2'}].sort(compareReportRows).map(r=>r.glAccount),['2','12']);
});
