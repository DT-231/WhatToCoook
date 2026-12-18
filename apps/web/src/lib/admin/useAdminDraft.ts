'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  clearAdminDraft,
  readRawAdminDraft,
  subscribeAdminDrafts,
  writeAdminDraft,
} from './draftStore';

/** Hook lưu tạm dữ liệu form quản trị vào sessionStorage để giữ nguyên khi hết phiên (T13). */
export function useAdminDraft<T>(key: string, initialValue: T) {
  const raw = useSyncExternalStore(
    subscribeAdminDrafts,
    () => readRawAdminDraft(key),
    () => null,
  );

  const value = useMemo<T>(() => {
    if (raw === null) return initialValue;
    try {
      const parsed = JSON.parse(raw) as T;
      return parsed ?? initialValue;
    } catch {
      return initialValue;
    }
  }, [initialValue, raw]);

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(value) : next;
      writeAdminDraft(key, resolved);
    },
    [key, value],
  );

  const clear = useCallback(() => {
    clearAdminDraft(key);
  }, [key]);

  return { value, setValue, clear };
}
