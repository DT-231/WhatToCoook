import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecipeViewTracker } from '@/components/recipe/RecipeViewTracker';
import {
  ANALYTICS_SESSION_STORAGE_KEY,
  getOrCreateAnalyticsSessionId,
  sendRecipeViewEvent,
} from './viewTracker';

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('T20 public detail viewTracker', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('creates and reuses a random UUID in sessionStorage and returns null cleanly when storage throws', () => {
    const storage = makeMemoryStorage();
    const id1 = getOrCreateAnalyticsSessionId(storage);
    const id2 = getOrCreateAnalyticsSessionId(storage);
    expect(id1).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(id2).toBe(id1);
    expect(storage.getItem(ANALYTICS_SESSION_STORAGE_KEY)).toBe(id1);

    // Invalid value gets replaced with fresh random id
    const badStorage = makeMemoryStorage({ [ANALYTICS_SESSION_STORAGE_KEY]: 'bad id!' });
    const regenerated = getOrCreateAnalyticsSessionId(badStorage);
    expect(regenerated).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(regenerated).not.toBe('bad id!');

    // Storage throws -> null (never fingerprints navigator/UA)
    const throwingStorage = {
      get length() {
        return 0;
      },
      clear: () => {},
      key: () => null,
      removeItem: () => {},
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } satisfies Storage;
    expect(getOrCreateAnalyticsSessionId(throwingStorage)).toBeNull();
    expect(getOrCreateAnalyticsSessionId(null)).toBeNull();
  });

  it('sends POST /api/public/events/view once with CSRF cookie and swallows/never retries 429, 500, or network error', async () => {
    vi.useFakeTimers();

    // 1. Existing CSRF cookie -> single POST, no /api/auth/csrf fetch
    const storage = makeMemoryStorage({
      [ANALYTICS_SESSION_STORAGE_KEY]: 'session-valid-1234',
    });
    const fetch204 = vi.fn(async () => new Response(null, { status: 204 }));
    const okResult = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: fetch204 as unknown as typeof fetch,
      storage,
      cookieSource: 'XSRF-TOKEN=csrf-tok-1',
    });
    expect(okResult).toBe('sent');
    expect(fetch204).toHaveBeenCalledTimes(1);
    const [url, init] = fetch204.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/public/events/view');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('X-XSRF-TOKEN')).toBe('csrf-tok-1');
    expect(init.body).toBe(
      JSON.stringify({ recipeId: 'pho-bo', sessionId: 'session-valid-1234' }),
    );

    // 2. 429 Too Many Requests with Retry-After -> returns 'error' and schedules 0 retries
    const fetch429 = vi.fn(
      async () =>
        new Response('{"code":"RATE_LIMITED"}', {
          status: 429,
          headers: { 'Retry-After': '30' },
        }),
    );
    const res429 = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: fetch429 as unknown as typeof fetch,
      storage,
      cookieSource: 'XSRF-TOKEN=csrf-tok-1',
    });
    expect(res429).toBe('error');
    expect(fetch429).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch429).toHaveBeenCalledTimes(1);

    // 3. 500 error -> returns 'error', 0 retries after advancing timers
    const fetch500 = vi.fn(async () => new Response('err', { status: 500 }));
    const res500 = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: fetch500 as unknown as typeof fetch,
      storage,
      cookieSource: 'XSRF-TOKEN=csrf-tok-1',
    });
    expect(res500).toBe('error');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch500).toHaveBeenCalledTimes(1);

    // 4. Network rejection -> returns 'error', 0 unhandled errors, 0 retries
    const fetchNetErr = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const resNet = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: fetchNetErr as unknown as typeof fetch,
      storage,
      cookieSource: 'XSRF-TOKEN=csrf-tok-1',
    });
    expect(resNet).toBe('error');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetchNetErr).toHaveBeenCalledTimes(1);

    // 5. No storage -> skipped with 0 fetches
    const spySkipped = vi.fn();
    const skippedRes = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: spySkipped as unknown as typeof fetch,
      storage: null,
      cookieSource: 'XSRF-TOKEN=csrf-tok-1',
    });
    expect(skippedRes).toBe('skipped');
    expect(spySkipped).not.toHaveBeenCalled();
  });

  it('fetches CSRF token once when missing before sending view event, and renders nothing / fetches nothing during SSR', async () => {
    const storage = makeMemoryStorage({
      [ANALYTICS_SESSION_STORAGE_KEY]: 'session-valid-5678',
    });
    const spyFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'fresh-csrf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    });

    const result = await sendRecipeViewEvent('pho-bo', {
      fetchImpl: spyFetch as unknown as typeof fetch,
      storage,
      cookieSource: '',
    });
    expect(result).toBe('sent');
    expect(spyFetch).toHaveBeenCalledTimes(2);
    expect(spyFetch.mock.calls[0]?.[0]).toBe('/api/auth/csrf');
    expect(spyFetch.mock.calls[1]?.[0]).toBe('/api/public/events/view');

    // SSR render of RecipeViewTracker produces empty markup and never triggers fetch
    const globalSpy = vi.fn();
    vi.stubGlobal('fetch', globalSpy);
    const markup = renderToStaticMarkup(createElement(RecipeViewTracker, { recipeId: 'pho-bo' }));
    expect(markup).toBe('');
    expect(globalSpy).not.toHaveBeenCalled();
  });
});
