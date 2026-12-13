'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Page<T> = { rows: T[]; next?: string | null };
type Failure = 'session' | 'forbidden' | 'read';
type State<T> = {
  path: string | null;
  phase: 'idle' | 'pending' | 'ready' | 'failed';
  data: Page<T> | null;
  failure: Failure | null;
};

function initial<T>(path: string | null): State<T> {
  return { path, phase: path ? 'pending' : 'idle', data: null, failure: null };
}

/** GET-only: retain a snapshot only while rereading exactly the same scope. */
export function useManagementRead<T>(path: string | null) {
  const [state, setState] = useState<State<T>>(() => initial(path));
  const active = useRef<AbortController | null>(null);
  // Adjust state before React commits a different selection. Returning to the
  // same tab after leaving it must not briefly present the old result as live.
  if (state.path !== path) setState(initial<T>(path));
  const read = useCallback(async () => {
    active.current?.abort();
    if (!path) return;
    const controller = new AbortController();
    active.current = controller;

    function fail(failure: Failure) {
      if (controller.signal.aborted) return;
      setState(previous => ({
        path,
        phase: 'failed',
        failure,
        data: failure === 'read' && previous.path === path ? previous.data : null,
      }));
    }

    try {
      const response = await fetch(path, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) {
        fail(response.status === 401 ? 'session' : response.status === 403 ? 'forbidden' : 'read');
        return;
      }
      const data = await response.json() as Page<T> | null;
      if (!data || !Array.isArray(data.rows) || (data.next != null && typeof data.next !== 'string')) {
        fail('read');
        return;
      }
      if (!controller.signal.aborted) setState({ path, phase: 'ready', data, failure: null });
    } catch {
      fail('read');
    }
  }, [path]);

  const reload = useCallback(() => {
    setState(previous => ({ ...initial<T>(path), data: previous.path === path ? previous.data : null }));
    return read();
  }, [path, read]);

  useEffect(() => {
    const scheduled = setTimeout(() => void read(), 0);
    return () => { clearTimeout(scheduled); active.current?.abort(); };
  }, [read]);

  return { ...(state.path === path ? state : initial<T>(path)), reload };
}
