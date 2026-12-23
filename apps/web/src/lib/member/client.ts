import { formatMessage, getMessages, type Locale, type Messages } from '@/lib/i18n';
import type { FieldError } from '@/lib/api/client';
import type {
  MemberAcceptedResponse,
  MemberCsrfResponse,
  MemberDeleteResponse,
  MemberProfile,
} from './types';

export const MEMBER_CSRF_COOKIE_NAME = 'WTC_MEMBER_XSRF';
export const MEMBER_CSRF_HEADER_NAME = 'X-MEMBER-XSRF-TOKEN';

export class MemberApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly retryAfterSeconds?: number,
    readonly errors: FieldError[] = [],
    readonly rawPayload?: Record<string, unknown> | null,
  ) {
    super(detail || code);
  }
}

export function readMemberCsrfCookie(cookieSource?: string): string | null {
  const raw = cookieSource ?? (typeof document !== 'undefined' ? document.cookie : '');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (name === MEMBER_CSRF_COOKIE_NAME) {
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

function parseRetryAfterSeconds(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return parsed > 0 ? parsed : undefined;
  }
  return undefined;
}

function resolveLocalizedErrorDetail(
  status: number,
  code: string,
  rawDetail: string | undefined,
  mm: Messages['member'],
): string {
  switch (code) {
    case 'INVALID_CREDENTIALS':
      return mm.login.invalidCredentials;
    case 'TOO_MANY_REQUESTS':
      return mm.common.http429;
    case 'INVALID_OR_EXPIRED_LINK':
      return mm.verifyEmail.invalidBody;
    case 'PASSWORD_COMPROMISED':
      return mm.validation.passwordCompromised;
    case 'PASSWORD_CHECK_UNAVAILABLE':
      return mm.validation.passwordCheckUnavailable;
    case 'SERVICE_UNAVAILABLE':
      return mm.common.serviceUnavailable;
    case 'FORBIDDEN':
      return mm.common.http403;
    default:
      break;
  }
  if (status === 401) return mm.common.http401;
  if (status === 403) return mm.common.http403;
  if (status === 429) return mm.common.http429;
  if (status >= 500) return mm.common.requestFailed;
  if (rawDetail && rawDetail.length > 0) return rawDetail;
  return mm.common.requestFailed;
}

export async function parseMemberApiError(res: Response, locale: Locale): Promise<MemberApiError> {
  const mm = getMessages(locale).member;
  const pd = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const code = typeof pd?.code === 'string' && pd.code.length > 0 ? pd.code : `HTTP_${res.status}`;
  const rawDetail = typeof pd?.detail === 'string' ? pd.detail : undefined;
  const detail = resolveLocalizedErrorDetail(res.status, code, rawDetail, mm);
  const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get('retry-after'));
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
  return new MemberApiError(res.status, code, detail, retryAfterSeconds, errors, pd);
}

export function formatMemberErrorMessage(err: unknown, locale: Locale): string {
  const mm = getMessages(locale).member;
  if (err instanceof MemberApiError) {
    if (err.status === 429 && err.retryAfterSeconds) {
      return formatMessage(mm.common.retryAfter, {
        message: mm.common.http429,
        seconds: err.retryAfterSeconds,
      });
    }
    return err.detail || mm.common.requestFailed;
  }
  return mm.common.connectionFailed;
}

export async function fetchFreshMemberCsrfToken(
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<{ headerName: string; token: string }> {
  const res = await fetchImpl('/api/member/csrf', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
  });
  if (!res.ok) {
    throw await parseMemberApiError(res, locale);
  }
  const data = (await res.json().catch(() => null)) as MemberCsrfResponse | null;
  const token =
    (typeof data?.token === 'string' && data.token.length > 0 ? data.token : null) ??
    readMemberCsrfCookie();
  if (!token) {
    throw new MemberApiError(502, 'CSRF_UNAVAILABLE', getMessages(locale).member.common.csrfUnavailable);
  }
  const headerName =
    typeof data?.headerName === 'string' && data.headerName.length > 0
      ? data.headerName
      : MEMBER_CSRF_HEADER_NAME;
  return { headerName, token };
}

export async function ensureCsrfHeader(
  locale: Locale,
  fetchImpl: typeof fetch,
  forceFresh = false,
): Promise<{ headerName: string; token: string }> {
  if (!forceFresh) {
    const cookieToken = readMemberCsrfCookie();
    if (cookieToken) {
      return { headerName: MEMBER_CSRF_HEADER_NAME, token: cookieToken };
    }
  }
  return fetchFreshMemberCsrfToken(locale, fetchImpl);
}

async function memberPost<T>(
  path: string,
  body: unknown,
  options: { locale: Locale; fetchImpl?: typeof fetch; forceFreshCsrf?: boolean },
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const csrf = await ensureCsrfHeader(options.locale, fetchImpl, options.forceFreshCsrf);
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    [csrf.headerName]: csrf.token,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetchImpl(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw await parseMemberApiError(res, options.locale);
  }
  if (res.status === 204 || res.status === 205) {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(options.locale).member.common.requestFailed);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(options.locale).member.common.requestFailed);
  }
}

export async function registerMember(
  input: { email: string; displayName: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<MemberAcceptedResponse> {
  // Hợp đồng QMA-11: chỉ gửi email, displayName, locale; tuyệt đối không có password.
  return memberPost<MemberAcceptedResponse>(
    '/api/member/register',
    {
      email: input.email,
      displayName: input.displayName,
      locale: input.locale,
    },
    { locale: input.locale, fetchImpl },
  );
}

export async function resendMemberVerification(
  input: { email: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<MemberAcceptedResponse> {
  return memberPost<MemberAcceptedResponse>(
    '/api/member/verification/resend',
    { email: input.email, locale: input.locale },
    { locale: input.locale, fetchImpl },
  );
}

export async function confirmMemberVerification(
  input: { token: string; password: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await memberPost<void>(
    '/api/member/verification/confirm',
    { token: input.token, password: input.password },
    { locale: input.locale, fetchImpl, forceFreshCsrf: true },
  );
}

export async function loginMember(
  input: { email: string; password: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<{ authenticated: true }> {
  const data = await memberPost<{ authenticated?: unknown }>(
    '/api/member/login',
    { email: input.email, password: input.password },
    { locale: input.locale, fetchImpl, forceFreshCsrf: true },
  );
  if (data?.authenticated !== true) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(input.locale).member.common.requestFailed);
  }
  return { authenticated: true };
}

export async function getMemberMe(
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<MemberProfile> {
  const res = await fetchImpl('/api/member/me', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
  });
  if (!res.ok) {
    throw await parseMemberApiError(res, locale);
  }
  const data = (await res.json().catch(() => null)) as Partial<MemberProfile> | null;
  if (typeof data?.email !== 'string' || typeof data?.displayName !== 'string') {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(locale).member.common.requestFailed);
  }
  return { email: data.email, displayName: data.displayName };
}

export async function logoutMember(
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    await memberPost<void>('/api/member/logout', undefined, { locale, fetchImpl });
  } catch (err) {
    if (err instanceof MemberApiError && err.status === 401) {
      return;
    }
    throw err;
  }
}

export async function forgotMemberPassword(
  input: { email: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<MemberAcceptedResponse> {
  return memberPost<MemberAcceptedResponse>(
    '/api/member/password/forgot',
    { email: input.email, locale: input.locale },
    { locale: input.locale, fetchImpl },
  );
}

export async function resetMemberPassword(
  input: { token: string; password: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await memberPost<void>(
    '/api/member/password/reset',
    { token: input.token, password: input.password },
    { locale: input.locale, fetchImpl, forceFreshCsrf: true },
  );
}

export async function deleteMemberAccount(
  input: { password: string; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<MemberDeleteResponse> {
  const data = await memberPost<Partial<MemberDeleteResponse>>(
    '/api/member/account/delete',
    { password: input.password },
    { locale: input.locale, fetchImpl, forceFreshCsrf: true },
  );
  if (data?.deleted !== true || typeof data?.notificationSent !== 'boolean') {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(input.locale).member.common.requestFailed);
  }
  return { deleted: true, notificationSent: data.notificationSent };
}
