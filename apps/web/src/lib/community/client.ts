import { getMessages, type Locale } from '@/lib/i18n';
import {
  ensureCsrfHeader,
  MemberApiError,
  parseMemberApiError,
} from '@/lib/member/client';
import type {
  FeedPageResponse,
  MemberFeedItemDto,
  MemberRelationDto,
  PublicFeedItemDto,
} from './types';
import {
  isValidFeedPageResponse,
  isValidMemberFeedItemDto,
  isValidMemberRelationDto,
  isValidPublicFeedItemDto,
} from './validation';

function buildFeedQueryString(cursor?: string | null, size?: number): string {
  const params = new URLSearchParams();
  if (size !== undefined) {
    params.set('size', String(size));
  }
  if (cursor) {
    params.set('cursor', cursor);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

async function requestCommunityJson<T>(
  method: 'GET' | 'PUT' | 'DELETE',
  path: string,
  options: {
    locale: Locale;
    credentials: RequestCredentials;
    withCsrf?: boolean;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };
  if (options.withCsrf) {
    const csrf = await ensureCsrfHeader(options.locale, fetchImpl);
    headers[csrf.headerName] = csrf.token;
  }
  const res = await fetchImpl(path, {
    method,
    cache: 'no-store',
    credentials: options.credentials,
    headers,
    signal: options.signal,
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

export async function fetchPublicFeed(
  options: { cursor?: string | null; size?: number; locale: Locale; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<FeedPageResponse<PublicFeedItemDto>> {
  const data = await requestCommunityJson<unknown>(
    'GET',
    `/api/public/feed${buildFeedQueryString(options.cursor, options.size)}`,
    { locale: options.locale, credentials: 'omit', signal: options.signal, fetchImpl },
  );
  if (!isValidFeedPageResponse(data, isValidPublicFeedItemDto)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function fetchFollowingFeed(
  options: { cursor?: string | null; size?: number; locale: Locale; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<FeedPageResponse<MemberFeedItemDto>> {
  const data = await requestCommunityJson<unknown>(
    'GET',
    `/api/member/feed${buildFeedQueryString(options.cursor, options.size)}`,
    { locale: options.locale, credentials: 'same-origin', signal: options.signal, fetchImpl },
  );
  if (!isValidFeedPageResponse(data, isValidMemberFeedItemDto)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function fetchPublicMemberPosts(
  memberId: number | string,
  options: { cursor?: string | null; size?: number; locale: Locale; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<FeedPageResponse<PublicFeedItemDto>> {
  const data = await requestCommunityJson<unknown>(
    'GET',
    `/api/public/members/${encodeURIComponent(String(memberId))}/posts${buildFeedQueryString(options.cursor, options.size)}`,
    { locale: options.locale, credentials: 'omit', signal: options.signal, fetchImpl },
  );
  if (!isValidFeedPageResponse(data, isValidPublicFeedItemDto)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function fetchMemberProfilePosts(
  memberId: number | string,
  options: { cursor?: string | null; size?: number; locale: Locale; signal?: AbortSignal },
  fetchImpl: typeof fetch = fetch,
): Promise<FeedPageResponse<MemberFeedItemDto>> {
  const data = await requestCommunityJson<unknown>(
    'GET',
    `/api/member/members/${encodeURIComponent(String(memberId))}/posts${buildFeedQueryString(options.cursor, options.size)}`,
    { locale: options.locale, credentials: 'same-origin', signal: options.signal, fetchImpl },
  );
  if (!isValidFeedPageResponse(data, isValidMemberFeedItemDto)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(options.locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function getMemberRelation(
  memberId: number | string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<MemberRelationDto> {
  const data = await requestCommunityJson<unknown>(
    'GET',
    `/api/member/members/${encodeURIComponent(String(memberId))}/relation`,
    { locale, credentials: 'same-origin', signal, fetchImpl },
  );
  if (!isValidMemberRelationDto(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function followMember(
  memberId: number | string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestCommunityJson<void>(
    'PUT',
    `/api/member/members/${encodeURIComponent(String(memberId))}/follow`,
    { locale, credentials: 'same-origin', withCsrf: true, fetchImpl },
  );
}

export async function unfollowMember(
  memberId: number | string,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestCommunityJson<void>(
    'DELETE',
    `/api/member/members/${encodeURIComponent(String(memberId))}/follow`,
    { locale, credentials: 'same-origin', withCsrf: true, fetchImpl },
  );
}
