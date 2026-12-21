import { readServerAdminRequestContext } from '@/lib/admin/serverAuth';
import type { ServerAdminFetchResult } from '@/lib/admin/serverRecipes';
import { ApiError, apiGet } from '@/lib/api/client';
import {
  isPolicyType,
  isValidAdminPolicyDetail,
  isValidAdminPolicyVersion,
  isValidPublicPolicyDetail,
  isValidPublicPolicyList,
  type AdminPolicyDetail,
  type AdminPolicyVersion,
  type PublicPolicyDetail,
  type PublicPolicySummary,
} from './types';

export type PublicPolicyLookupResult =
  | { kind: 'ok'; policy: PublicPolicyDetail }
  | { kind: 'not_found' };

/**
 * Tải danh sách các chính sách đang công bố cho Footer/switcher public.
 * Bắt lỗi an toàn khi gọi từ layout chung để không làm hỏng trang chủ nếu backend tạm gián đoạn.
 */
export async function loadPublishedPoliciesSafe(): Promise<PublicPolicySummary[]> {
  try {
    const raw = await apiGet<unknown>('/api/public/policies');
    return isValidPublicPolicyList(raw) ? raw.items : [];
  } catch {
    return [];
  }
}

export async function loadPublishedPolicyDetail(type: string): Promise<PublicPolicyLookupResult> {
  if (!isPolicyType(type)) {
    return { kind: 'not_found' };
  }
  try {
    const raw = await apiGet<unknown>(`/api/public/policies/${encodeURIComponent(type)}`);
    if (!isValidPublicPolicyDetail(raw)) {
      throw new Error('INVALID_PUBLIC_POLICY_PAYLOAD');
    }
    return { kind: 'ok', policy: raw };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return { kind: 'not_found' };
    }
    throw err;
  }
}

async function fetchServerAdminPolicyJson<T>(
  path: string,
  validate: (data: unknown) => data is T,
): Promise<ServerAdminFetchResult<T>> {
  const { hadSessionCookie, cookieHeader, baseUrl } = await readServerAdminRequestContext();
  if (!baseUrl) {
    return { status: 'error' };
  }

  let res: Response;
  try {
    res = await fetch(new URL(path, baseUrl.origin), {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      headers: cookieHeader
        ? { Accept: 'application/json, application/problem+json', Cookie: cookieHeader }
        : { Accept: 'application/json, application/problem+json' },
    });
  } catch {
    return { status: 'error' };
  }

  if (res.status === 401) return { status: 'unauthenticated', hadSessionCookie };
  if (res.status === 403) return { status: 'forbidden' };
  if (res.status === 404) return { status: 'not_found' };
  if (!res.ok) return { status: 'error' };

  const data = (await res.json().catch(() => null)) as unknown;
  if (!validate(data)) return { status: 'error' };
  return { status: 'ok', data };
}

export async function getServerAdminPolicy(
  type: string,
): Promise<ServerAdminFetchResult<AdminPolicyDetail>> {
  if (!isPolicyType(type)) {
    return { status: 'not_found' };
  }
  return fetchServerAdminPolicyJson(
    `/api/admin/policies/${encodeURIComponent(type)}`,
    isValidAdminPolicyDetail,
  );
}

export async function getServerAdminPolicyVersion(
  type: string,
  versionId: number,
): Promise<ServerAdminFetchResult<AdminPolicyVersion>> {
  if (!isPolicyType(type) || !Number.isInteger(versionId) || versionId <= 0) {
    return { status: 'not_found' };
  }
  return fetchServerAdminPolicyJson(
    `/api/admin/policies/${encodeURIComponent(type)}/versions/${versionId}`,
    isValidAdminPolicyVersion,
  );
}
