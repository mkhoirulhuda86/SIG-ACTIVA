'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Result<T> = { phase: 'loading' | 'error' } | { phase: 'ready'; data: T };

export async function readCycleJson<T>(response: Response, isExpected: (value: unknown) => value is T): Promise<T> {
  if (!response.ok) throw new Error('Cycle request failed');
  const value: unknown = await response.json();
  if (!isExpected(value)) throw new Error('Unexpected Cycle response');
  return value;
}

export function hasCycleArrays<T>(value: unknown, ...keys: string[]): value is T {
  if (!value || typeof value !== 'object') return false;
  return keys.every(key => Array.isArray((value as Record<string, unknown>)[key]));
}

export function useCycleRead<T>(endpoint: string, isExpected: (value: unknown) => value is T) {
  const [result, setResult] = useState<Result<T>>({ phase: 'loading' });
  const request = useRef<AbortController | null>(null);
  const startRead = useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    void fetch(endpoint, { signal: controller.signal })
      .then(response => readCycleJson(response, isExpected))
      .then(data => {
        if (!controller.signal.aborted) setResult({ phase: 'ready', data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ phase: 'error' });
      });
  }, [endpoint, isExpected]);
  useEffect(() => {
    void startRead();
    return () => request.current?.abort();
  }, [startRead]);
  return { result, retry: () => { setResult({ phase: 'loading' }); void startRead(); } };
}
