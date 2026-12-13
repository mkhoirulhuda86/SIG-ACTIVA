'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { reduceAdminListing, type AdminReadError } from '@/lib/admin-listing-state';

export class AdminListingError extends Error {
  constructor(readonly kind: AdminReadError) { super(kind); }
}

/** Stable snapshot during refresh; obsolete requests cannot replace selected data. */
export function useAdminListing<T>(read: (signal: AbortSignal) => Promise<T>) {
  const [state, dispatch] = useReducer(reduceAdminListing<T>, { requestId: 0, data: null, pending: true, error: null });
  const request = useRef<AbortController | null>(null);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    const requestId = ++sequence.current;
    request.current = controller;
    dispatch({ type: 'start', requestId });
    try {
      const result = await read(controller.signal);
      if (!controller.signal.aborted) dispatch({ type: 'success', requestId, data: result });
    } catch (error) {
      if (!controller.signal.aborted) {
        dispatch({ type: 'failure', requestId, error: error instanceof AdminListingError ? error.kind : 'read' });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [read]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [refresh]);

  const updateSnapshot = useCallback((apply: (previous: T) => T) => {
    dispatch({ type: 'update', apply });
  }, []);

  return { data: state.data, pending: state.pending, error: state.error, refresh, updateSnapshot };
}
