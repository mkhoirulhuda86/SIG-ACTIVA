export type AdminReadError = 'access' | 'read';

export type AdminListingState<T> = {
  requestId: number;
  data: T | null;
  pending: boolean;
  error: AdminReadError | null;
};

type AdminListingEvent<T> =
  | { type: 'start'; requestId: number }
  | { type: 'success'; requestId: number; data: T }
  | { type: 'failure'; requestId: number; error: AdminReadError }
  | { type: 'update'; apply: (previous: T) => T };

export function reduceAdminListing<T>(state: AdminListingState<T>, event: AdminListingEvent<T>): AdminListingState<T> {
  if (event.type === 'update') {
    return state.data === null ? state : { ...state, data: event.apply(state.data) };
  }
  if (event.type === 'start') {
    return event.requestId > state.requestId ? { ...state, requestId: event.requestId, pending: true } : state;
  }
  if (event.requestId !== state.requestId) return state;
  if (event.type === 'success') return { ...state, pending: false, data: event.data, error: null };
  // An explicit denial is not a stale read: remove the privileged snapshot.
  return { ...state, pending: false, data: event.error === 'access' ? null : state.data, error: event.error };
}
