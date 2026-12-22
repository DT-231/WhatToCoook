import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, HEAD, OPTIONS, POST } from './route';

describe('/api/[...path] narrow same-origin proxy', () => {
  const originalFetch = globalThis.fetch;
  const originalApiBaseUrl = process.env.API_BASE_URL;
  const originalWebOrigin = process.env.WEB_ORIGIN;

  beforeEach(() => {
    process.env.API_BASE_URL = 'http://127.0.0.1:18080';
    process.env.WEB_ORIGIN = 'http://localhost:3000';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalApiBaseUrl === undefined) {
      delete process.env.API_BASE_URL;
    } else {
      process.env.API_BASE_URL = originalApiBaseUrl;
    }
    if (originalWebOrigin === undefined) {
      delete process.env.WEB_ORIGIN;
    } else {
      process.env.WEB_ORIGIN = originalWebOrigin;
    }
  });

  it('forwards /api/auth/* and /api/admin/* with cookies, CSRF, Set-Cookie, and strips X-Forwarded-*', async () => {
    let capturedUrl = '';
    let capturedHeaders = new Headers();
    let capturedBody = '';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      capturedBody = init?.body ? Buffer.from(init.body as ArrayBuffer).toString('utf8') : '';

      const resHeaders = new Headers({
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      });
      resHeaders.append('Set-Cookie', 'JSESSIONID=sess-new; Path=/; HttpOnly; SameSite=Lax');
      resHeaders.append('Set-Cookie', 'XSRF-TOKEN=xsrf-new; Path=/; SameSite=Lax');
      return new Response(JSON.stringify({ username: 'admin', roles: ['ROLE_ADMIN'] }), {
        status: 200,
        headers: resHeaders,
      });
    }) as unknown as typeof fetch;

    const req = new NextRequest('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        cookie: 'XSRF-TOKEN=xsrf-123; JSESSIONID=sess-old',
        'x-xsrf-token': 'xsrf-123',
        'content-type': 'application/json',
        'x-forwarded-for': '1.2.3.4',
        forwarded: 'for=1.2.3.4;host=evil.com',
        'x-real-ip': '1.2.3.4',
        purpose: 'prefetch',
        'sec-purpose': 'prefetch',
        'x-moz': 'prefetch',
        'next-router-prefetch': '1',
        'x-nextjs-data': '1',
      },
      body: JSON.stringify({ username: 'admin', password: 'p'.repeat(16) }),
    });

    const res = await POST(req, { params: Promise.resolve({ path: ['auth', 'login'] }) });

    expect(res.status).toBe(200);
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/auth/login');
    expect(capturedHeaders.get('cookie')).toBe('XSRF-TOKEN=xsrf-123; JSESSIONID=sess-old');
    expect(capturedHeaders.get('x-xsrf-token')).toBe('xsrf-123');
    expect(capturedHeaders.get('x-forwarded-for')).toBeNull();
    expect(capturedHeaders.get('forwarded')).toBeNull();
    expect(capturedHeaders.get('x-real-ip')).toBeNull();
    expect(capturedHeaders.get('host')).toBeNull();
    expect(capturedHeaders.get('purpose')).toBeNull();
    expect(capturedHeaders.get('sec-purpose')).toBeNull();
    expect(capturedHeaders.get('x-moz')).toBeNull();
    expect(capturedHeaders.get('next-router-prefetch')).toBeNull();
    expect(capturedHeaders.get('x-nextjs-data')).toBeNull();
    expect(capturedBody).toContain('"username":"admin"');

    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.getSetCookie()).toEqual([
      'JSESSIONID=sess-new; Path=/; HttpOnly; SameSite=Lax',
      'XSRF-TOKEN=xsrf-new; Path=/; SameSite=Lax',
    ]);
  });

  it('rejects forged Host header, cross-origin writes, //evil.com, traversal, and non-admin paths without calling upstream', async () => {
    const spyFetch = vi.fn();
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    // 1. Forged Host header (mismatched with URL or external host) -> 400
    const forgedHostMismatch = new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { host: 'evil.com' },
    });
    const resHost1 = await GET(forgedHostMismatch, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(resHost1.status).toBe(400);

    const forgedHostUrl = new NextRequest('http://evil.com/api/auth/me', {
      headers: { host: 'evil.com' },
    });
    const resHost2 = await GET(forgedHostUrl, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(resHost2.status).toBe(400);

    const forgedForwardedHost = new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { host: 'localhost:3000', 'x-forwarded-host': 'evil.com' },
    });
    const resHost3 = await GET(forgedForwardedHost, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(resHost3.status).toBe(400);

    // 2. Path //evil.com, encoded slashes/backslashes, or .. traversal -> 400/404
    const doubleSlashReq = {
      method: 'GET',
      url: 'http://localhost:3000/api//evil.com',
      headers: new Headers({ host: 'localhost:3000' }),
    } as unknown as NextRequest;
    const resDoubleSlash = await GET(doubleSlashReq, {
      params: Promise.resolve({ path: ['evil.com'] }),
    });
    expect(resDoubleSlash.status).toBe(400);

    const encodedSlashReq = new NextRequest('http://localhost:3000/api/auth/%2fevil.com', {
      headers: { host: 'localhost:3000' },
    });
    const resEncodedSlash = await GET(encodedSlashReq, {
      params: Promise.resolve({ path: ['auth', '/evil.com'] }),
    });
    expect(resEncodedSlash.status).toBe(400);

    const dotDotReq = new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { host: 'localhost:3000' },
    });
    const resDotDot = await GET(dotDotReq, {
      params: Promise.resolve({ path: ['auth', '..'] }),
    });
    expect(resDotDot.status).toBe(400);

    // 3. Disallowed prefix (/api/public/* or /api/actuator/*) -> 404
    const publicPathReq = new NextRequest('http://localhost:3000/api/public/catalog', {
      headers: { host: 'localhost:3000' },
    });
    const resPublic = await GET(publicPathReq, {
      params: Promise.resolve({ path: ['public', 'catalog'] }),
    });
    expect(resPublic.status).toBe(404);

    // 4. Cross-origin POST -> 403
    const crossOriginPost = new NextRequest('http://localhost:3000/api/auth/logout', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'https://evil.com',
      },
    });
    const resCrossOrigin = await POST(crossOriginPost, {
      params: Promise.resolve({ path: ['auth', 'logout'] }),
    });
    expect(resCrossOrigin.status).toBe(403);

    // 5. Disallowed methods (OPTIONS / HEAD) -> 405
    const optionsReq = new NextRequest('http://localhost:3000/api/auth/me', {
      method: 'OPTIONS',
      headers: { host: 'localhost:3000' },
    });
    const resOptions = await OPTIONS(optionsReq, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(resOptions.status).toBe(405);

    const headReq = new NextRequest('http://localhost:3000/api/auth/me', {
      method: 'HEAD',
      headers: { host: 'localhost:3000' },
    });
    const resHead = await HEAD(headReq, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(resHead.status).toBe(405);

    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('forwards valid encoded segments (%20 and %25) while rejecting raw unencoded space', async () => {
    const capturedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response('{}', { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
    }) as unknown as typeof fetch;

    const encodedSpaceReq = new NextRequest('http://localhost:3000/api/admin/a%20b', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    const resSpace = await POST(encodedSpaceReq, {
      params: Promise.resolve({ path: ['admin', 'a b'] }),
    });
    expect(resSpace.status).toBe(403);

    const encodedPctReq = new NextRequest('http://localhost:3000/api/admin/a%25b', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    const resPct = await POST(encodedPctReq, {
      params: Promise.resolve({ path: ['admin', 'a%b'] }),
    });
    expect(resPct.status).toBe(403);

    expect(capturedUrls).toEqual([
      'http://127.0.0.1:18080/api/admin/a%20b',
      'http://127.0.0.1:18080/api/admin/a%25b',
    ]);

    const rawSpaceReq = {
      method: 'GET',
      url: 'http://localhost:3000/api/admin/a b',
      headers: new Headers({ host: 'localhost:3000' }),
    } as unknown as NextRequest;
    const resRawSpace = await GET(rawSpaceReq, {
      params: Promise.resolve({ path: ['admin', 'a b'] }),
    });
    expect(resRawSpace.status).toBe(400);
  });

  it('returns safe 502 ProblemDetail without leaking internal upstream URL when backend is down or redirects', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:18080');
    }) as unknown as typeof fetch;

    const req = new NextRequest('http://localhost:3000/api/admin/ping', {
      method: 'DELETE',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    const res = await DELETE(req, { params: Promise.resolve({ path: ['admin', 'ping'] }) });
    expect(res.status).toBe(502);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('18080');
    expect(bodyText).not.toContain('ECONNREFUSED');
    expect(JSON.parse(bodyText).code).toBe('UPSTREAM_UNAVAILABLE');

    globalThis.fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.com/phish' },
        }),
    ) as unknown as typeof fetch;
    const getReq = new NextRequest('http://localhost:3000/api/auth/me', {
      headers: { host: 'localhost:3000' },
    });
    const redirectBlocked = await GET(getReq, {
      params: Promise.resolve({ path: ['auth', 'me'] }),
    });
    expect(redirectBlocked.status).toBe(502);
    expect(redirectBlocked.headers.get('location')).toBeNull();
  });

  it('proxies exact POST /api/public/events/view same-origin with cookie/CSRF/UA while blocking arbitrary /api/public/* and GET view', async () => {
    let capturedUrl = '';
    let capturedHeaders = new Headers();
    let capturedBody = '';
    const spyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      capturedBody = init?.body ? Buffer.from(init.body as ArrayBuffer).toString('utf8') : '';
      return new Response(null, { status: 204 });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    const validViewReq = new NextRequest('http://localhost:3000/api/public/events/view', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: 'JSESSIONID=adm-1; XSRF-TOKEN=xsrf-1',
        'x-xsrf-token': 'xsrf-1',
        'user-agent': 'Mozilla/5.0 Chrome/120',
        'x-forwarded-for': '1.2.3.4',
      },
      body: JSON.stringify({ recipeId: 'pho-bo', sessionId: 'sess-uuid-1234' }),
    });
    const resOk = await POST(validViewReq, {
      params: Promise.resolve({ path: ['public', 'events', 'view'] }),
    });
    expect(resOk.status).toBe(204);
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/public/events/view');
    expect(capturedHeaders.get('cookie')).toBe('JSESSIONID=adm-1; XSRF-TOKEN=xsrf-1');
    expect(capturedHeaders.get('x-xsrf-token')).toBe('xsrf-1');
    expect(capturedHeaders.get('user-agent')).toBe('Mozilla/5.0 Chrome/120');
    expect(capturedHeaders.get('x-forwarded-for')).toBeNull();
    expect(capturedBody).toContain('"recipeId":"pho-bo"');

    // Cross-origin POST /api/public/events/view -> 403 without hitting upstream
    spyFetch.mockClear();
    const crossOriginView = new NextRequest('http://localhost:3000/api/public/events/view', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ recipeId: 'pho-bo', sessionId: 'sess-uuid-1234' }),
    });
    const resCross = await POST(crossOriginView, {
      params: Promise.resolve({ path: ['public', 'events', 'view'] }),
    });
    expect(resCross.status).toBe(403);

    // Wrong method / extra path / arbitrary public routes -> 404 without hitting upstream
    const getView = new NextRequest('http://localhost:3000/api/public/events/view', {
      method: 'GET',
      headers: { host: 'localhost:3000' },
    });
    expect(
      (await GET(getView, { params: Promise.resolve({ path: ['public', 'events', 'view'] }) }))
        .status,
    ).toBe(404);

    const extraSeg = new NextRequest('http://localhost:3000/api/public/events/view/extra', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    expect(
      (
        await POST(extraSeg, {
          params: Promise.resolve({ path: ['public', 'events', 'view', 'extra'] }),
        })
      ).status,
    ).toBe(404);

    const arbitraryPublicGet = new NextRequest('http://localhost:3000/api/public/recipes', {
      method: 'GET',
      headers: { host: 'localhost:3000' },
    });
    expect(
      (await GET(arbitraryPublicGet, { params: Promise.resolve({ path: ['public', 'recipes'] }) }))
        .status,
    ).toBe(404);

    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('forwards narrow prefetch headers only for exact POST /api/public/events/view and strips them on /api/admin/*', async () => {
    let capturedHeaders = new Headers();
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = new Headers(init?.headers);
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    const prefetchViewReq = new NextRequest('http://localhost:3000/api/public/events/view', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        purpose: 'prefetch',
        'sec-purpose': 'prefetch;prerender',
        'x-moz': 'prefetch',
        'next-router-prefetch': '1',
        'x-nextjs-data': '1',
        'x-forwarded-for': '9.9.9.9',
      },
      body: JSON.stringify({ recipeId: 'pho-bo', sessionId: 'sess-uuid-1234' }),
    });
    const viewRes = await POST(prefetchViewReq, {
      params: Promise.resolve({ path: ['public', 'events', 'view'] }),
    });
    expect(viewRes.status).toBe(204);
    expect(capturedHeaders.get('purpose')).toBe('prefetch');
    expect(capturedHeaders.get('sec-purpose')).toBe('prefetch;prerender');
    expect(capturedHeaders.get('x-moz')).toBe('prefetch');
    expect(capturedHeaders.get('next-router-prefetch')).toBe('1');
    expect(capturedHeaders.get('x-nextjs-data')).toBe('1');
    expect(capturedHeaders.get('x-forwarded-for')).toBeNull();

    const adminReq = new NextRequest('http://localhost:3000/api/admin/analytics/recipes', {
      method: 'GET',
      headers: {
        host: 'localhost:3000',
        purpose: 'prefetch',
        'sec-purpose': 'prefetch',
        'x-moz': 'prefetch',
        'next-router-prefetch': '1',
        'x-nextjs-data': '1',
      },
    });
    await GET(adminReq, { params: Promise.resolve({ path: ['admin', 'analytics', 'recipes'] }) });
    expect(capturedHeaders.get('purpose')).toBeNull();
    expect(capturedHeaders.get('sec-purpose')).toBeNull();
    expect(capturedHeaders.get('x-moz')).toBeNull();
    expect(capturedHeaders.get('next-router-prefetch')).toBeNull();
    expect(capturedHeaders.get('x-nextjs-data')).toBeNull();
  });

  it('proxies exact /api/member/* endpoints with member-only cookie/CSRF isolation and no-referrer support', async () => {
    let capturedUrl = '';
    let capturedHeaders = new Headers();
    const spyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      const resHeaders = new Headers({
        'Content-Type': 'application/json',
        'Referrer-Policy': 'no-referrer',
      });
      resHeaders.append('Set-Cookie', 'WTC_MEMBER_SESSION=m-sess-1; Path=/; HttpOnly; SameSite=Lax');
      resHeaders.append('Set-Cookie', 'JSESSIONID=leaked-admin; Path=/; HttpOnly');
      return new Response(JSON.stringify({ authenticated: true }), {
        status: 200,
        headers: resHeaders,
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    // POST /api/member/verification/confirm từ trang no-referrer (có Origin cùng origin, KHÔNG có Referer)
    const confirmReq = new NextRequest('http://localhost:3000/api/member/verification/confirm', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: 'JSESSIONID=admin-1; XSRF-TOKEN=admin-xsrf; WTC_MEMBER_XSRF=m-xsrf; WTC_MEMBER_SESSION=m-old',
        'x-member-xsrf-token': 'm-xsrf',
        'x-xsrf-token': 'admin-xsrf',
        'x-forwarded-for': '1.2.3.4',
      },
      body: JSON.stringify({ token: 'tok', password: 'p'.repeat(16) }),
    });
    const confirmRes = await POST(confirmReq, {
      params: Promise.resolve({ path: ['member', 'verification', 'confirm'] }),
    });

    expect(confirmRes.status).toBe(200);
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/member/verification/confirm');
    expect(capturedHeaders.get('x-member-xsrf-token')).toBe('m-xsrf');
    expect(capturedHeaders.get('x-xsrf-token')).toBeNull();
    expect(capturedHeaders.get('cookie')).toBe('WTC_MEMBER_XSRF=m-xsrf; WTC_MEMBER_SESSION=m-old');
    expect(capturedHeaders.get('x-forwarded-for')).toBeNull();
    expect(confirmRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(confirmRes.headers.getSetCookie()).toEqual([
      'WTC_MEMBER_SESSION=m-sess-1; Path=/; HttpOnly; SameSite=Lax',
    ]);

    // Chặn GET /api/member/verification/confirm và đường dẫn member lạ
    spyFetch.mockClear();
    const getConfirm = new NextRequest('http://localhost:3000/api/member/verification/confirm', {
      method: 'GET',
      headers: { host: 'localhost:3000' },
    });
    expect(
      (await GET(getConfirm, { params: Promise.resolve({ path: ['member', 'verification', 'confirm'] }) })).status,
    ).toBe(404);

    const unknownMember = new NextRequest('http://localhost:3000/api/member/admin-bypass', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000' },
    });
    expect(
      (await POST(unknownMember, { params: Promise.resolve({ path: ['member', 'admin-bypass'] }) })).status,
    ).toBe(404);

    expect(spyFetch).not.toHaveBeenCalled();
  });
});
