'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { Locale } from '@/lib/i18n';

const STORAGE_KEY = 'wtc.admin.policyUiLocale';

let memoryLocale: Locale | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readPolicyAdminUiLocale(fallback: Locale = 'vi'): Locale {
  if (memoryLocale !== null) return memoryLocale;
  if (typeof window !== 'undefined') {
    try {
      const stored = window.sessionStorage.getItem(STORAGE_KEY);
      if (stored === 'vi' || stored === 'en') {
        memoryLocale = stored;
        return stored;
      }
    } catch {
      // ignore storage restrictions
    }
  }
  return fallback;
}

export function setPolicyAdminUiLocale(next: Locale): void {
  memoryLocale = next;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, next);
    } catch {
      // keep memoryLocale when sessionStorage throws
    }
  }
  notify();
}

export function resetPolicyAdminUiLocaleForTests(): void {
  memoryLocale = null;
  listeners.clear();
}

export function usePolicyAdminUiLocale(defaultLocale: Locale = 'vi'): {
  uiLocale: Locale;
  toggleUiLocale: () => void;
} {
  const uiLocale = useSyncExternalStore(
    subscribe,
    () => (memoryLocale !== null ? readPolicyAdminUiLocale() : readPolicyAdminUiLocale(defaultLocale)),
    () => defaultLocale,
  );

  const toggleUiLocale = useCallback(() => {
    setPolicyAdminUiLocale(uiLocale === 'vi' ? 'en' : 'vi');
  }, [uiLocale]);

  return { uiLocale, toggleUiLocale };
}
