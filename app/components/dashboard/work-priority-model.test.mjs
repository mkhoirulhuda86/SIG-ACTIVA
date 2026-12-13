import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardPriorities } from './work-priority-model.ts';

test('shows safe actionable destinations before the snapshot, without invented counts', () => {
  assert.deepEqual(dashboardPriorities(null).map(({ href, count }) => [href, count]), [
    ['/monitoring-accrual', null],
    ['/monitoring-prepaid', null],
    ['/laporan-material', null],
  ]);
});

test('distinguishes a real zero pending from a missing module and never totals a partial material ranking', () => {
  const priorities = dashboardPriorities({
    accrual: { total: 0, status: { pending: 0 } },
    prepaid: { total: 8, status: { pending: 0 } },
  });
  assert.deepEqual(priorities.map(({ count }) => count), [null, 0, null]);
});

test('preserves the source pending counts without introducing a business rule', () => {
  const priorities = dashboardPriorities({
    accrual: { total: 12, status: { pending: 4 } },
    prepaid: { total: 8, status: { pending: 2 } },
  });
  assert.deepEqual(priorities.map(({ count }) => count), [4, 2, null]);
});
