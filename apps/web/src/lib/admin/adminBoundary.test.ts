import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockHeaders = vi.fn();
const mockCookies = vi.fn();

vi.mock('next/headers', () => ({
  headers: () => mockHeaders(),
  cookies: () => mockCookies(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin',
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  forbidden: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;403');
  },
}));

vi.mock('next/font/google', () => ({
  Be_Vietnam_Pro: () => ({ variable: 'font-body-var' }),
  JetBrains_Mono: () => ({ variable: 'font-mono-var' }),
}));

import AdminForbiddenPage from '@/app/admin/forbidden';
import AdminLoginPage from '@/app/admin/login/page';
import AdminProtectedLayout from '@/app/admin/(protected)/layout';
import * as serverAuth from '@/lib/admin/serverAuth';
import { ADMIN_PATH_HEADER } from '@/proxy';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getServerAdminSession server status classification', () => {
  it('maps 200 ROLE_ADMIN, 200 non-admin, 403, 401, 5xx, and network error accurately', async () => {
    vi.stubEnv('API_BASE_URL', 'http://127.0.0.1:8080');
    mockCookies.mockResolvedValue({
      getAll: () => [{ name: 'JSESSIONID', value: 'sess-123' }],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ username: 'po-owner', roles: ['ROLE_ADMIN'] }), {
          status: 200,
        }),
      ),
    );
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ username: 'guest', roles: ['ROLE_USER'] }), {
          status: 200,
        }),
      ),
    );
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'forbidden',
      username: 'guest',
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'forbidden',
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'unauthenticated',
      hadSessionCookie: true,
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'error',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    await expect(serverAuth.getServerAdminSession()).resolves.toEqual({
      status: 'error',
    });
  });
});

describe('AdminProtectedLayout, AdminForbiddenPage, and AdminLoginPage boundaries', () => {
  it('redirects unauthenticated requests with safe next and expired=1 flag', async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ [ADMIN_PATH_HEADER]: '/admin/recipes?status=draft' }),
    );
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'unauthenticated',
      hadSessionCookie: true,
    });

    await expect(
      AdminProtectedLayout({ children: createElement('div', null, 'inner') }),
    ).rejects.toThrow(
      'NEXT_REDIRECT:/admin/login?next=%2Fadmin%2Frecipes%3Fstatus%3Ddraft&expired=1',
    );
  });

  it('triggers Next.js forbidden() (403) on forbidden session in layout and login page', async () => {
    mockHeaders.mockResolvedValue(new Headers({ [ADMIN_PATH_HEADER]: '/admin' }));
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'forbidden',
      username: 'guest@whattocook.vn',
    });

    await expect(
      AdminProtectedLayout({ children: createElement('div', null, 'inner') }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;403');

    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'forbidden',
      username: 'guest@whattocook.vn',
    });
    await expect(
      AdminLoginPage({ searchParams: Promise.resolve({ next: '/admin' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;403');
  });

  it('throws on upstream session error in AdminProtectedLayout so error.tsx returns 5xx', async () => {
    mockHeaders.mockResolvedValue(new Headers({ [ADMIN_PATH_HEADER]: '/admin' }));
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'error',
    });

    await expect(
      AdminProtectedLayout({ children: createElement('div', null, 'inner') }),
    ).rejects.toThrow('ADMIN_SESSION_UPSTREAM_ERROR');
  });

  it('renders AdminShell when authenticated and AdminForbiddenPage with shared ErrorPageTemplate', async () => {
    mockHeaders.mockResolvedValue(new Headers({ [ADMIN_PATH_HEADER]: '/admin' }));
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });

    const shellEl = await AdminProtectedLayout({
      children: createElement('div', null, 'protected-content'),
    });
    const shellHtml = renderToStaticMarkup(shellEl);
    expect(shellHtml).toContain('po-owner');
    expect(shellHtml).toContain('protected-content');

    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'forbidden',
      username: 'guest@whattocook.vn',
    });
    const forbiddenHtml = renderToStaticMarkup(await AdminForbiddenPage());
    expect(forbiddenHtml).toContain('data-error-template="true"');
    expect(forbiddenHtml).toContain('data-error-kind="403"');
    expect(forbiddenHtml).toContain('guest@whattocook.vn');
    expect(forbiddenHtml).toContain('Không có quyền quản trị');
  });

  it('redirects authenticated login visits to safeNext without redirect loop and keeps login available on upstream error', async () => {
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });

    await expect(
      AdminLoginPage({ searchParams: Promise.resolve({ next: '/admin/login' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/admin');

    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValueOnce({
      status: 'error',
    });
    const loginErrHtml = renderToStaticMarkup(
      await AdminLoginPage({ searchParams: Promise.resolve({ next: '/admin' }) }),
    );
    expect(loginErrHtml).toContain('Đăng nhập quản trị');
    expect(loginErrHtml).toContain('Không kết nối được máy chủ quản trị');
  });
});
