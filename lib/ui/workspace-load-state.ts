export type WorkspaceLoadState = {
  phase: 'pending' | 'ready' | 'failed';
  hasSnapshot: boolean;
};

export const initialWorkspaceLoad: WorkspaceLoadState = {
  phase: 'pending',
  hasSnapshot: false,
};

export function nextWorkspaceLoad(
  previous: WorkspaceLoadState,
  event: 'start' | 'success' | 'failure',
): WorkspaceLoadState {
  return event === 'success'
    ? { phase: 'ready', hasSnapshot: true }
    : { phase: event === 'start' ? 'pending' : 'failed', hasSnapshot: previous.hasSnapshot };
}
