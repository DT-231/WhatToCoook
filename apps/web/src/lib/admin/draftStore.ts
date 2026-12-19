export const ADMIN_DRAFT_STORAGE_PREFIX = 'wtc.admin.draft.v1:';

const memoryFallback = new Map<string, string>();
// Khi sessionStorage.setItem/removeItem lỗi, key này ưu tiên memoryFallback thay vì dữ liệu cũ còn kẹt trong storage.
const memoryOverrideKeys = new Set<string>();
const draftListeners = new Set<() => void>();

function notifyDraftListeners(): void {
  for (const listener of draftListeners) {
    listener();
  }
}

export function subscribeAdminDrafts(listener: () => void): () => void {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

export function resetAdminDraftStoreForTests(): void {
  memoryFallback.clear();
  memoryOverrideKeys.clear();
  draftListeners.clear();
}

function fullKey(key: string): string {
  return `${ADMIN_DRAFT_STORAGE_PREFIX}${key}`;
}

export function readRawAdminDraft(key: string): string | null {
  const storageKey = fullKey(key);
  if (memoryOverrideKeys.has(storageKey)) {
    return memoryFallback.get(storageKey) ?? null;
  }
  let raw: string | null = null;
  if (typeof window !== 'undefined') {
    try {
      raw = window.sessionStorage.getItem(storageKey);
    } catch {
      raw = null;
    }
  }
  if (raw === null) {
    raw = memoryFallback.get(storageKey) ?? null;
  }
  return raw;
}

export function readAdminDraft<T>(key: string, fallback: T): T {
  const raw = readRawAdminDraft(key);
  if (raw === null) {
    return fallback;
  }
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeAdminDraft<T>(key: string, value: T): void {
  const storageKey = fullKey(key);
  const serialized = JSON.stringify(value);
  memoryFallback.set(storageKey, serialized);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(storageKey, serialized);
      memoryOverrideKeys.delete(storageKey);
    } catch {
      memoryOverrideKeys.add(storageKey);
    }
  } else {
    memoryOverrideKeys.delete(storageKey);
  }
  notifyDraftListeners();
}

export function clearAdminDraft(key: string): void {
  const storageKey = fullKey(key);
  memoryFallback.delete(storageKey);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(storageKey);
      memoryOverrideKeys.delete(storageKey);
    } catch {
      memoryOverrideKeys.add(storageKey);
    }
  } else {
    memoryOverrideKeys.delete(storageKey);
  }
  notifyDraftListeners();
}

export function hasAnyAdminDraft(): boolean {
  for (const [k, raw] of memoryFallback.entries()) {
    if (k.startsWith(ADMIN_DRAFT_STORAGE_PREFIX) && hasNonEmptyDraftContent(raw)) {
      return true;
    }
  }
  if (typeof window !== 'undefined') {
    try {
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(ADMIN_DRAFT_STORAGE_PREFIX)) {
          if (memoryOverrideKeys.has(k)) {
            continue;
          }
          const raw = window.sessionStorage.getItem(k);
          if (raw && hasNonEmptyDraftContent(raw)) {
            return true;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return false;
}

function hasNonEmptyDirectFields(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some(
    (v) => (typeof v === 'string' && v.trim().length > 0) || (Array.isArray(v) && v.length > 0),
  );
}

function isRecipeDraftEnvelope(
  record: Record<string, unknown>,
): record is { form: Record<string, unknown> } {
  return (
    'form' in record &&
    Boolean(record.form) &&
    typeof record.form === 'object' &&
    !Array.isArray(record.form) &&
    'baseVersion' in record &&
    'baseUpdatedAt' in record
  );
}

function hasNonEmptyDraftContent(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed.trim().length > 0;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (hasNonEmptyDirectFields(record)) {
        return true;
      }
      if (isRecipeDraftEnvelope(record)) {
        return hasNonEmptyDirectFields(record.form);
      }
      return false;
    }
    return Boolean(parsed);
  } catch {
    return false;
  }
}

export function clearAllAdminDrafts(): void {
  for (const k of Array.from(memoryFallback.keys())) {
    if (k.startsWith(ADMIN_DRAFT_STORAGE_PREFIX)) {
      memoryFallback.delete(k);
    }
  }
  if (typeof window !== 'undefined') {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i++) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(ADMIN_DRAFT_STORAGE_PREFIX)) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        try {
          window.sessionStorage.removeItem(k);
          memoryOverrideKeys.delete(k);
        } catch {
          memoryOverrideKeys.add(k);
        }
      }
    } catch {
      // ignore
    }
  }
  notifyDraftListeners();
}
