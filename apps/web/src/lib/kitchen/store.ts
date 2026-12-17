import type { Locale } from '@/lib/i18n';
import type { CatalogIngredient } from './catalog';

// OPEN: Q02 — giữ bếp theo phiên (sessionStorage) hay trên thiết bị (localStorage); đổi qua 1 hằng theo CONVENTIONS §4
export const KITCHEN_STORAGE_KEY = 'wtc.kitchen.v1';
export const KITCHEN_STORAGE_KIND: 'sessionStorage' | 'localStorage' = 'sessionStorage';

// OPEN: Q02 — khi chưa chọn thêm nguyên liệu ngoài gia vị mặc định thì vẫn cho bấm Tìm món
export const ALLOW_SEARCH_WITHOUT_CUSTOM_INGREDIENTS = true;

export const MAX_KITCHEN_IDS = 100;
export const MAX_INGREDIENT_ID_LENGTH = 64;

export type KitchenState = {
  readonly selected: readonly string[];
  readonly off: readonly string[];
};

export const EMPTY_KITCHEN_STATE: KitchenState = Object.freeze({
  selected: Object.freeze([] as string[]),
  off: Object.freeze([] as string[]),
});

const DISALLOWED_ID_CHARS = /[\u0000-\u001F\u007F,\uFFFD]/u;

// Chỉ dùng trên trình duyệt khi Web Storage bị chặn đọc hoặc ghi (SecurityError/QuotaExceededError) để không mất bếp trong phiên.
let clientMemoryFallback: KitchenState | null = null;
let memoryFallbackActive = false;
let urlBootstrappedSearch: string | null = null;
let cachedSnapshotKey = '{"selected":[],"off":[]}';
let cachedSnapshot: KitchenState = EMPTY_KITCHEN_STATE;
const listeners = new Set<() => void>();

function cacheSnapshot(state: KitchenState): KitchenState {
  const key = JSON.stringify(state);
  if (key !== cachedSnapshotKey) {
    cachedSnapshotKey = key;
    cachedSnapshot = state;
  }
  return cachedSnapshot;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function resetKitchenStoreForTests(): void {
  clientMemoryFallback = null;
  memoryFallbackActive = false;
  urlBootstrappedSearch = null;
  cachedSnapshotKey = '{"selected":[],"off":[]}';
  cachedSnapshot = EMPTY_KITCHEN_STATE;
  listeners.clear();
}

export function sanitizeIngredientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || DISALLOWED_ID_CHARS.test(trimmed)) return null;
  if ([...trimmed].length > MAX_INGREDIENT_ID_LENGTH) return null;
  return trimmed;
}

export function dedupeIds(values: unknown, max = MAX_KITCHEN_IDS): string[] {
  if (!Array.isArray(values) || max <= 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const id = sanitizeIngredientId(raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

export function normalizeKitchenState(raw: unknown): KitchenState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return EMPTY_KITCHEN_STATE;
  }
  const record = raw as { selected?: unknown; off?: unknown };
  const selected = dedupeIds(record.selected);
  const off = dedupeIds(record.off);
  if (selected.length === 0 && off.length === 0) return EMPTY_KITCHEN_STATE;
  return { selected, off };
}

export function reconcileKitchenWithCatalog(
  state: KitchenState,
  ingredients: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[],
): KitchenState {
  const byId = new Map(ingredients.map((item) => [item.id, item]));
  const selected = dedupeIds(state.selected).filter((id) => byId.get(id)?.defaultAvailable === false);
  const off = dedupeIds(state.off).filter((id) => byId.get(id)?.defaultAvailable === true);
  if (selected.length === 0 && off.length === 0) return EMPTY_KITCHEN_STATE;
  return { selected, off };
}

export function hasKitchenUrlParams(search: string | URLSearchParams): boolean {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  return params.has('i') || params.has('off');
}

export function decodeKitchenSearch(search: string | URLSearchParams): KitchenState {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const rawSelected = params.getAll('i').flatMap((entry) => entry.split(','));
  const rawOff = params.getAll('off').flatMap((entry) => entry.split(','));
  return normalizeKitchenState({ selected: rawSelected, off: rawOff });
}

export function encodeKitchenSearch(state: KitchenState): string {
  const clean = normalizeKitchenState(state);
  const parts: string[] = [];
  if (clean.selected.length > 0) {
    parts.push(`i=${clean.selected.map(encodeURIComponent).join(',')}`);
  }
  if (clean.off.length > 0) {
    parts.push(`off=${clean.off.map(encodeURIComponent).join(',')}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export function buildResultsHref(locale: Locale, state: KitchenState): string {
  return `/${locale}/results${encodeKitchenSearch(state)}`;
}

export function readKitchenStorage(storage?: Storage | null): KitchenState {
  if (storage === undefined && typeof window === 'undefined') {
    return EMPTY_KITCHEN_STATE;
  }
  if (storage === undefined && memoryFallbackActive && clientMemoryFallback !== null) {
    return normalizeKitchenState(clientMemoryFallback);
  }
  try {
    const target = storage === undefined ? window[KITCHEN_STORAGE_KIND] : storage;
    if (!target) {
      return clientMemoryFallback ? normalizeKitchenState(clientMemoryFallback) : EMPTY_KITCHEN_STATE;
    }
    const raw = target.getItem(KITCHEN_STORAGE_KEY);
    if (!raw) return EMPTY_KITCHEN_STATE;
    return normalizeKitchenState(JSON.parse(raw));
  } catch {
    return storage === undefined && clientMemoryFallback
      ? normalizeKitchenState(clientMemoryFallback)
      : EMPTY_KITCHEN_STATE;
  }
}

export function writeKitchenStorage(state: KitchenState, storage?: Storage | null): boolean {
  const clean = normalizeKitchenState(state);
  if (storage === undefined && typeof window === 'undefined') {
    return false;
  }
  if (storage === undefined) {
    clientMemoryFallback = clean;
  }
  try {
    const target = storage === undefined ? window[KITCHEN_STORAGE_KIND] : storage;
    if (!target) {
      if (storage === undefined) memoryFallbackActive = true;
      return false;
    }
    target.setItem(KITCHEN_STORAGE_KEY, JSON.stringify(clean));
    if (storage === undefined) memoryFallbackActive = false;
    return true;
  } catch {
    if (storage === undefined) memoryFallbackActive = true;
    return false;
  }
}

function readCurrentClientKitchen(): KitchenState {
  if (typeof window === 'undefined') return EMPTY_KITCHEN_STATE;
  const search = window.location.search;
  if (urlBootstrappedSearch !== search && hasKitchenUrlParams(search)) {
    return decodeKitchenSearch(search);
  }
  return readKitchenStorage();
}

export function getKitchenServerSnapshot(): KitchenState {
  return EMPTY_KITCHEN_STATE;
}

export function getKitchenSnapshot(): KitchenState {
  return cacheSnapshot(readCurrentClientKitchen());
}

export function subscribeKitchenStore(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const syncFromLocation = () => {
    const search = window.location.search;
    if (urlBootstrappedSearch !== search) {
      urlBootstrappedSearch = search;
      if (hasKitchenUrlParams(search)) {
        const fromUrl = decodeKitchenSearch(search);
        writeKitchenStorage(fromUrl);
        cacheSnapshot(fromUrl);
      }
    }
  };

  syncFromLocation();
  listeners.add(listener);

  const handlePopState = () => {
    urlBootstrappedSearch = null;
    syncFromLocation();
    notifyListeners();
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === KITCHEN_STORAGE_KEY) {
      notifyListeners();
    }
  };

  window.addEventListener('popstate', handlePopState);
  window.addEventListener('storage', handleStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('storage', handleStorage);
  };
}

export function updateKitchenStore(updater: (prev: KitchenState) => KitchenState): KitchenState {
  const prev = readCurrentClientKitchen();
  if (typeof window !== 'undefined') {
    urlBootstrappedSearch = window.location.search;
  }
  const next = normalizeKitchenState(updater(prev));
  writeKitchenStorage(next);
  const snapshot = cacheSnapshot(next);
  notifyListeners();
  return snapshot;
}

export function addIngredientToKitchen(
  state: KitchenState,
  ingredient: Pick<CatalogIngredient, 'id' | 'defaultAvailable'>,
): KitchenState {
  if (ingredient.defaultAvailable) {
    return normalizeKitchenState({
      selected: dedupeIds(state.selected).filter((id) => id !== ingredient.id),
      off: dedupeIds(state.off).filter((id) => id !== ingredient.id),
    });
  }
  return normalizeKitchenState({
    selected: [...state.selected, ingredient.id],
    off: state.off,
  });
}

export function removeIngredientFromKitchen(state: KitchenState, ingredientId: string): KitchenState {
  return normalizeKitchenState({
    selected: dedupeIds(state.selected).filter((id) => id !== ingredientId),
    off: state.off,
  });
}

export function toggleDefaultSpice(state: KitchenState, spiceId: string): KitchenState {
  const currentOff = dedupeIds(state.off);
  const nextOff = currentOff.includes(spiceId)
    ? currentOff.filter((id) => id !== spiceId)
    : [...currentOff, spiceId];
  return normalizeKitchenState({
    selected: state.selected,
    off: nextOff,
  });
}
