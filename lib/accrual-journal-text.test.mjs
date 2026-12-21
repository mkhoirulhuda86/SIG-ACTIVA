import test from 'node:test';
import assert from 'node:assert/strict';
import { groupedRealisasiRows, realisasiLineText, realisasiPostingDate } from './accrual-journal-text.ts';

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
  assert.equal(rows[1].costCenter, item.costCenter);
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
    ['21600020', '', 300], ['64220009', '2002080000', -100], ['64220010', '2002080001', -200],
  ]);
});
