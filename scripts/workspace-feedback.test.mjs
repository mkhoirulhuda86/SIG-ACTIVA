import assert from 'node:assert/strict';
import test from 'node:test';
import { initialWorkspaceLoad, nextWorkspaceLoad } from '../lib/ui/workspace-load-state.ts';

test('initial failure is separate from ready/empty and can recover on retry', () => {
  const failed = nextWorkspaceLoad(initialWorkspaceLoad, 'failure');
  assert.deepEqual(failed, { phase: 'failed', hasSnapshot: false });
  const retry = nextWorkspaceLoad(failed, 'start');
  assert.deepEqual(retry, initialWorkspaceLoad);
  assert.deepEqual(nextWorkspaceLoad(retry, 'success'), { phase: 'ready', hasSnapshot: true });
});

test('background failure and retry preserve a prior successful snapshot', () => {
  const ready = nextWorkspaceLoad(initialWorkspaceLoad, 'success');
  const refresh = nextWorkspaceLoad(ready, 'start');
  assert.deepEqual(refresh, { phase: 'pending', hasSnapshot: true });
  const failed = nextWorkspaceLoad(refresh, 'failure');
  assert.deepEqual(failed, { phase: 'failed', hasSnapshot: true });
  assert.deepEqual(nextWorkspaceLoad(failed, 'start'), refresh);
  assert.deepEqual(nextWorkspaceLoad(failed, 'success'), ready);
});
