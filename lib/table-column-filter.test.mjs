import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesColumnFilters, logicalHeaderGrid } from './table-column-filter.ts';

test('case, whitespace, multiple columns, amount aliases, zero results',()=>{
 const rows=[{vendor:'Packer Gresik',order:'33174214',amount:['Rp\u00a0362.063.763.541','362063763541']},{vendor:'Packer Tuban',order:'33174215',amount:['Rp 0','0']}];
 const search=filters=>rows.filter(r=>matchesColumnFilters(filters,c=>r[c]));
 assert.equal(search({}).length,2);
 assert.equal(search({vendor:'gReSiK'}).length,1);
 assert.equal(search({vendor:'packer',order:'33174214'}).length,1);
 assert.equal(search({vendor:'gresik',order:'33174215'}).length,0);
 assert.equal(search({amount:'Rp 362.063'}).length,1);
 assert.equal(search({amount:'362063763541'}).length,1);
 assert.equal(search({vendor:'   '}).length,2);
});
test('inactive filters do not call expensive formatters',()=>{
 let calls=0;
 assert.equal(matchesColumnFilters({empty:' '},()=>{calls++;return ''}),true);
 assert.equal(calls,0);
});
test('logical positions for rowspan and colspan headers',()=>{
 const cell=(name,colSpan=1,rowSpan=1)=>({name,colSpan,rowSpan});
 const material=cell('Material',1,2),stock=cell('Stok Awal',3),op=cell('OPR'),sap=cell('SAP'),diff=cell('Selisih');
 const grid=logicalHeaderGrid([[material,stock],[op,sap,diff]]);
 assert.deepEqual(grid.map(row=>row.map(c=>c.name)),[['Material','Stok Awal','Stok Awal','Stok Awal'],['Material','OPR','SAP','Selisih']]);
});
test('filter before pagination retains original row identity',()=>{
 const rows=Array.from({length:110},(_,index)=>({index,account:index===99?'21600001':'21600002'}));
 const result=rows.filter(r=>matchesColumnFilters({account:'21600001'},c=>r[c])).slice(0,15);
 assert.deepEqual(result.map(r=>r.index),[99]);
});
