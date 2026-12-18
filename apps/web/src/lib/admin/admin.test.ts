import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/font/google', () => ({
  Space_Grotesk: () => ({ variable: 'font-display-var' }),
  Be_Vietnam_Pro: () => ({ variable: 'font-body-var' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

import { metadata as adminLayoutMetadata } from '@/app/admin/layout';
import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import { AdminLoginForm } from '@/components/admin/AdminLoginForm';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { AdminShell } from '@/components/admin/AdminShell';
import {
  AdminApiError,
  adminFetch,
  loginAdmin,
  logoutAdmin,
  logoutAndClearAdminDrafts,
  readCsrfCookie,
  subscribeAdminSessionExpired,
} from '@/lib/admin/clientAuth';
import {
  ADMIN_DRAFT_STORAGE_PREFIX,
  clearAdminDraft,
  clearAllAdminDrafts,
  hasAnyAdminDraft,
  readAdminDraft,
  readRawAdminDraft,
  resetAdminDraftStoreForTests,
  writeAdminDraft,
} from '@/lib/admin/draftStore';
import { buildAdminLoginHref, sanitizeAdminNextPath } from '@/lib/admin/navigation';
import { ADMIN_PATH_HEADER, proxy } from '@/proxy';

describe('sanitizeAdminNextPath (SEC-46)', () => {
  it('accepts valid single-slash internal paths and preserves query/hash', () => {
    expect(sanitizeAdminNextPath('/admin')).toBe('/admin');
    expect(sanitizeAdminNextPath('/admin/recipes?status=draft#form')).toBe(
      '/admin/recipes?status=draft#form',
    );
    expect(sanitizeAdminNextPath('/vi')).toBe('/vi');
  });

  it('rejects external origins, protocol-relative, backslash, javascript: and encoded variants', () => {
    const maliciousInputs: Array<string | string[] | null | undefined> = [
      undefined,
      null,
      '',
      '   ',
      ' /admin',
      '/admin ',
      ['/admin'],
      '//evil.com',
      '///evil.com',
      '/\\evil.com',
      '/admin\\evil.com',
      'https://evil.com',
      'http://evil.com/admin',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '%2f%2fevil.com',
      '/%2fevil.com',
      '/%2Fevil.com',
      '/%5cevil.com',
      '/%5Cevil.com',
      '/%252fevil.com',
      '/%255cevil.com',
      '/%25252fevil.com',
      '%6a%61%76%61%73%63%72%69%70%74:alert(1)',
      '/%09/evil.com',
      '/%0a/evil.com',
      '/%0d/evil.com',
      '/%E0%A4%A',
      '/admin/login',
      '/admin/login?next=/admin',
      '/%61dmin/login',
      `/${'a'.repeat(600)}`,
    ];

    for (const input of maliciousInputs) {
      expect(sanitizeAdminNextPath(input), `input=${String(input)}`).toBe('/admin');
    }
  });

  it('builds safe login redirect hrefs', () => {
    expect(buildAdminLoginHref('/admin/recipes?page=2')).toBe(
      '/admin/login?next=%2Fadmin%2Frecipes%3Fpage%3D2',
    );
    expect(buildAdminLoginHref('/admin/recipes?page=2', true)).toBe(
      '/admin/login?next=%2Fadmin%2Frecipes%3Fpage%3D2&expired=1',
    );
    expect(buildAdminLoginHref('//evil.com')).toBe('/admin/login?next=%2Fadmin');
  });
});

describe('draftStore sessionStorage & quota fallback', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    resetAdminDraftStoreForTests();
  });

  afterEach(() => {
    resetAdminDraftStoreForTests();
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it('persists and restores draft values in sessionStorage and clears cleanly', () => {
    const map = new Map<string, string>();
    const fakeSessionStorage: Storage = {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
      removeItem: (k: string) => {
        map.delete(k);
      },
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: fakeSessionStorage },
      configurable: true,
      writable: true,
    });

    expect(hasAnyAdminDraft()).toBe(false);
    writeAdminDraft('recipe-edit', { recipeTitle: 'Phở bò', editorialNote: 'Kiểm định lượng' });
    expect(map.get(`${ADMIN_DRAFT_STORAGE_PREFIX}recipe-edit`)).toContain('Phở bò');
    expect(hasAnyAdminDraft()).toBe(true);
    expect(readAdminDraft('recipe-edit', { recipeTitle: '', editorialNote: '' })).toEqual({
      recipeTitle: 'Phở bò',
      editorialNote: 'Kiểm định lượng',
    });

    clearAdminDraft('recipe-edit');
    expect(hasAnyAdminDraft()).toBe(false);
    expect(readAdminDraft('recipe-edit', { recipeTitle: '', editorialNote: '' })).toEqual({
      recipeTitle: '',
      editorialNote: '',
    });
  });

  it('preserves draft in memory when sessionStorage throws QuotaExceededError', () => {
    const throwingStorage = {
      get length() {
        return 0;
      },
      clear: () => {},
      getItem: () => {
        throw new Error('SecurityError');
      },
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    } as unknown as Storage;
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: throwingStorage },
      configurable: true,
      writable: true,
    });

    writeAdminDraft('quota-test', { recipeTitle: 'Canh chua', editorialNote: 'Giữ nháp' });
    expect(hasAnyAdminDraft()).toBe(true);
    expect(readAdminDraft('quota-test', { recipeTitle: '', editorialNote: '' })).toEqual({
      recipeTitle: 'Canh chua',
      editorialNote: 'Giữ nháp',
    });
  });

  it('prefers newest in-memory edit over stale sessionStorage value when setItem or removeItem fails', () => {
    const map = new Map<string, string>();
    let failWrites = false;
    const partialQuotaStorage: Storage = {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k: string) => map.get(k) ?? null,
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
      removeItem: (k: string) => {
        if (failWrites) throw new Error('SecurityError');
        map.delete(k);
      },
      setItem: (k: string, v: string) => {
        if (failWrites) throw new Error('QuotaExceededError');
        map.set(k, v);
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { sessionStorage: partialQuotaStorage },
      configurable: true,
      writable: true,
    });

    writeAdminDraft('recipe', { title: 'original' });
    expect(readAdminDraft('recipe', { title: '' })).toEqual({ title: 'original' });

    failWrites = true;
    writeAdminDraft('recipe', { title: 'latest unsaved edit' });
    expect(readAdminDraft('recipe', { title: '' })).toEqual({ title: 'latest unsaved edit' });
    expect(readRawAdminDraft('recipe')).toBe(JSON.stringify({ title: 'latest unsaved edit' }));
    expect(hasAnyAdminDraft()).toBe(true);

    // Clearing even when removeItem fails must not fall back to stale 'original'
    clearAdminDraft('recipe');
    expect(readRawAdminDraft('recipe')).toBeNull();
    expect(readAdminDraft('recipe', { title: 'fallback' })).toEqual({ title: 'fallback' });
    expect(hasAnyAdminDraft()).toBe(false);

    // Same for clearAllAdminDrafts when removeItem fails
    writeAdminDraft('recipe', { title: 'second edit' });
    expect(hasAnyAdminDraft()).toBe(true);
    clearAllAdminDrafts();
    expect(readRawAdminDraft('recipe')).toBeNull();
    expect(hasAnyAdminDraft()).toBe(false);
  });
});

describe('clientAuth CSRF & session-expired notification', () => {
  it('attaches X-XSRF-TOKEN on login, logout, and mutating adminFetch, and notifies on 401', async () => {
    expect(readCsrfCookie('foo=1; XSRF-TOKEN=tok%2B123; bar=2')).toBe('tok+123');

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === '/api/auth/csrf') {
        return new Response(
          JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'csrf-token-abc' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/auth/login') {
        return new Response(
          JSON.stringify({ username: 'admin', roles: ['ROLE_ADMIN'] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/admin/ping') {
        return new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'Unauthorized',
            status: 401,
            detail: 'Phiên đăng nhập đã hết hạn.',
            code: 'UNAUTHORIZED',
          }),
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (url === '/api/auth/logout') {
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const user = await loginAdmin('admin', 'p'.repeat(16), fakeFetch);
    expect(user).toEqual({ username: 'admin', roles: ['ROLE_ADMIN'] });
    const loginCall = calls.find((c) => c.url === '/api/auth/login');
    expect((loginCall?.init?.headers as Record<string, string>)['X-XSRF-TOKEN']).toBe(
      'csrf-token-abc',
    );

    let expiredNotified = 0;
    const unsubscribe = subscribeAdminSessionExpired(() => {
      expiredNotified += 1;
    });
    await expect(
      adminFetch('/api/admin/ping', { method: 'POST', fetchImpl: fakeFetch }),
    ).rejects.toBeInstanceOf(AdminApiError);
    expect(expiredNotified).toBe(1);
    unsubscribe();

    await logoutAdmin(fakeFetch);
    const logoutCall = calls.find((c) => c.url === '/api/auth/logout');
    expect((logoutCall?.init?.headers as Record<string, string>)['X-XSRF-TOKEN']).toBe(
      'csrf-token-abc',
    );
  });

  it('preserves drafts when logout fails (network/403/5xx) and clears only on confirmed 204 or 401', async () => {
    resetAdminDraftStoreForTests();
    writeAdminDraft('qa', { title: 'kept draft' });

    const failingFetch403 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 't1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ code: 'FORBIDDEN', detail: 'CSRF invalid' }), {
        status: 403,
        headers: { 'Content-Type': 'application/problem+json' },
      });
    }) as unknown as typeof fetch;

    await expect(logoutAndClearAdminDrafts(failingFetch403)).rejects.toBeInstanceOf(AdminApiError);
    expect(readAdminDraft('qa', { title: '' })).toEqual({ title: 'kept draft' });

    const failingNetwork = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 't1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error('Failed to fetch');
    }) as unknown as typeof fetch;

    await expect(logoutAndClearAdminDrafts(failingNetwork)).rejects.toThrow('Failed to fetch');
    expect(readAdminDraft('qa', { title: '' })).toEqual({ title: 'kept draft' });

    const expired401Fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 't1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 401 });
    }) as unknown as typeof fetch;

    await logoutAndClearAdminDrafts(expired401Fetch);
    expect(hasAnyAdminDraft()).toBe(false);
  });
});

describe('admin proxy.ts, noindex metadata, and UI components', () => {
  it('strips spoofed x-wtc-admin-path header and sets noindex on /admin/**', () => {
    const req = new NextRequest('http://localhost:3000/admin?draft=1', {
      headers: { [ADMIN_PATH_HEADER]: '//evil.com' },
    });
    const res = proxy(req);
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(res.headers.get('x-middleware-override-headers')).toContain(ADMIN_PATH_HEADER);
    expect(res.headers.get(`x-middleware-request-${ADMIN_PATH_HEADER}`)).toBe('/admin?draft=1');
    expect(adminLayoutMetadata.robots).toEqual({ index: false, follow: false });
  });

  it('renders login, forbidden (403), and admin shell with logout button cleanly', () => {
    const loginHtml = renderToStaticMarkup(
      createElement(AdminLoginForm, { nextPath: '/admin', initialExpired: true }),
    );
    expect(loginHtml).toContain('Đăng nhập quản trị');
    expect(loginHtml).toContain('Phiên quản trị đã hết hạn');

    const forbiddenHtml = renderToStaticMarkup(
      createElement(AdminForbiddenView, { username: 'member@whattocook.vn' }),
    );
    expect(forbiddenHtml).toContain('Không có quyền quản trị');
    expect(forbiddenHtml).toContain('Về trang công khai');
    expect(forbiddenHtml).toContain('Đăng nhập tài khoản khác');

    const shellHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement(AdminOverview, { username: 'po-owner' }),
      ),
    );
    expect(shellHtml).toContain('Đăng xuất');
    expect(shellHtml).toContain('po-owner');
    expect(shellHtml).toContain('Trạng thái phiên quản trị');
    expect(shellHtml).toContain('Kiểm tra phiên');
    expect(shellHtml).not.toContain('sessionStorage');
  });
});
