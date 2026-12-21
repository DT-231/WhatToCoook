import { getAdminMessages } from '@/lib/i18n';
import type { FieldError } from '../api/client';
import { clearAllAdminDrafts } from './draftStore';
import type { AdminUser } from './serverAuth';

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly retryAfterSeconds?: number,
    readonly errors: FieldError[] = [],
    readonly recipeCount?: number,
  ) {
    super(detail || code);
  }
}

type CsrfPayload = {
  headerName?: string;
  token?: string;
};

type SessionExpiredListener = () => void;

const sessionExpiredListeners = new Set<SessionExpiredListener>();

export function subscribeAdminSessionExpired(listener: SessionExpiredListener): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

export function notifyAdminSessionExpired(): void {
  for (const listener of sessionExpiredListeners) {
    listener();
  }
}

export function readCsrfCookie(cookieSource?: string): string | null {
  const raw =
    cookieSource ?? (typeof document !== 'undefined' ? document.cookie : '');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === 'XSRF-TOKEN') {
      const val = part.slice(eq + 1).trim();
      if (!val) return null;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export async function fetchFreshCsrfToken(
  fetchImpl: typeof fetch = fetch,
): Promise<{ headerName: string; token: string }> {
  const res = await fetchImpl('/api/auth/csrf', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
  });
  if (!res.ok) {
    throw await parseAdminApiError(res);
  }
  const data = (await res.json().catch(() => null)) as CsrfPayload | null;
  const token =
    (typeof data?.token === 'string' && data.token.length > 0 ? data.token : null) ??
    readCsrfCookie();
  if (!token) {
    throw new AdminApiError(502, 'CSRF_UNAVAILABLE', getAdminMessages().common.csrfUnavailable);
  }
  const headerName =
    typeof data?.headerName === 'string' && data.headerName.length > 0
      ? data.headerName
      : 'X-XSRF-TOKEN';
  return { headerName, token };
}

async function parseAdminApiError(res: Response): Promise<AdminApiError> {
  const pd = (await res.json().catch(() => null)) as
    | { code?: unknown; detail?: unknown; errors?: unknown; recipeCount?: unknown }
    | null;
  const code = typeof pd?.code === 'string' ? pd.code : `HTTP_${res.status}`;
  const adm = getAdminMessages();
  const detail =
    typeof pd?.detail === 'string' && pd.detail.length > 0
      ? pd.detail
      : res.status === 401
        ? adm.common.http401
        : res.status === 403
          ? adm.common.http403
          : res.status === 429
            ? adm.common.http429
            : adm.common.requestFailed;
  const retryHeader = res.headers.get('retry-after');
  const parsedRetry = retryHeader ? Number.parseInt(retryHeader, 10) : Number.NaN;
  const errors: FieldError[] = Array.isArray(pd?.errors)
    ? pd.errors.filter(
        (item): item is FieldError =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as Partial<FieldError>).field === 'string' &&
          typeof (item as Partial<FieldError>).code === 'string' &&
          typeof (item as Partial<FieldError>).message === 'string',
      )
    : [];
  const recipeCount =
    typeof pd?.recipeCount === 'number' && Number.isFinite(pd.recipeCount) && pd.recipeCount >= 0
      ? pd.recipeCount
      : undefined;
  return new AdminApiError(
    res.status,
    code,
    detail,
    Number.isFinite(parsedRetry) && parsedRetry > 0 ? parsedRetry : undefined,
    errors,
    recipeCount,
  );
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function loginAdmin(
  username: string,
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminUser> {
  const csrf = await fetchFreshCsrfToken(fetchImpl);
  const res = await fetchImpl('/api/auth/login', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json, application/problem+json',
      'Content-Type': 'application/json',
      [csrf.headerName]: csrf.token,
    },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    throw await parseAdminApiError(res);
  }
  return (await res.json()) as AdminUser;
}

export async function logoutAdmin(fetchImpl: typeof fetch = fetch): Promise<void> {
  let headerName = 'X-XSRF-TOKEN';
  let token = readCsrfCookie();
  if (!token) {
    const fresh = await fetchFreshCsrfToken(fetchImpl);
    headerName = fresh.headerName;
    token = fresh.token;
  }
  const res = await fetchImpl('/api/auth/logout', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json, application/problem+json',
      [headerName]: token,
    },
  });
  if (!res.ok && res.status !== 401) {
    throw await parseAdminApiError(res);
  }
}

export async function logoutAndClearAdminDrafts(fetchImpl: typeof fetch = fetch): Promise<void> {
  await logoutAdmin(fetchImpl);
  clearAllAdminDrafts();
}

export async function adminFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    fetchImpl?: typeof fetch;
    suppressSessionExpiredModal?: boolean;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };

  if (MUTATING_METHODS.has(method)) {
    let token = readCsrfCookie();
    let headerName = 'X-XSRF-TOKEN';
    if (!token) {
      const fresh = await fetchFreshCsrfToken(fetchImpl);
      headerName = fresh.headerName;
      token = fresh.token;
    }
    headers[headerName] = token;
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetchImpl(path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const err = await parseAdminApiError(res);
    if (res.status === 401 && !options.suppressSessionExpiredModal) {
      notifyAdminSessionExpired();
    }
    throw err;
  }

  return (res.status === 204 ? undefined : await res.json()) as T;
}
