import { strict as assert } from 'node:assert';
import test from 'node:test';
import { reduceAdminListing as step } from './admin-listing-state.ts';

const initial = { requestId: 0, data: null, pending: true, error: null };
const start = (state, requestId) => step(state, { type: 'start', requestId });
const fail = (state, requestId, error = 'read') => step(state, { type: 'failure', requestId, error });
const succeed = (state, requestId, data) => step(state, { type: 'success', requestId, data });

test('a failed initial read has no successful empty snapshot', () => {
  const error = fail(start(initial, 1), 1);
  assert.deepEqual(error, { requestId: 1, data: null, pending: false, error: 'read' });
  assert.deepEqual(succeed(start(error, 2), 2, []), { requestId: 2, data: [], pending: false, error: null });
});

test('ordinary refresh errors preserve snapshot and a retry clears the warning', () => {
  const loaded = succeed(start(initial, 1), 1, ['old']);
  const loading = start(loaded, 2);
  assert.deepEqual(loading.data, ['old']);
  assert.equal(loading.pending, true);
  const stale = fail(loading, 2);
  assert.deepEqual(stale.data, ['old']);
  assert.equal(stale.error, 'read');
  assert.deepEqual(succeed(start(stale, 3), 3, ['new']), { requestId: 3, data: ['new'], pending: false, error: null });
});

test('older device-filter results cannot override a newer selection', () => {
  const current = succeed(start(start(initial, 2), 3), 3, ['new filter']);
  assert.equal(succeed(current, 2, ['old filter']), current);
  assert.equal(fail(current, 2, 'access'), current);
});

test('authorization denial clears records and partial SSE never fabricates a full list', () => {
  const add = { type: 'update', apply: previous => ['event', ...previous] };
  assert.equal(step(initial, add), initial);
  const loaded = succeed(start(initial, 1), 1, ['list']);
  assert.deepEqual(step(loaded, add).data, ['event', 'list']);
  const denied = fail(start(loaded, 2), 2, 'access');
  assert.equal(denied.data, null);
  assert.equal(denied.error, 'access');
  assert.equal(step(denied, add), denied);
});
