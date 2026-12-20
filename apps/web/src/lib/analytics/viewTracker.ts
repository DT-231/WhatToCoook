import { readCsrfCookie } from '@/lib/admin/clientAuth';

export const ANALYTICS_SESSION_STORAGE_KEY = 'wtc.analytics.session.v1';
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function generateUuidV4(): string | null {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj) return null;
  if (typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  if (typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return null;
}

function resolveSessionStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Đọc hoặc tạo mã phiên ngẫu nhiên lưu tại sessionStorage (T20 §6.2).
 * Nếu sessionStorage/crypto bị chặn hoặc lỗi, trả null và không dựng fingerprint.
 */
export function getOrCreateAnalyticsSessionId(storageOverride?: Storage | null): string | null {
  const storage = resolveSessionStorage(storageOverride);
  if (!storage) return null;

  try {
    const existing = storage.getItem(ANALYTICS_SESSION_STORAGE_KEY);
    if (existing && SESSION_ID_PATTERN.test(existing)) {
      return existing;
    }
  } catch {
    return null;
  }

  const generated = generateUuidV4();
  if (!generated || !SESSION_ID_PATTERN.test(generated)) {
    return null;
  }

  try {
    storage.setItem(ANALYTICS_SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return null;
  }
}

export type ViewTrackResult = 'sent' | 'skipped' | 'error';

/**
 * Gửi sự kiện xem chi tiết công thức công khai tối đa 1 lần gọi mỗi lần hiển thị.
 * Tuyệt đối không retry sau bất kỳ lỗi nào (gồm network, 4xx/5xx và 429 Retry-After).
 */
export async function sendRecipeViewEvent(
  recipeId: string,
  options: {
    fetchImpl?: typeof fetch;
    storage?: Storage | null;
    cookieSource?: string;
  } = {},
): Promise<ViewTrackResult> {
  if (!recipeId) return 'skipped';

  const sessionId = getOrCreateAnalyticsSessionId(options.storage);
  if (!sessionId) return 'skipped';

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) return 'skipped';

  try {
    let headerName = 'X-XSRF-TOKEN';
    let token = readCsrfCookie(options.cookieSource);
    if (!token) {
      const csrfRes = await fetchImpl('/api/auth/csrf', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json, application/problem+json' },
      });
      if (!csrfRes.ok) {
        return 'error';
      }
      const csrfData = (await csrfRes.json().catch(() => null)) as
        | { headerName?: unknown; token?: unknown }
        | null;
      const freshToken =
        (typeof csrfData?.token === 'string' && csrfData.token.length > 0 ? csrfData.token : null) ??
        readCsrfCookie(options.cookieSource);
      if (!freshToken) {
        return 'error';
      }
      headerName =
        typeof csrfData?.headerName === 'string' && csrfData.headerName.length > 0
          ? csrfData.headerName
          : 'X-XSRF-TOKEN';
      token = freshToken;
    }

    const res = await fetchImpl('/api/public/events/view', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json, application/problem+json',
        'Content-Type': 'application/json',
        [headerName]: token,
      },
      body: JSON.stringify({ recipeId, sessionId }),
    });
    return res.ok ? 'sent' : 'error';
  } catch {
    return 'error';
  }
}
