import { isRecipeIdCandidate } from '@/lib/recipe/detail';
import type { AdminRecipeDetail } from './recipes';
import { readServerAdminRequestContext } from './serverAuth';

export type ServerAdminFetchResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'not_found' }
  | { status: 'unauthenticated'; hadSessionCookie: boolean }
  | { status: 'forbidden' }
  | { status: 'error' };

async function fetchServerAdminJson<T>(
  path: string,
  validate?: (data: unknown) => data is T,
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

  if (res.status === 401) {
    return { status: 'unauthenticated', hadSessionCookie };
  }
  if (res.status === 403) {
    return { status: 'forbidden' };
  }
  if (res.status === 404) {
    return { status: 'not_found' };
  }
  if (!res.ok) {
    return { status: 'error' };
  }

  const data = (await res.json().catch(() => null)) as unknown;
  if (validate && !validate(data)) {
    return { status: 'error' };
  }
  return { status: 'ok', data: data as T };
}

function isValidAdminRecipeDetail(data: unknown): data is AdminRecipeDetail {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const r = data as Partial<AdminRecipeDetail>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.title === 'string' &&
    typeof r.language === 'string' &&
    typeof r.servings === 'number' &&
    (r.status === 'draft' ||
      r.status === 'pending_review' ||
      r.status === 'approved' ||
      r.status === 'rejected' ||
      r.status === 'withdrawn') &&
    typeof r.version === 'number' &&
    Array.isArray(r.ingredients) &&
    Array.isArray(r.steps) &&
    Array.isArray(r.reviewNotes)
  );
}

export async function getServerAdminRecipe(
  id: string,
): Promise<ServerAdminFetchResult<AdminRecipeDetail>> {
  if (!isRecipeIdCandidate(id)) {
    return { status: 'not_found' };
  }
  return fetchServerAdminJson<AdminRecipeDetail>(
    `/api/admin/recipes/${encodeURIComponent(id)}`,
    isValidAdminRecipeDetail,
  );
}
