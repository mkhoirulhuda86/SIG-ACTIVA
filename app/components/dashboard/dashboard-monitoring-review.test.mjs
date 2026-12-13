import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accrualNeedsReview, classifyAccrualMovement, accrualReviewKey, jakartaPeriod, parseReviewScope,
  prepaidScheduledThrough, reviewQuery,
} from '../../../lib/ui/dashboard-monitoring-review.ts';

const januaryJakarta = new Date('2026-12-31T17:01:00Z');
const current = jakartaPeriod(januaryJakarta);
const month = { bulan: 'Jan 2027', tahun: 2027 };
const asOf = new Date('2027-01-08T04:00:00Z');

test('uses Jakarta month boundaries and round-trips a company and period', () => {
  assert.equal(current.value, '2027-01');
  assert.equal(jakartaPeriod(new Date('2026-12-31T16:59:00Z')).value, '2026-12');
  const query = new URLSearchParams(reviewQuery(accrualReviewKey, { ...current, company: '7000' }));
  assert.deepEqual(parseReviewScope(query, accrualReviewKey, januaryJakarta), { ...current, company: '7000' });
  assert.equal(parseReviewScope(query, 'unverified-prepaid-posting', januaryJakarta), null);
  query.set('period', '2027-02');
  assert.equal(parseReviewScope(query, accrualReviewKey, januaryJakarta), null);
});

test('accrual review is a nonzero exact-period schedule with no nonzero entered realization', () => {
  const due = { ...month, amountAccrual: -40, realisasis: [] };
  const rows = (item) => ({ companyCode: '7000', periodes: [item] });
  assert(accrualNeedsReview(rows(due), current, asOf));
  assert(!accrualNeedsReview(rows({ ...due, bulan: 'Feb 2027' }), current, asOf));
  assert(!accrualNeedsReview(rows({ ...due, amountAccrual: 0 }), current, asOf));
  assert(!accrualNeedsReview(rows({ ...due, realisasis: [{ amount: -1, tanggalRealisasi: new Date("2027-01-02T00:00:00Z") }] }), current, asOf));
  assert(!accrualNeedsReview(rows({ ...due, realisasis: undefined }), current, asOf));
  assert(!accrualNeedsReview(rows(due), { ...current, company: '2000' }, asOf));
});

test('same-month movement on any sibling and earlier movement linked to the due row prevent alerts', () => {
  const due = { ...month, amountAccrual: 40, realisasis: [] };
  const prior = { bulan: 'Des 2026', tahun: 2026, amountAccrual: 120,
    realisasis: [{ amount: 1, tanggalRealisasi: '2027-01-03T00:00:00Z' }] };
  assert.equal(classifyAccrualMovement({ periodes: [due, prior] }, current, asOf), 'has-movement');
  assert.equal(classifyAccrualMovement({ periodes: [
    { ...due, realisasis: [{ amount: 1, tanggalRealisasi: '2026-12-28' }] },
  ] }, current, asOf), 'has-movement');
  assert.equal(classifyAccrualMovement({ periodes: [
    { ...due, realisasis: [{ amount: 1, tanggalRealisasi: '2027-01-09' }] },
  ] }, current, asOf), 'no-movement');
  assert.equal(classifyAccrualMovement({ periodes: [due, { ...prior,
    realisasis: [{ amount: 1, tanggalRealisasi: '2026-12-28' }],
  }] }, current, asOf), 'no-movement');
});

test('missing or malformed movement evidence is unknown, never no-movement', () => {
  const due = { ...month, amountAccrual: 40, realisasis: [] };
  for (const realisasis of [undefined, [{ amount: 1 }], [{ amount: 1, tanggalRealisasi: '2027-02-31' }], [{ amount: NaN }]]) {
    const row = { periodes: [{ ...due, realisasis }] };
    assert.equal(classifyAccrualMovement(row, current, asOf), 'unknown');
    assert(!accrualNeedsReview(row, current, asOf));
  }
});

test('prepaid recognizes schedule and entered amount without interpreting an app flag as a posting', () => {
  const row = { pembagianType: 'manual', periodes: [{ ...month, amountPrepaid: 5, isAmortized: false }, { bulan: 'Feb 2027', tahun: 2027, amountPrepaid: 8, isAmortized: false }] };
  const auto = { ...row, pembagianType: 'otomatis' };
  assert.equal(prepaidScheduledThrough(row, current), 13);
  assert.equal(prepaidScheduledThrough(auto, current), 5);
});
