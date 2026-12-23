import { getMessages, type Locale } from '@/lib/i18n';
import {
  ensureCsrfHeader,
  MemberApiError,
  parseMemberApiError,
} from '@/lib/member/client';
import type {
  CreatePostRequest,
  MemberPostDto,
  MemberPostListResponse,
  UpdatePostRequest,
} from './types';
import { isValidMemberPostDto, isValidMemberPostListResponse } from './validation';

async function memberRequestJson<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { locale: Locale; body?: unknown; fetchImpl?: typeof fetch; forceFreshCsrf?: boolean },
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };
  if (method !== 'GET') {
    const csrf = await ensureCsrfHeader(options.locale, fetchImpl, options.forceFreshCsrf);
    headers[csrf.headerName] = csrf.token;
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
    throw await parseMemberApiError(res, options.locale);
  }
  if (res.status === 204 || res.status === 205) {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
}

export function extractConflictLatestPost(err: unknown): MemberPostDto | null {
  if (!(err instanceof MemberApiError) || err.status !== 409) return null;
  const latest = err.rawPayload?.latest;
  return isValidMemberPostDto(latest) ? latest : null;
}

export async function createMemberPost(
  input: CreatePostRequest,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<MemberPostDto> {
  const data = await memberRequestJson<unknown>('POST', '/api/member/posts', {
    locale,
    body: input,
    fetchImpl,
  });
  if (!isValidMemberPostDto(data)) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(locale).member.common.requestFailed);
  }
  return data;
}

export async function getMemberPost(
  id: number | string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<MemberPostDto> {
  const data = await memberRequestJson<unknown>(
    'GET',
    `/api/member/posts/${encodeURIComponent(String(id))}`,
    { locale, fetchImpl },
  );
  if (!isValidMemberPostDto(data)) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(locale).member.common.requestFailed);
  }
  return data;
}

export async function listMyPosts(
  options: { cursor?: string | null; size?: number; locale: Locale },
  fetchImpl: typeof fetch = fetch,
): Promise<MemberPostListResponse> {
  const params = new URLSearchParams({ mine: 'true' });
  if (options.cursor) params.set('cursor', options.cursor);
  if (options.size) params.set('size', String(options.size));
  const data = await memberRequestJson<unknown>(
    'GET',
    `/api/member/posts?${params.toString()}`,
    { locale: options.locale, fetchImpl },
  );
  if (!isValidMemberPostListResponse(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function updateMemberPost(
  id: number | string,
  input: UpdatePostRequest,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<MemberPostDto> {
  const data = await memberRequestJson<unknown>(
    'PUT',
    `/api/member/posts/${encodeURIComponent(String(id))}`,
    { locale, body: input, fetchImpl },
  );
  if (!isValidMemberPostDto(data)) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', getMessages(locale).member.common.requestFailed);
  }
  return data;
}

export async function deleteMemberPost(
  id: number | string,
  version: number,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await memberRequestJson<void>(
    'DELETE',
    `/api/member/posts/${encodeURIComponent(String(id))}`,
    { locale, body: { version }, fetchImpl },
  );
}
