import { cookies } from 'next/headers';
import { cache } from 'react';

export type AdminUser = {
  username: string;
  roles: string[];
};

export type ServerAdminSession =
  | { status: 'authenticated'; user: AdminUser }
  | { status: 'unauthenticated'; hadSessionCookie: boolean }
  | { status: 'forbidden'; username?: string }
  | { status: 'error' };

function getApiBaseUrl(): string {
  return process.env.API_BASE_URL ?? 'http://localhost:8080';
}

export async function readServerAdminRequestContext(): Promise<{
  hadSessionCookie: boolean;
  cookieHeader: string;
  baseUrl: URL | null;
}> {
  const cookieStore = await cookies();
  const allCookies = cookieStore.getAll();
  const hadSessionCookie = allCookies.some((c) => c.name === 'JSESSIONID' && c.value.length > 0);
  const cookieHeader = allCookies.map((c) => `${c.name}=${c.value}`).join('; ');
  let baseUrl: URL | null = null;
  try {
    baseUrl = new URL(getApiBaseUrl());
  } catch {
    baseUrl = null;
  }
  return { hadSessionCookie, cookieHeader, baseUrl };
}

async function fetchServerAdminSession(): Promise<ServerAdminSession> {
  const { hadSessionCookie, cookieHeader, baseUrl } = await readServerAdminRequestContext();
  if (!baseUrl) {
    return { status: 'error' };
  }

  const targetUrl = new URL('/api/auth/me', baseUrl.origin);

  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      headers: cookieHeader
        ? { Accept: 'application/json, application/problem+json', Cookie: cookieHeader }
        : { Accept: 'application/json, application/problem+json' },
    });

    if (res.status === 200) {
      const data = (await res.json().catch(() => null)) as Partial<AdminUser> | null;
      const username = typeof data?.username === 'string' ? data.username : '';
      const roles = Array.isArray(data?.roles)
        ? data.roles.filter((r): r is string => typeof r === 'string')
        : [];
      if (!username) {
        return { status: 'unauthenticated', hadSessionCookie };
      }
      if (!roles.includes('ROLE_ADMIN')) {
        return { status: 'forbidden', username };
      }
      return { status: 'authenticated', user: { username, roles } };
    }

    if (res.status === 401) {
      return { status: 'unauthenticated', hadSessionCookie };
    }
    if (res.status === 403) {
      return { status: 'forbidden' };
    }
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

const getCachedServerAdminSession = cache(fetchServerAdminSession);

export async function getServerAdminSession(): Promise<ServerAdminSession> {
  return getCachedServerAdminSession();
}
