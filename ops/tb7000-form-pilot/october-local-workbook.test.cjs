const test=require('node:test');
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {buildTb7000ResumeSnapshot:buildSnapshot}=require('../../lib/cost-structure/agent/tb7000-form-resume.ts');
const buildTb7000ResumeSnapshot=(capture,master,form,baseline)=>buildSnapshot(capture,master,form,baseline,['112-100-0009','112-100-0010']);
const {calculateDmoDraft}=require('../../lib/cost-structure/dmo/draft.ts');
const {buildRevisedWorkbook,REVISION_SHEET}=require('../../lib/cost-structure/agent/revised-workbook.ts');

test('Oktober 7000 synthetic: one form reprices coal and adds Rp1m to HPP with living Excel formulas',()=>{
 const scope={companyCode:'7000',fiscalYear:2026,fiscalPeriod:10};
 const jobId='aaabbbbb-1234-1234-1234-123456789abc', sourceSha256='b'.repeat(64);
 const captures=[
  {material:'112-100-0009',quantityTon:'100.000000',sapAmount:'80000000.00',reportReference:'KOB1 simulasi 7000 10/2026',sourceRow:2},
  {material:'112-100-0010',quantityTon:'40.000000',sapAmount:'28000000.00',reportReference:'KOB1 simulasi 7000 10/2026',sourceRow:3},
 ];
 const master={scope,revision:1,mappings:[],natures:[],coaDirectory:[],adjustments:[
  {adjustmentId:1,impactKind:'HPP_BASIS_AND_NATURE',costGroupId:1,groupCode:'HPP',natureId:1,natureCode:'H01',
   coaId:null,amount:'1000000.00',reason:'SIMULASI: tambahan bahan baku Rp1 juta',reference:'UJI-OKT-2026',targetActive:true,natureCalculationType:'MAPPED'},
 ]};
 const dmo=captures.map(c=>({material:c.material,priceIdrPerTon:'500000.0000',reference:'Harga simulasi, bukan harga resmi',sourceJobId:jobId,sourceSha256}));
 const form=buildTb7000ResumeSnapshot({jobId,scope,sourceSha256,capturedAt:1},master,{
  dmo,giRule:'NO_GI_CORRECTION',giReference:'SIMULASI: tanpa koreksi GI',submittedAt:2,
 });
 assert.deepEqual(form.prices.map(p=>p.price),['500000.0000','500000.0000']);
 const parts=captures.map((c,i)=>calculateDmoDraft(scope,c,{...dmo[i],priceIdrPerTon:form.prices[i].price}));
 assert.deepEqual(parts.map(p=>p.dmoAmount),['50000000.00','20000000.00']);
 assert.deepEqual(parts.map(p=>p.landedAmount),['30000000.00','8000000.00']);
 const n=(v,f)=>({t:'n',v,...(f?{f}:{})});
 const label=v=>({t:'s',v});
 const gh={'!ref':'A1:I44',A1:label('SIMULASI — BUKAN TB RESMI'),A3:label('Bahan Baku'),A6:label('Batu bara'),
  A7:label('Batu bara Inbound'),A19:label('Total HPP'),A32:label('Total ADUM'),A44:label('Total Perniagaan'),
  B3:n(2000,"'Data Uji'!B2/1000"),B6:n(70000,"SUM('Data Uji'!D3:D4)/1000"),
  B7:n(38000,"SUM('Data Uji'!E3:E4)/1000"),B19:n(110000,'SUM(B3:B18)'),
  B32:n(0,'SUM(B23:B31)'),B44:n(0,'SUM(B35:B43)'),D19:n(0,'SUM(J1:J2)'),D21:n(110000,'SUM(B3:B16)'),I19:n(110000,'B19')};
 const data=XLSX.utils.aoa_to_sheet([
  ['Data seluruhnya simulasi', 'Basis IDR','Harga IDR per ton','Biaya DMO','Biaya inbound','Tonase'],
  ['Bahan Baku',2000000],
  ...parts.map((p,i)=>[p.material,Number(p.sapAmount),Number(form.prices[i].price),Number(p.dmoAmount),Number(p.landedAmount),Number(p.quantityTon)]),
 ]);
 for(const r of [3,4]){
  data['D'+r].f='ROUND(C'+r+'*F'+r+',2)';
  data['E'+r].f='B'+r+'-D'+r;
 }
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,gh,'GHoPO');XLSX.utils.book_append_sheet(book,data,'Data Uji');
 const item=(natureId,natureCode,amount)=>({costGroupId:1,natureId,groupCode:'HPP',natureCode,amount});
 const base={scope,sourceSha256,mappingSha256:'a'.repeat(64),adjustmentSha256:'c'.repeat(64),engine:'SIMULASI',
  natureTotals:[item(1,'H01','2000000.00'),item(4,'H04','70000000.00'),item(5,'H05','38000000.00')],
  groupTotals:[{group:'HPP',amount:'110000000.00'}],companyTotal:'110000000.00'};
 const updated={...base,adjustmentSha256:form.inputsSha256,natureTotals:[item(1,'H01','3000000.00'),...base.natureTotals.slice(1)],
  groupTotals:[{group:'HPP',amount:'111000000.00'}],companyTotal:'111000000.00'};
 const revised=buildRevisedWorkbook(XLSX.write(book,{type:'buffer',bookType:'xlsx'}),master,base,updated);
 const output=XLSX.read(revised,{type:'buffer',cellFormula:true});
 assert.equal(output.Sheets.GHoPO.B3.v*1000,3000000);
 assert.match(output.Sheets.GHoPO.B3.f,/TB Revisi SIG Activa/);
 assert.equal(output.Sheets.GHoPO.B19.v*1000,111000000);
 assert.equal(output.Sheets.GHoPO.B6.v*1000,70000000);
 assert.equal(output.Sheets.GHoPO.B7.v*1000,38000000);
 assert.equal(output.Sheets['Data Uji'].C3.v,500000);
 assert.equal(output.Sheets['Data Uji'].D3.f,'ROUND(C3*F3,2)');
 assert.equal(output.Sheets[REVISION_SHEET].D2.v,'2026-10');
 assert.equal(output.Sheets[REVISION_SHEET].D6.v,1000000);
});
