import { ApiError, apiGet } from '@/lib/api/client';
import { readServerMemberSessionContext } from '@/lib/member/serverAuth';
import type { PublicPostDto } from './types';
import { isPositivePostId, isValidMemberPostDto, isValidPublicPostDto } from './validation';

export type PublicPostLookupResult =
  | { kind: 'ok'; post: PublicPostDto }
  | { kind: 'not_found' };

export type MemberPostAccessCheckResult =
  | { kind: 'allowed'; isAuthor: boolean }
  | { kind: 'denied' };

export async function loadPublicPostResult(id: string): Promise<PublicPostLookupResult> {
  if (!isPositivePostId(id)) {
    return { kind: 'not_found' };
  }
  try {
    const data = await apiGet<unknown>(`/api/public/posts/${encodeURIComponent(id)}`);
    if (!isValidPublicPostDto(data)) {
      throw new Error('INVALID_PUBLIC_POST_PAYLOAD');
    }
    return { kind: 'ok', post: data };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return { kind: 'not_found' };
    }
    throw err;
  }
}

/**
 * Kiểm quyền truy cập bài không công khai trên server chỉ để quyết định 200 (vỏ client) hay 404 đồng nhất.
 * Tuyệt đối không trả nội dung bài ra props SSR.
 */
export async function checkServerMemberPostAccess(
  id: string,
): Promise<MemberPostAccessCheckResult> {
  if (!isPositivePostId(id)) {
    return { kind: 'denied' };
  }
  const { hadSessionCookie, memberCookieHeader, baseUrl } = await readServerMemberSessionContext();
  if (!hadSessionCookie || !memberCookieHeader) {
    return { kind: 'denied' };
  }
  if (!baseUrl) {
    throw new Error('INVALID_API_BASE_URL');
  }
  const targetUrl = new URL(`/api/member/posts/${encodeURIComponent(id)}`, baseUrl.origin);
  const res = await fetch(targetUrl, {
    method: 'GET',
    cache: 'no-store',
    redirect: 'manual',
    headers: {
      Accept: 'application/json, application/problem+json',
      Cookie: memberCookieHeader,
    },
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { kind: 'denied' };
  }
  if (!res.ok) {
    throw new ApiError(res.status, `HTTP_${res.status}`);
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!isValidMemberPostDto(data)) {
    throw new Error('INVALID_MEMBER_POST_PAYLOAD');
  }
  return { kind: 'allowed', isAuthor: data.isAuthor };
}
