import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/font/google', () => ({
  Be_Vietnam_Pro: () => ({ variable: 'font-body-var' }),
  JetBrains_Mono: () => ({ variable: 'font-mono-var' }),
}));

let mockPathname = '/admin';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => mockPathname,
}));

import { metadata as adminLayoutMetadata } from '@/app/admin/layout';
import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import { AdminLoginForm } from '@/components/admin/AdminLoginForm';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { AdminShell, requestGuardedAdminLogout } from '@/components/admin/AdminShell';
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
import { installUnsavedPopStateGuard, readHistoryIndex } from '@/lib/admin/unsavedChanges';
import { ADMIN_PATH_HEADER, RAW_API_QUERY_HEADER, proxy } from '@/proxy';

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

  it('recognizes T15 PersistedRecipeDraft create envelope with null baseVersion/baseUpdatedAt', () => {
    writeAdminDraft('recipe:new', {
      form: {
        id: '',
        title: 'Canh trứng mới',
        language: 'vi',
        cuisineId: '',
        servings: '',
        sourceTitle: '',
        sourceUrl: '',
        sourceAccessedOn: '',
        reviewNotesText: '',
        ingredients: [],
        steps: [],
      },
      baseVersion: null,
      baseUpdatedAt: null,
    });
    expect(hasAnyAdminDraft()).toBe(true);

    writeAdminDraft('recipe:new', {
      form: {
        id: '',
        title: '',
        language: '',
        cuisineId: '',
        servings: '',
        sourceTitle: '',
        sourceUrl: '',
        sourceAccessedOn: '',
        reviewNotesText: '',
        ingredients: [],
        steps: [],
      },
      baseVersion: null,
      baseUpdatedAt: null,
    });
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

  it('strips spoofed x-wtc-raw-query on /api/**, preserves raw empty separators, and strips _rsc on /admin/**', () => {
    const apiReq = new NextRequest('http://localhost:3000/api/member/posts?mine=true&&size=1', {
      headers: { [RAW_API_QUERY_HEADER]: '', [ADMIN_PATH_HEADER]: '/admin' },
    });
    const apiRes = proxy(apiReq);
    expect(apiRes.headers.get('x-middleware-override-headers')).toContain(RAW_API_QUERY_HEADER);
    expect(apiRes.headers.get(`x-middleware-request-${RAW_API_QUERY_HEADER}`)).toBe(
      '?mine=true&&size=1',
    );
    expect(apiRes.headers.get(`x-middleware-request-${ADMIN_PATH_HEADER}`)).toBeNull();

    const adminRscReq = new NextRequest('http://localhost:3000/admin/recipes?status=draft&_rsc=abc123');
    const adminRscRes = proxy(adminRscReq);
    expect(adminRscRes.headers.get(`x-middleware-request-${ADMIN_PATH_HEADER}`)).toBe(
      '/admin/recipes?status=draft',
    );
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
    expect(shellHtml).toContain('Tổng quan');
    expect(shellHtml).toContain('Đang tải số liệu');
    expect(shellHtml).toContain('Thống kê');
    expect(shellHtml).toContain('href="/admin/analytics"');
    expect(shellHtml).toContain('Hàng chờ');
    expect(shellHtml).toContain('href="/admin/review"');
    expect(shellHtml).toContain('Công thức');
    expect(shellHtml).toContain('Danh mục');
    expect(shellHtml).toContain('href="/admin/catalog"');
    expect(shellHtml).toContain('Chính sách');
    expect(shellHtml).toContain('href="/admin/policies"');
    expect(shellHtml).toContain('Lịch sử');
    expect(shellHtml).toContain('href="/admin/history"');
    expect(shellHtml).not.toContain('Sắp có');
    expect(shellHtml).not.toContain('sessionStorage');

    mockPathname = '/admin/review/canh-ca-chua-trung';
    const reviewActiveHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement('div', null, 'review-body'),
      ),
    );
    expect(reviewActiveHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/admin\/review"/);

    mockPathname = '/admin/history';
    const historyActiveHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement('div', null, 'history-body'),
      ),
    );
    expect(historyActiveHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/admin\/history"/);

    mockPathname = '/admin/catalog';
    const catalogActiveHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement('div', null, 'catalog-body'),
      ),
    );
    expect(catalogActiveHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/admin\/catalog"/);

    mockPathname = '/admin/recipes/canh-ca-chua-trung';
    const recipesActiveHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement('div', null, 'body'),
      ),
    );
    expect(recipesActiveHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/admin\/recipes"/);
    mockPathname = '/admin/policies/terms/preview';
    const policiesActiveHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        { user: { username: 'po-owner', roles: ['ROLE_ADMIN'] } } as ComponentProps<
          typeof AdminShell
        >,
        createElement('div', null, 'policies-body'),
      ),
    );
    expect(policiesActiveHtml).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/admin\/policies"/);

    mockPathname = '/admin';
  });

  it('preserves ProblemDetail errors[] on AdminApiError for field validation mapping', async () => {
    const fakeFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Bad Request',
          status: 400,
          detail: 'Dữ liệu không hợp lệ',
          code: 'VALIDATION_FAILED',
          errors: [
            { field: 'title', code: 'REQUIRED', message: 'Tên món không được để trống' },
            {
              field: 'ingredients[0].amountText',
              code: 'INVALID_QUANTITY',
              message: 'Định lượng dạng số phải lớn hơn 0',
            },
          ],
        }),
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ) as unknown as typeof fetch;

    await expect(adminFetch('/api/admin/recipes', { method: 'GET', fetchImpl: fakeFetch })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      errors: [
        { field: 'title', code: 'REQUIRED', message: 'Tên món không được để trống' },
        {
          field: 'ingredients[0].amountText',
          code: 'INVALID_QUANTITY',
          message: 'Định lượng dạng số phải lớn hơn 0',
        },
      ],
    });
  });
});

describe('installUnsavedPopStateGuard Back/Forward & Next.js history preservation', () => {
  function createFakeHistoryWindow(initialState: unknown) {
    const entries: Array<{ state: unknown; url: string }> = [
      { state: initialState, url: '/admin/recipes/canh-trung' },
    ];
    let cursor = 0;
    const captureListeners: Array<(e: PopStateEvent) => void> = [];
    const bubbleListeners: Array<(e: PopStateEvent) => void> = [];

    const dispatchPop = () => {
      let immediateStopped = false;
      const event = {
        state: entries[cursor].state,
        stopImmediatePropagation: () => {
          immediateStopped = true;
        },
      } as unknown as PopStateEvent;
      for (const fn of [...captureListeners]) {
        if (immediateStopped) break;
        fn(event);
      }
      if (!immediateStopped) {
        for (const fn of [...bubbleListeners]) {
          if (immediateStopped) break;
          fn(event);
        }
      }
    };

    const history = {
      get state() {
        return entries[cursor].state;
      },
      pushState(data: unknown, _unused: string, url?: string | URL | null) {
        entries.splice(cursor + 1);
        entries.push({ state: data, url: String(url ?? entries[cursor].url) });
        cursor = entries.length - 1;
      },
      replaceState(data: unknown, _unused: string, url?: string | URL | null) {
        entries[cursor] = { state: data, url: String(url ?? entries[cursor].url) };
      },
      back() {
        if (cursor > 0) {
          cursor -= 1;
          dispatchPop();
        }
      },
      forward() {
        if (cursor < entries.length - 1) {
          cursor += 1;
          dispatchPop();
        }
      },
    };

    const win = {
      history,
      addEventListener(type: string, listener: EventListenerOrEventListenerObject, capture?: boolean) {
        if (type !== 'popstate' || typeof listener !== 'function') return;
        if (capture) captureListeners.push(listener as (e: PopStateEvent) => void);
        else bubbleListeners.push(listener as (e: PopStateEvent) => void);
      },
      removeEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        capture?: boolean,
      ) {
        if (type !== 'popstate' || typeof listener !== 'function') return;
        const list = capture ? captureListeners : bubbleListeners;
        const idx = list.indexOf(listener as (e: PopStateEvent) => void);
        if (idx >= 0) list.splice(idx, 1);
      },
    };

    return {
      win,
      getCursor: () => cursor,
      getCurrentUrl: () => entries[cursor].url,
      dispatchPop,
    };
  }

  it('blocks both Forward and Back when dirty, restores original entry, preserves Next __NA state, and does not clobber outer wrappers', () => {
    const nextTree = ['children', 'admin'];
    const { win, getCursor, getCurrentUrl } = createFakeHistoryWindow({
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: nextTree,
    });
    const nextBubblePopstate = vi.fn();
    win.addEventListener('popstate', nextBubblePopstate as unknown as EventListener, false);

    let dirty = false;
    let pendingProceed: (() => void) | null = null;
    const uninstall = installUnsavedPopStateGuard(
      win,
      () => dirty,
      (proceed) => {
        pendingProceed = proceed;
      },
    );

    // Simulate AppRouter wrapping pushState AFTER UnsavedChangesProvider mounted
    const innerPushState = win.history.pushState;
    const outerPushState = vi.fn(function (
      this: History,
      data: unknown,
      unused: string,
      url?: string | URL | null,
    ) {
      return innerPushState.call(this, data, unused, url);
    }) as History['pushState'];
    win.history.pushState = outerPushState;

    // Initial stamp preserved Next.js state
    expect(win.history.state).toMatchObject({
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: nextTree,
    });
    expect(readHistoryIndex(win.history.state)).toBeTypeOf('number');

    // Clean navigate to preview, then clean Back to edit
    win.history.pushState(
      { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['preview'] },
      '',
      '/admin/recipes/canh-trung/preview',
    );
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung/preview');
    expect(readHistoryIndex(win.history.state)).toBeTypeOf('number');

    win.history.back();
    expect(getCursor()).toBe(0);
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung');
    expect(nextBubblePopstate).toHaveBeenCalledTimes(1);

    // Rapid dirty flip -> Forward must be blocked via history.back() and warn
    dirty = true;
    win.history.forward();
    expect(getCursor()).toBe(0);
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung');
    expect(nextBubblePopstate).toHaveBeenCalledTimes(1);
    expect(pendingProceed).not.toBeNull();

    // Confirm leave -> proceeds Forward to preview
    dirty = false;
    (pendingProceed as (() => void) | null)?.();
    pendingProceed = null;
    expect(getCursor()).toBe(1);
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung/preview');
    expect(nextBubblePopstate).toHaveBeenCalledTimes(2);

    // Dirty Back from preview -> blocked via history.forward(), then confirm goes Back
    dirty = true;
    win.history.back();
    expect(getCursor()).toBe(1);
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung/preview');
    expect(nextBubblePopstate).toHaveBeenCalledTimes(2);
    expect(pendingProceed).not.toBeNull();

    dirty = false;
    (pendingProceed as (() => void) | null)?.();
    expect(getCursor()).toBe(0);
    expect(getCurrentUrl()).toBe('/admin/recipes/canh-trung');
    expect(nextBubblePopstate).toHaveBeenCalledTimes(3);

    // Unmounting UnsavedChangesProvider must NOT overwrite AppRouter's outerPushState
    uninstall();
    expect(win.history.pushState).toBe(outerPushState);
  });
});

describe('requestGuardedAdminLogout (T15-QA-04)', () => {
  it('warns when dirty, leaves form/session/draft untouched on cancel, retains draft on failed confirm, and clears only on confirmed success', async () => {
    resetAdminDraftStoreForTests();
    writeAdminDraft('recipe:new', {
      form: { id: '', title: 'UNSAVED BEFORE LOGOUT', language: 'vi', ingredients: [], steps: [] },
      baseVersion: null,
      baseUpdatedAt: null,
    });

    let dirty = true;
    let pending: {
      proceed: () => void;
      returnFocusTo?: HTMLElement | null;
      clearDirtyOnConfirm?: boolean;
    } | null = null;
    const requestLeave = (
      proceed: () => void,
      returnFocusTo?: HTMLElement | null,
      options?: { clearDirtyOnConfirm?: boolean },
    ) => {
      if (!dirty) {
        proceed();
        return;
      }
      pending = { proceed, returnFocusTo, clearDirtyOnConfirm: options?.clearDirtyOnConfirm };
    };

    const fakeButton = { id: 'logout-btn' } as unknown as HTMLElement;
    const logoutFetchFail = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/csrf') {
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

    const events: string[] = [];
    requestGuardedAdminLogout({
      requestLeave,
      returnFocusTo: fakeButton,
      logout: () => logoutAndClearAdminDrafts(logoutFetchFail),
      onStart: () => events.push('start'),
      onSuccess: () => {
        dirty = false;
        events.push('success');
      },
      onError: (msg) => events.push(`error:${msg}`),
    });

    // 1. Dirty click asks first without calling logout API or clearing draft
    expect(pending).not.toBeNull();
    expect(pending!.returnFocusTo).toBe(fakeButton);
    expect(pending!.clearDirtyOnConfirm).toBe(false);
    expect(logoutFetchFail).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(hasAnyAdminDraft()).toBe(true);

    // Cancel leave: dismiss pending without calling proceed -> form/session/draft untouched
    pending = null;
    expect(dirty).toBe(true);
    expect(hasAnyAdminDraft()).toBe(true);

    // 2. Confirm leave when logout fails (403) -> retains dirty state and draft per T13
    requestGuardedAdminLogout({
      requestLeave,
      returnFocusTo: fakeButton,
      logout: () => logoutAndClearAdminDrafts(logoutFetchFail),
      onStart: () => events.push('start'),
      onSuccess: () => {
        dirty = false;
        events.push('success');
      },
      onError: (msg) => events.push(`error:${msg}`),
    });
    expect(pending).not.toBeNull();
    const confirmFail = pending!.proceed;
    pending = null;
    confirmFail();
    await vi.waitFor(() => expect(events).toContain('error:CSRF invalid'));
    expect(dirty).toBe(true);
    expect(hasAnyAdminDraft()).toBe(true);
    expect(events).toEqual(['start', 'error:CSRF invalid']);

    // 3. Confirm leave when logout succeeds (204) -> clears drafts and dirty state
    const logoutFetchOk = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 't1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    requestGuardedAdminLogout({
      requestLeave,
      returnFocusTo: fakeButton,
      logout: () => logoutAndClearAdminDrafts(logoutFetchOk),
      onStart: () => events.push('start2'),
      onSuccess: () => {
        dirty = false;
        events.push('success2');
      },
      onError: (msg) => events.push(`error2:${msg}`),
    });
    expect(pending).not.toBeNull();
    const confirmOk = pending!.proceed;
    pending = null;
    confirmOk();
    await vi.waitFor(() => expect(events).toContain('success2'));
    expect(dirty).toBe(false);
    expect(hasAnyAdminDraft()).toBe(false);

    // 4. Clean logout proceeds immediately without asking
    requestGuardedAdminLogout({
      requestLeave,
      returnFocusTo: fakeButton,
      logout: () => logoutAndClearAdminDrafts(logoutFetchOk),
      onStart: () => events.push('clean-start'),
      onSuccess: () => events.push('clean-success'),
      onError: (msg) => events.push(`clean-error:${msg}`),
    });
    expect(pending).toBeNull();
    await vi.waitFor(() => expect(events).toContain('clean-success'));
  });
});
