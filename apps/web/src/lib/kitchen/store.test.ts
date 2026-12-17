import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  KITCHEN_STORAGE_KEY,
  MAX_INGREDIENT_ID_LENGTH,
  MAX_KITCHEN_IDS,
  addIngredientToKitchen,
  buildResultsHref,
  decodeKitchenSearch,
  dedupeIds,
  encodeKitchenSearch,
  getKitchenServerSnapshot,
  getKitchenSnapshot,
  hasKitchenUrlParams,
  normalizeKitchenState,
  readKitchenStorage,
  reconcileKitchenWithCatalog,
  removeIngredientFromKitchen,
  resetKitchenStoreForTests,
  subscribeKitchenStore,
  toggleDefaultSpice,
  updateKitchenStore,
  writeKitchenStorage,
} from './store';

class MemoryStorage implements Storage {
  private readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

const SAMPLE_CATALOG = [
  { id: 'egg', defaultAvailable: false },
  { id: 'tomato', defaultAvailable: false },
  { id: 'pork', defaultAvailable: false },
  { id: 'salt', defaultAvailable: true },
  { id: 'sugar', defaultAvailable: true },
  { id: 'fish-sauce', defaultAvailable: true },
  { id: 'cooking-oil', defaultAvailable: true },
] as const;

afterEach(() => {
  resetKitchenStoreForTests();
  vi.unstubAllGlobals();
});

describe('kitchen store URL encode/decode and validation', () => {
  it('encodes and decodes selected ingredients and disabled default spices cleanly', () => {
    const state = { selected: ['egg', 'tomato'], off: ['fish-sauce'] };
    expect(encodeKitchenSearch(state)).toBe('?i=egg,tomato&off=fish-sauce');
    expect(buildResultsHref('vi', state)).toBe('/vi/results?i=egg,tomato&off=fish-sauce');
    expect(buildResultsHref('en', { selected: [], off: ['fish-sauce'] })).toBe('/en/results?off=fish-sauce');
    expect(buildResultsHref('vi', { selected: [], off: [] })).toBe('/vi/results');

    expect(decodeKitchenSearch('?i=egg,tomato&off=fish-sauce')).toEqual(state);
    expect(decodeKitchenSearch('?i=egg%2Ctomato%2Cegg&i=pork&off=fish-sauce,fish-sauce')).toEqual({
      selected: ['egg', 'tomato', 'pork'],
      off: ['fish-sauce'],
    });
    expect(hasKitchenUrlParams('')).toBe(false);
    expect(hasKitchenUrlParams('?utm=1')).toBe(false);
    expect(hasKitchenUrlParams('?off=fish-sauce')).toBe(true);
    expect(hasKitchenUrlParams('?i=')).toBe(true);
  });

  it('deduplicates, trims, caps limits, preserves NFD IDs, and drops malformed IDs', () => {
    const nfdId = 'ca\u0300-chua';
    const maxLenId = 'a'.repeat(MAX_INGREDIENT_ID_LENGTH);
    const tooLongId = 'a'.repeat(MAX_INGREDIENT_ID_LENGTH + 1);

    expect(
      dedupeIds([
        ' egg ',
        'egg',
        '',
        '   ',
        null,
        42,
        {},
        'bad,comma',
        'bad\nid',
        'bad\u0000id',
        'bad\uFFFDid',
        tooLongId,
        maxLenId,
        nfdId,
        '__proto__',
      ]),
    ).toEqual(['egg', maxLenId, nfdId, '__proto__']);

    const encoded = encodeKitchenSearch({ selected: [nfdId], off: [] });
    expect(decodeKitchenSearch(encoded)).toEqual({ selected: [nfdId], off: [] });

    const many = Array.from({ length: MAX_KITCHEN_IDS + 20 }, (_, idx) => `ing-${idx}`);
    expect(dedupeIds(many)).toHaveLength(MAX_KITCHEN_IDS);
  });

  it('deduplicates repeated selections, toggles default spices, and reconciles against catalog', () => {
    let state = normalizeKitchenState(null);
    state = addIngredientToKitchen(state, { id: 'pork', defaultAvailable: false });
    state = addIngredientToKitchen(state, { id: 'pork', defaultAvailable: false });
    expect(state).toEqual({ selected: ['pork'], off: [] });

    state = toggleDefaultSpice(state, 'fish-sauce');
    expect(state).toEqual({ selected: ['pork'], off: ['fish-sauce'] });

    // Selecting a default spice from search re-enables it instead of creating a conflicting chip
    state = addIngredientToKitchen(state, { id: 'fish-sauce', defaultAvailable: true });
    expect(state).toEqual({ selected: ['pork'], off: [] });

    state = toggleDefaultSpice(state, 'fish-sauce');
    state = removeIngredientFromKitchen(state, 'pork');
    expect(state).toEqual({ selected: [], off: ['fish-sauce'] });

    expect(
      reconcileKitchenWithCatalog(
        { selected: ['egg', 'unknown-id', 'fish-sauce', 'egg'], off: ['fish-sauce', 'egg', 'bogus'] },
        SAMPLE_CATALOG,
      ),
    ).toEqual({ selected: ['egg'], off: ['fish-sauce'] });
  });
});

describe('kitchen storage, denied storage fallback, and URL precedence', () => {
  it('reads and writes sessionStorage and tolerates corrupt JSON shapes', () => {
    const storage = new MemoryStorage();
    expect(readKitchenStorage(storage)).toEqual({ selected: [], off: [] });

    expect(writeKitchenStorage({ selected: ['egg', 'egg', 'tomato'], off: ['fish-sauce'] }, storage)).toBe(true);
    expect(storage.getItem(KITCHEN_STORAGE_KEY)).toBe('{"selected":["egg","tomato"],"off":["fish-sauce"]}');
    expect(readKitchenStorage(storage)).toEqual({ selected: ['egg', 'tomato'], off: ['fish-sauce'] });

    for (const corrupt of ['{bad json', 'null', '[]', '123', '{"selected":"egg","off":1}']) {
      storage.setItem(KITCHEN_STORAGE_KEY, corrupt);
      expect(readKitchenStorage(storage)).toEqual({ selected: [], off: [] });
    }
  });

  it('survives denied sessionStorage (SecurityError) and keeps state across client updates', () => {
    const target = new EventTarget();
    const fakeWindow = Object.assign(target, {
      location: { search: '' },
    });
    Object.defineProperty(fakeWindow, 'sessionStorage', {
      get() {
        throw new DOMException('Access denied', 'SecurityError');
      },
    });
    vi.stubGlobal('window', fakeWindow);

    expect(getKitchenServerSnapshot()).toEqual({ selected: [], off: [] });
    expect(readKitchenStorage()).toEqual({ selected: [], off: [] });
    expect(writeKitchenStorage({ selected: ['egg'], off: ['fish-sauce'] })).toBe(false);

    // Client memory fallback preserves selections for SPA locale switches (/vi <-> /en) when storage is denied
    expect(readKitchenStorage()).toEqual({ selected: ['egg'], off: ['fish-sauce'] });
    const listener = vi.fn();
    const unsub = subscribeKitchenStore(listener);
    updateKitchenStore((prev) => addIngredientToKitchen(prev, { id: 'tomato', defaultAvailable: false }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg', 'tomato'], off: ['fish-sauce'] });
    unsub();
  });

  it('preserves edits across snapshots and locale re-subscription when getItem works (empty) but setItem throws QuotaExceededError', () => {
    const quotaStorage = new MemoryStorage();
    quotaStorage.setItem = () => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };

    const fakeWindow = Object.assign(new EventTarget(), {
      location: { search: '' },
      sessionStorage: quotaStorage,
    });
    vi.stubGlobal('window', fakeWindow);

    const unsubVi = subscribeKitchenStore(() => {});
    expect(getKitchenSnapshot()).toEqual({ selected: [], off: [] });

    updateKitchenStore((prev) => addIngredientToKitchen(prev, { id: 'egg', defaultAvailable: false }));
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg'], off: [] });
    expect(readKitchenStorage()).toEqual({ selected: ['egg'], off: [] });

    updateKitchenStore((prev) => toggleDefaultSpice(prev, 'fish-sauce'));
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg'], off: ['fish-sauce'] });

    // Simulate SPA locale navigation (/vi -> /en): old subscriber unmounts, new subscriber mounts on clean search
    unsubVi();
    const unsubEn = subscribeKitchenStore(() => {});
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg'], off: ['fish-sauce'] });
    unsubEn();
  });

  it('preserves edits over stale readable storage when setItem throws QuotaExceededError, including clearing to empty', () => {
    const backing = new MemoryStorage();
    backing.setItem(KITCHEN_STORAGE_KEY, JSON.stringify({ selected: ['pork'], off: ['salt'] }));
    let blockWrites = true;
    const origSetItem = backing.setItem.bind(backing);
    backing.setItem = (key: string, value: string) => {
      if (blockWrites) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      origSetItem(key, value);
    };

    const fakeWindow = Object.assign(new EventTarget(), {
      location: { search: '' },
      sessionStorage: backing,
    });
    vi.stubGlobal('window', fakeWindow);

    const unsubVi = subscribeKitchenStore(() => {});
    // Before any failed write, readable storage provides initial stored state
    expect(getKitchenSnapshot()).toEqual({ selected: ['pork'], off: ['salt'] });

    // Edit replaces pork -> tomato and toggles fish-sauce off while setItem throws
    updateKitchenStore((prev) =>
      toggleDefaultSpice(
        addIngredientToKitchen(removeIngredientFromKitchen(prev, 'pork'), { id: 'tomato', defaultAvailable: false }),
        'fish-sauce',
      ),
    );
    expect(getKitchenSnapshot()).toEqual({ selected: ['tomato'], off: ['salt', 'fish-sauce'] });

    // Re-subscribe across locale switch (/vi -> /en) must not revert to stale {'selected':['pork'],'off':['salt']}
    unsubVi();
    const unsubEn = subscribeKitchenStore(() => {});
    expect(getKitchenSnapshot()).toEqual({ selected: ['tomato'], off: ['salt', 'fish-sauce'] });

    // Even clearing all selections back to empty must stay empty rather than resurrecting stale storage
    updateKitchenStore(() => ({ selected: [], off: [] }));
    expect(getKitchenSnapshot()).toEqual({ selected: [], off: [] });

    // Once storage writes recover, subsequent updates persist back to sessionStorage
    blockWrites = false;
    updateKitchenStore((prev) => addIngredientToKitchen(prev, { id: 'egg', defaultAvailable: false }));
    expect(backing.getItem(KITCHEN_STORAGE_KEY)).toBe('{"selected":["egg"],"off":[]}');
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg'], off: [] });
    unsubEn();
  });

  it('hydrates from URL when URL has i/off, falls back to storage when URL is empty, and keeps subsequent edits', () => {
    const storage = new MemoryStorage();
    storage.setItem(KITCHEN_STORAGE_KEY, JSON.stringify({ selected: ['pork'], off: [] }));

    const target = new EventTarget();
    const fakeWindow = Object.assign(target, {
      location: { search: '?i=egg,tomato&off=fish-sauce' },
      sessionStorage: storage,
    });
    vi.stubGlobal('window', fakeWindow);

    // URL takes precedence over pre-existing storage when i/off are present
    const unsub = subscribeKitchenStore(() => {});
    const snap1 = getKitchenSnapshot();
    expect(snap1).toEqual({ selected: ['egg', 'tomato'], off: ['fish-sauce'] });
    expect(getKitchenSnapshot()).toBe(snap1); // referentially stable for useSyncExternalStore
    expect(readKitchenStorage(storage)).toEqual({ selected: ['egg', 'tomato'], off: ['fish-sauce'] });

    // Editing kitchen while still on ?i=egg,tomato must not revert back to stale URL params
    updateKitchenStore((prev) => addIngredientToKitchen(prev, { id: 'pork', defaultAvailable: false }));
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg', 'tomato', 'pork'], off: ['fish-sauce'] });
    unsub();

    // Navigating to /en (empty search) restores from sessionStorage
    resetKitchenStoreForTests();
    fakeWindow.location.search = '';
    const unsub2 = subscribeKitchenStore(() => {});
    expect(getKitchenSnapshot()).toEqual({ selected: ['egg', 'tomato', 'pork'], off: ['fish-sauce'] });
    unsub2();
  });
});
