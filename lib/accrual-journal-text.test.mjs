import test from 'node:test';
import assert from 'node:assert/strict';
import { groupedRealisasiRows, realisasiLineText, realisasiPostingDate, accrualJournalCostCenter, realisasiJournalCostCenter } from './accrual-journal-text.ts';

const item = { id: 1, noPo: '6600000001', deskripsi: 'Penyediaan sistem', kdAkr: '21600020', kdAkunBiaya: '64220009', costCenter: '2002080000' };
const entry = (overrides = {}) => ({ tanggalRealisasi: '2026-11-30T00:00:00.000Z', amount: 100, ...overrides });
test('realisasi uses blk, PO, master description (not transaction keterangan) and posting MMYY, not download date', () => {
  assert.equal(realisasiLineText(item, entry({ keterangan: 'Pembayaran tahap 1' })), 'blk 6600000001 Penyediaan sistem 1126');
  assert.equal(realisasiLineText(item, entry()), 'blk 6600000001 Penyediaan sistem 1126');
  assert.equal(realisasiLineText(item, entry({ tanggalRealisasi: '2027-01-01T00:00:00Z' })), 'blk 6600000001 Penyediaan sistem 0127');
  assert.equal(realisasiPostingDate('2026-12-01T00:00:00Z'), '20261201');
  assert.equal(realisasiLineText({ ...item, deskripsi: '' }, entry({ keterangan: 'Doc: 123456' })), 'blk 6600000001 1126');
});
test('normalizes tabs/newlines and limits SAP SGTXT without dropping PO or MMYY', () => {
  const text = realisasiLineText({ ...item, deskripsi: '  Deskripsi\n panjang\t sekali untuk jurnal realisasi. Lebih panjang lagi  ' }, entry({ keterangan: 'Document reference' }));
  assert.ok(text.length <= 50);
  assert.ok(text.startsWith('blk 6600000001 '));
  assert.ok(text.endsWith(' 1126'));
  assert.doesNotMatch(text, /[\t\n\r]/);
});
test('grouped rows retain original grouping and master descriptions by PO and posting period', () => {
  const inputs = [
    { item, realisasi: entry({ amount: 100, keterangan: 'Tahap 1' }) },
    { item, realisasi: entry({ amount: 200, tanggalRealisasi: '2026-11-29', keterangan: 'Tahap 1' }) },
    { item, realisasi: entry({ amount: 300, tanggalRealisasi: '2026-12-01', keterangan: 'Tahap 1' }) },
    { item, realisasi: entry({ amount: 400, keterangan: 'Tahap 2' }) },
    { item: { ...item, id: 2, noPo: '6600000002' }, realisasi: entry({ amount: 500, keterangan: 'Tahap 1' }) },
  ];
  const rows = groupedRealisasiRows(inputs);
  assert.equal(rows.length, 8);
  assert.equal(rows[0].postingDate, '20261130');
  assert.equal(rows[0].amount, 300);
  assert.equal(rows[1].amount, -300);
  assert.equal(rows[1].costCenter, '');
  assert.equal(rows[0].costCenter, '');
  assert.equal(rows[2].lineText, 'blk 6600000001 Penyediaan sistem 1226');
  assert.equal(rows[4].lineText, 'blk 6600000001 Penyediaan sistem 1126');
  assert.equal(rows[4].amount, 400); // Do not merge rows merely because SGTXT is identical.
  assert.equal(rows[5].amount, -400);
  assert.equal(rows[6].lineText, 'blk 6600000002 Penyediaan sistem 1126');
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 0);
  assert.equal(rows.filter(row => row.account === item.kdAkunBiaya).reduce((sum, row) => sum + row.amount, 0), -1500);
});
test('original subdivision preserves rounded cost-account total and balances each group', () => {
  const rows = groupedRealisasiRows([
    { item, realisasi: entry({ amount: 10.4, keterangan: 'A' }) },
    { item, realisasi: entry({ amount: 10.4, keterangan: 'B' }) },
  ]);
  assert.equal(rows.filter(row => row.amount < 0).reduce((sum, row) => sum - row.amount, 0), 21);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].amount + rows[1].amount, 0);
  assert.equal(rows[2].amount + rows[3].amount, 0);
  assert.equal(rows[0].lineText, rows[2].lineText);
});
test('multiple GL and CC lines keep mapping and balanced accrual', () => {
  const rows = groupedRealisasiRows([
    { item, realisasi: entry({ amount: 100 }) },
    { item, realisasi: entry({ amount: 200, kdAkunBiaya: '64220010', costCenter: '2002080001' }) },
  ]);
  assert.deepEqual(rows.map(row => [row.account, row.costCenter, row.amount]), [
    ['21600020', '', 300], ['64220009', '', -100], ['64220010', '2002080001', -200],
  ]);
});

test('HANDAK mapping is isolated to company 7000, PO HANDAK, accrual 21600024', async () => {
  const { isHandak, isHandakGL, HANDAK_GL_ACCOUNTS } = await import('./accrual-journal-text.ts');
  const handak = { ...item, companyCode:'7000', noPo:' HANDAK ', kdAkr:'21600024' };
  assert.equal(isHandak(handak), true);
  assert.equal(isHandak({ ...handak, companyCode:'2000' }), false);
  assert.equal(isHandak({ ...handak, noPo:'6600033512' }), false);
  assert.equal(isHandak({ ...handak, kdAkr:'21600020' }), false);
  assert.deepEqual(HANDAK_GL_ACCOUNTS.map(gl => gl.code), ['61310003','61310001','61310005']);
  assert.equal(isHandakGL('-'), false);
});
test('HANDAK realisasi groups different SAP document notes/dates within one posting month, balances one contra with three GLs', () => {
  const handak = { ...item, companyCode:'7000', noPo:'HANDAK', kdAkr:'21600024', kdAkunBiaya:'-', costCenter:'7203133901', deskripsi:'Bon Handak Tuban ' };
  const records = [
    entry({ kdAkunBiaya:'61310003', costCenter:'7203133901', amount:100, tanggalRealisasi:'2026-12-01', keterangan:'Doc: A' }),
    entry({ kdAkunBiaya:'61310001', costCenter:'7203133901', amount:200, tanggalRealisasi:'2026-12-10', keterangan:'Doc: B' }),
    entry({ kdAkunBiaya:'61310005', costCenter:'7203133901', amount:300, tanggalRealisasi:'2026-12-14', keterangan:'Doc: C' }),
    entry({ kdAkunBiaya:'61310003', costCenter:'7203133901', amount:400, tanggalRealisasi:'2026-12-15', keterangan:'Doc: D' }),
  ];
  const rows = groupedRealisasiRows(records.map(realisasi=>({ item: handak, realisasi })));
  assert.deepEqual(rows.map(r=>[r.account,r.amount,r.costCenter]), [
    ['21600024',1000,''],['61310003',-500,'7203133901'],['61310001',-200,'7203133901'],['61310005',-300,'7203133901']
  ]);
  assert.ok(rows.every(r=>r.lineText==='blk Bon Handak Tuban 1226' && r.postingDate==='20261215'));
  assert.equal(rows.reduce((s,r)=>s+r.amount,0),0);
  assert.throws(()=>groupedRealisasiRows([{item:handak,realisasi:entry({amount:100})}]),/HANDAK:/);
  const differentMonth = groupedRealisasiRows([...records,entry({kdAkunBiaya:'61310003',amount:100,tanggalRealisasi:'2027-01-01'})].map(realisasi=>({item:handak,realisasi})));
  assert.equal(differentMonth.filter(r=>r.account==='21600024').length,2);
});
test('HANDAK accrual groups matching GL/CC and rejects unmapped or mismatched totals', async () => {
  const { handakAccrualDetails, handakDetailError } = await import('./accrual-journal-text.ts');
  const handak = { companyCode:'7000',noPo:'HANDAK',kdAkr:'21600024',costCenter:'7203133901' };
  const details = [
    {kdAkunBiaya:'61310003',amount:100.4},
    {kdAkunBiaya:'61310003',amount:100.4},
    {kdAkunBiaya:'61310001',amount:200.5},
    {kdAkunBiaya:'61310005',amount:300.5},
    {kdAkunBiaya:'-',amount:0},
  ];
  const expected = details.reduce((s,r)=>s+r.amount,0);
  const rows = handakAccrualDetails(handak,details,expected);
  assert.deepEqual(rows.map(r=>[r.kdAkunBiaya,r.amount]),[['61310003',201],['61310001',201],['61310005',301]]);
  const contra = -rows.reduce((s,r)=>s+r.amount,0);
  assert.equal(contra + rows.reduce((s,r)=>s+r.amount,0),0);
  assert.throws(()=>handakAccrualDetails(handak,[{amount:100}],100),/HANDAK:/);
  assert.throws(()=>handakAccrualDetails(handak,details,expected+10),/total rincian/);
  assert.deepEqual(handakAccrualDetails(handak,[],0),[]);
  assert.equal(handakDetailError({...handak,noPo:'OTHER'},[{amount:10}],100),null);
});

test('only HANDAK realisasi omits synthetic PO, retains master description and posting period', () => {
  const handak = {...item,companyCode:'7000',noPo:' HANDAK ',kdAkr:'21600024',deskripsi:'  Bon Handak Tuban  '};
  const realisasi = entry({tanggalRealisasi:'2026-12-31', keterangan:'HANDAK duplicate note'});
  assert.equal(realisasiLineText(handak,realisasi),'blk Bon Handak Tuban 1226');
  assert.equal(realisasiLineText(handak,{...realisasi,tanggalRealisasi:'2027-01-01'}),'blk Bon Handak Tuban 0127');
  assert.equal(realisasiLineText({...handak,noPo:'6600033512'},realisasi),'blk 6600033512 Bon Handak Tuban 1226');
  assert.equal(realisasiLineText({...handak,companyCode:'2000'},realisasi),'blk HANDAK Bon Handak Tuban 1226');
  assert.equal(realisasiLineText({...handak,kdAkr:'21600020'},realisasi),'blk HANDAK Bon Handak Tuban 1226');
  const long = realisasiLineText({...handak,deskripsi:'Long description of HANDAK with more than fifty characters for the SAP line text'},realisasi);
  assert.ok(long.startsWith('blk Long description') && long.endsWith(' 1226') && long.length<=50);
});

test('accrual takes Activa period detail before Activa master; realisasi only uses SAP source', () => {
  const master = {costCenter:'2003000100'};
  assert.equal(accrualJournalCostCenter(master), '2003000100');
  assert.equal(accrualJournalCostCenter(master, {costCenter:'2003000200'}), '2003000200');
  assert.equal(accrualJournalCostCenter(master, {costCenter:'  '}), '2003000100');
  assert.equal(accrualJournalCostCenter({costCenter:null}), '');
  assert.equal(realisasiJournalCostCenter({costCenter:'0001234567'}), '0001234567');
  for (const value of [undefined, null, '', '  ']) assert.equal(realisasiJournalCostCenter({costCenter:value}), '');
});
test('realisasi with different SAP cost centers and empty source never inherits master', () => {
  const master = {...item, costCenter:'2003000100'};
  const rows = groupedRealisasiRows([
    {item:master,realisasi:entry({amount:100,costCenter:'2003000200'})},
    {item:master,realisasi:entry({amount:50,costCenter:'2003000300'})},
    {item:master,realisasi:entry({amount:25,costCenter:null})},
  ]);
  assert.deepEqual(rows.map(row=>[row.account,row.costCenter,row.amount]),[
    ['21600020','',175],['64220009','2003000200',-100],['64220009','2003000300',-50],['64220009','',-25]
  ]);
});
