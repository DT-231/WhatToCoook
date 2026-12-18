import { cookies } from 'next/headers';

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

export async function getServerAdminSession(): Promise<ServerAdminSession> {
  const cookieStore = await cookies();
  const allCookies = cookieStore.getAll();
  const hadSessionCookie = allCookies.some((c) => c.name === 'JSESSIONID' && c.value.length > 0);
  const cookieHeader = allCookies.map((c) => `${c.name}=${c.value}`).join('; ');

  let targetUrl: URL;
  try {
    const base = new URL(getApiBaseUrl());
    targetUrl = new URL('/api/auth/me', base.origin);
  } catch {
    return { status: 'error' };
  }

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
