import { cookies } from 'next/headers';
import { cache } from 'react';
import type { MemberProfile } from './types';

export const MEMBER_SESSION_COOKIE_NAME = 'WTC_MEMBER_SESSION';

export type ServerMemberSession =
  | { status: 'authenticated'; member: MemberProfile }
  | { status: 'unauthenticated'; hadSessionCookie: boolean }
  | { status: 'forbidden' }
  | { status: 'error' };

function getApiBaseUrl(): string {
  return process.env.API_BASE_URL ?? 'http://localhost:8080';
}

export async function readServerMemberSessionContext(): Promise<{
  hadSessionCookie: boolean;
  memberCookieHeader: string | null;
  baseUrl: URL | null;
}> {
  const cookieStore = await cookies();
  const memberCookie = cookieStore.get(MEMBER_SESSION_COOKIE_NAME);
  const hasCookie = Boolean(memberCookie && memberCookie.value.length > 0);
  let baseUrl: URL | null = null;
  try {
    baseUrl = new URL(getApiBaseUrl());
  } catch {
    baseUrl = null;
  }
  return {
    hadSessionCookie: hasCookie,
    // Chỉ chuyển đúng cookie phiên member, tuyệt đối không gửi JSESSIONID hoặc XSRF-TOKEN của admin.
    memberCookieHeader: hasCookie && memberCookie ? `${MEMBER_SESSION_COOKIE_NAME}=${memberCookie.value}` : null,
    baseUrl,
  };
}

async function fetchServerMemberSession(): Promise<ServerMemberSession> {
  const { hadSessionCookie, memberCookieHeader, baseUrl } = await readServerMemberSessionContext();
  if (!hadSessionCookie || !memberCookieHeader) {
    return { status: 'unauthenticated', hadSessionCookie: false };
  }
  if (!baseUrl) {
    return { status: 'error' };
  }

  const targetUrl = new URL('/api/member/me', baseUrl.origin);
  try {
    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'manual',
      headers: {
        Accept: 'application/json, application/problem+json',
        Cookie: memberCookieHeader,
      },
    });
    if (res.status === 200) {
      const data = (await res.json().catch(() => null)) as Partial<MemberProfile> | null;
      if (
        typeof data?.email === 'string' &&
        data.email.length > 0 &&
        typeof data?.displayName === 'string' &&
        data.displayName.length > 0
      ) {
        return {
          status: 'authenticated',
          member: { email: data.email, displayName: data.displayName },
        };
      }
      return { status: 'unauthenticated', hadSessionCookie: true };
    }
    if (res.status === 401) {
      return { status: 'unauthenticated', hadSessionCookie: true };
    }
    if (res.status === 403) {
      return { status: 'forbidden' };
    }
    return { status: 'error' };
  } catch {
    return { status: 'error' };
  }
}

const getCachedServerMemberSession = cache(fetchServerMemberSession);

export async function getServerMemberSession(): Promise<ServerMemberSession> {
  return getCachedServerMemberSession();
}
