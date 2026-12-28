import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAW_API_QUERY_HEADER } from '@/proxy';
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from './route';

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

  it.each([
    ['member/posts/1/report', 'POST'], ['member/comments/1/report', 'POST'],
    ['admin/reports', 'GET'], ['admin/reports/1', 'GET'],
    ['admin/reports/1/decision', 'POST'], ['admin/posts/1/unhide', 'POST'], ['admin/comments/1/unhide', 'POST'],
  ])('restricts T39 route %s to %s', async (path, allowed) => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    for (const [method, handler] of [['GET', GET], ['POST', POST], ['PUT', PUT], ['DELETE', DELETE], ['PATCH', PATCH], ['HEAD', HEAD], ['OPTIONS', OPTIONS]] as const) {
      if (method === allowed) continue;
      const response = await handler(new NextRequest(`http://localhost:3000/api/${path}`, { method }), { params: Promise.resolve({ path: path.split('/') }) });
      expect(response.status).toBe(405); expect(response.headers.get('allow')).toBe(allowed);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each([
    ['member/posts/1/report', POST, 'POST'], ['member/comments/1/report', POST, 'POST'],
    ['admin/reports', GET, 'GET'], ['admin/reports/1', GET, 'GET'],
    ['admin/reports/1/decision', POST, 'POST'], ['admin/posts/1/unhide', POST, 'POST'], ['admin/comments/1/unhide', POST, 'POST'],
  ] as const)('forwards only exact T39 path %s and preserves authorization failure', async (path, handler, method) => {
    const upstream = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({ code: 'UNAUTHORIZED' }, { status: 401 })); globalThis.fetch = upstream;
    const response = await handler(new NextRequest(`http://localhost:3000/api/${path}`, { method, ...(method === 'POST' ? { body: '{}' } : {}) }), { params: Promise.resolve({ path: path.split('/') }) });
    expect(response.status).toBe(401); expect(String(upstream.mock.calls[0]?.[0])).toBe(`http://127.0.0.1:18080/api/${path}`);
  });
  it.each(['admin/reports/0', 'admin/reports/01', 'admin/reports/1/extra', 'admin/reports/9223372036854775808', 'member/posts/1/report/extra', 'admin/posts/1/unhide/extra'])('rejects extra report path %s', async path => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/${path}`), { params: Promise.resolve({ path: path.split('/') }) });
    expect(response.status).toBe(404); expect(upstream).not.toHaveBeenCalled();
  });
  it.each(['status=', 'status=hidden', 'type=', 'type=recipe', 'cursor=', 'size=', 'size=51', 'status=open&status=open', 'extra=1'])('rejects hostile reports query %s', async query => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/admin/reports?${query}`), { params: Promise.resolve({ path: ['admin', 'reports'] }) });
    expect(response.status).toBe(400); expect(upstream).not.toHaveBeenCalled();
  });
  it.each(['member/posts/1/report', 'member/comments/1/report', 'admin/reports/1/decision', 'admin/posts/1/unhide', 'admin/comments/1/unhide'])('bounds T39 body %s', async path => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    const response = await POST(new NextRequest(`http://localhost:3000/api/${path}`, { method: 'POST', body: 'x'.repeat(2049) }), { params: Promise.resolve({ path: path.split('/') }) });
    expect(response.status).toBe(413); expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards public comment conditional GET without credentials and preserves 304', async () => {
    const upstream = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 304, headers: { ETag: 'W/"comments"' } }));
    globalThis.fetch = upstream;
    const response = await GET(new NextRequest('http://localhost:3000/api/public/posts/1/comments/changes?since=abc', { headers: { cookie: 'WTC_MEMBER_SESSION=secret', authorization: 'secret', 'if-none-match': 'W/"comments"' } }), { params: Promise.resolve({ path: ['public', 'posts', '1', 'comments', 'changes'] }) });
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('W/"comments"');
    expect(await response.text()).toBe('');
    const headers = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(headers.has('cookie')).toBe(false);
    expect(headers.has('authorization')).toBe(false);
    expect(headers.get('if-none-match')).toBe('W/"comments"');
  });

  it.each(['size=', 'size=51', 'cursor=', 'cursor=a%2Fb', 'size=1&size=2', 'extra=1'])('rejects hostile comment query %s', async query => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/member/posts/1/comments?${query}`), { params: Promise.resolve({ path: ['member', 'posts', '1', 'comments'] }) });
    expect(response.status).toBe(400); expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['member/posts/1/comments', POST, 'POST', 8193],
    ['member/comments/1', PATCH, 'PATCH', 8193],
    ['member/posts/1/typing', POST, 'POST', 65],
  ] as const)('bounds body for %s', async (path, handler, method, bytes) => {
    const upstream = vi.fn(); globalThis.fetch = upstream;
    const response = await handler(new NextRequest(`http://localhost:3000/api/${path}`, { method, body: 'x'.repeat(bytes) }), { params: Promise.resolve({ path: path.split('/') }) });
    expect(response.status).toBe(413); expect(upstream).not.toHaveBeenCalled();
  });

  it.each([undefined, '1024'])('forwards a valid 1024-byte reaction (length %s)', async length => {
    const upstream = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({}));
    globalThis.fetch = upstream;
    const headers = new Headers({ 'content-type': 'application/json' });
    if (length !== undefined) headers.set('content-length', length);
    const body = '{"kind":"like"}'.padEnd(1024);
    const res = await PUT(new NextRequest('http://localhost:3000/api/member/posts/1/reaction', { method: 'PUT', headers, body }), { params: Promise.resolve({ path: ['member', 'posts', '1', 'reaction'] }) });
    expect(res.status).toBe(200);
    expect(Buffer.from(upstream.mock.calls[0][1]?.body as ArrayBuffer).toString()).toBe(body);
  });

  it.each([
    [1025, '1025', 413], [1025, undefined, 413],
    [2 * 1024 * 1024, '2097152', 413], [2 * 1024 * 1024, undefined, 413],
    [1025, '1', 413], [14, 'garbage', 400], [14, '-1', 400],
    [14, '1.5', 400], [14, '1e3', 400], [14, '1, 1', 400],
  ])('rejects reaction size %s / length %s with %s', async (size, length, status) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    const cancel = vi.fn();
    let offset = 0;
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      if (offset >= size) return controller.close();
      const count = Math.min(512, size - offset);
      controller.enqueue(new Uint8Array(count));
      offset += count;
    });
    const stream = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const headers = new Headers();
    if (length !== undefined) headers.set('content-length', length);
    const request = new NextRequest('http://localhost:3000/api/member/posts/1/reaction', { method: 'PUT', headers, body: stream, duplex: 'half' } as ConstructorParameters<typeof NextRequest>[1]);
    const res = await PUT(request, { params: Promise.resolve({ path: ['member', 'posts', '1', 'reaction'] }) });
    expect(res.status).toBe(status);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    expect(await res.json()).toMatchObject({ type: 'about:blank', status, code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST' });
    expect(upstream).not.toHaveBeenCalled();
    if (length !== undefined && length !== '1') expect(pull).not.toHaveBeenCalled();
    else {
      expect(cancel).toHaveBeenCalledOnce();
      expect(offset).toBeLessThanOrEqual(1536);
    }
  });

  it.each([
    ['POST', 'member/posts', 262144], ['PUT', 'member/posts/1', 262144],
    ['POST', 'public/events/view', 4096],
  ])('bounds %s %s at %s bytes', async (method, path, limit) => {
    const upstream = vi.fn(async () => Response.json({}));
    globalThis.fetch = upstream;
    for (const size of [limit, limit + 1]) {
      const request = new NextRequest(`http://localhost:3000/api/${path}`, { method, body: ' '.repeat(size) });
      const response = await (method === 'POST' ? POST : PUT)(request, { params: Promise.resolve({ path: path.split('/') }) });
      expect(response.status).toBe(size === limit ? 200 : 413);
    }
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('allows only exact reaction routes and strips public credentials', async () => {
    const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ counts: {}, total: 0 }));
    globalThis.fetch = upstream;
    for (const path of ['public/posts/1/reactions', 'member/posts/1/reactions']) {
      const res = await GET(new NextRequest(`http://localhost:3000/api/${path}`, { headers: { cookie: 'WTC_MEMBER_SESSION=secret', authorization: 'Bearer secret' } }), { params: Promise.resolve({ path: path.split('/') }) });
      expect(res.status).toBe(200);
    }
    const publicHeaders = new Headers(upstream.mock.calls[0]?.[1]?.headers);
    expect(publicHeaders.has('cookie')).toBe(false);
    expect(publicHeaders.has('authorization')).toBe(false);
    for (const body of [{ kind: ['like'] }, { kind: 'bad' }, { kind: 'like', extra: true }, null]) {
      const res = await PUT(new NextRequest('http://localhost:3000/api/member/posts/1/reaction', { method: 'PUT', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: ['member', 'posts', '1', 'reaction'] }) });
      expect(res.status).toBe(400);
    }
    for (const path of ['member/posts/01/reaction', 'member/posts/1/reactions', 'public/posts/1/reaction', 'member/posts/1/reaction/extra']) {
      const res = await PUT(new NextRequest(`http://localhost:3000/api/${path}`, { method: 'PUT', headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: '{"kind":"like"}' }), { params: Promise.resolve({ path: path.split('/') }) });
      expect(res.status).toBe(404);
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

  it('proxies exact /api/member/posts and /api/member/posts/{positiveInt} with allowed methods and rejects invalid IDs, traversal, extra segments, and wrong methods', async () => {
    let capturedMethod = '';
    let capturedUrl = '';
    let capturedHeaders = new Headers();
    const spyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? '';
      capturedHeaders = new Headers(init?.headers);
      return new Response(
        capturedMethod === 'DELETE' ? null : JSON.stringify({ ok: true }),
        {
          status: capturedMethod === 'DELETE' ? 204 : 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    const validHeaders = {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: 'JSESSIONID=adm; WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=xsrf1',
      'x-member-xsrf-token': 'xsrf1',
      'content-type': 'application/json',
    };

    // Allowed: GET /api/member/posts?mine=true, POST /api/member/posts, GET/PUT/DELETE /api/member/posts/42
    const listRes = await GET(
      new NextRequest('http://localhost:3000/api/member/posts?mine=true&size=20', {
        headers: { host: 'localhost:3000', cookie: validHeaders.cookie },
      }),
      { params: Promise.resolve({ path: ['member', 'posts'] }) },
    );
    expect(listRes.status).toBe(200);
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/member/posts?mine=true&size=20');
    expect(capturedHeaders.get('cookie')).toBe('WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=xsrf1');

    const createRes = await POST(
      new NextRequest('http://localhost:3000/api/member/posts', {
        method: 'POST',
        headers: validHeaders,
        body: JSON.stringify({ body: 'hello', visibility: 'public', recipe: null }),
      }),
      { params: Promise.resolve({ path: ['member', 'posts'] }) },
    );
    expect(createRes.status).toBe(200);
    expect(capturedMethod).toBe('POST');
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/member/posts');

    const getOneRes = await GET(
      new NextRequest('http://localhost:3000/api/member/posts/42', {
        headers: { host: 'localhost:3000', cookie: validHeaders.cookie },
      }),
      { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
    );
    expect(getOneRes.status).toBe(200);
    expect(capturedUrl).toBe('http://127.0.0.1:18080/api/member/posts/42');

    const putRes = await PUT(
      new NextRequest('http://localhost:3000/api/member/posts/42', {
        method: 'PUT',
        headers: validHeaders,
        body: JSON.stringify({ body: 'updated', visibility: 'private', removeRecipe: false, version: 0 }),
      }),
      { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
    );
    expect(putRes.status).toBe(200);
    expect(capturedMethod).toBe('PUT');

    const deleteRes = await DELETE(
      new NextRequest('http://localhost:3000/api/member/posts/42', {
        method: 'DELETE',
        headers: validHeaders,
        body: JSON.stringify({ version: 1 }),
      }),
      { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
    );
    expect(deleteRes.status).toBe(204);
    expect(capturedMethod).toBe('DELETE');

    // Disallowed IDs, traversal, extra segments, wrong methods -> must NOT reach upstream
    spyFetch.mockClear();

    const rejectedCases: Array<Promise<Response>> = [
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/0', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', '0'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/-1', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', '-1'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/01', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', '01'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/abc', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', 'abc'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/..', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', '..'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/42/extra', { headers: { host: 'localhost:3000' } }),
        { params: Promise.resolve({ path: ['member', 'posts', '42', 'extra'] }) },
      ),
      PUT(
        new NextRequest('http://localhost:3000/api/member/posts', {
          method: 'PUT',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      DELETE(
        new NextRequest('http://localhost:3000/api/member/posts', {
          method: 'DELETE',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/member/posts/42', {
          method: 'POST',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
      ),
      PATCH(
        new NextRequest('http://localhost:3000/api/member/posts/42', {
          method: 'PATCH',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/member/posts', {
          method: 'POST',
          headers: { ...validHeaders, origin: 'https://evil.example' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
    ];

    const responses = await Promise.all(rejectedCases);
    for (const r of responses) {
      expect([400, 403, 404, 405]).toContain(r.status);
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('QA02: enforces per-route query allowlist on exact opened routes (400 on unknown/repeated/oversized queries) while keeping admin queries intact', async () => {
    const capturedUrls: string[] = [];
    const spyFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    const validHeaders = {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: 'WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=xsrf1',
      'x-member-xsrf-token': 'xsrf1',
      'content-type': 'application/json',
    };

    // Allowed: GET /api/member/posts with mine/cursor/size at boundary length (value = 256)
    const boundaryCursor = 'a'.repeat(256);
    const listOk = await GET(
      new NextRequest(
        `http://localhost:3000/api/member/posts?mine=true&cursor=${boundaryCursor}&size=50`,
        { headers: { host: 'localhost:3000', cookie: validHeaders.cookie } },
      ),
      { params: Promise.resolve({ path: ['member', 'posts'] }) },
    );
    expect(listOk.status).toBe(200);
    expect(capturedUrls).toEqual([
      `http://127.0.0.1:18080/api/member/posts?mine=true&size=50&cursor=${boundaryCursor}`,
    ]);

    // Allowed: /api/admin/* prefix keeps its query params
    const adminOk = await GET(
      new NextRequest('http://localhost:3000/api/admin/recipes?page=0&size=20&q=pho', {
        headers: { host: 'localhost:3000' },
      }),
      { params: Promise.resolve({ path: ['admin', 'recipes'] }) },
    );
    expect(adminOk.status).toBe(200);
    expect(capturedUrls[1]).toBe('http://127.0.0.1:18080/api/admin/recipes?page=0&size=20&q=pho');

    // Rejected with 400 BEFORE upstream: unknown query, repeated keys, oversized value/query, empty pairs, queries on non-query routes
    spyFetch.mockClear();

    const rejectedQueries = [
      GET(
        new NextRequest('http://localhost:3000/api/member/posts?mine=true&QA_UNKNOWN=1', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts?mine=true&mine=false', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts?cursor=a&cursor=b', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts?size=10&size=20', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest(`http://localhost:3000/api/member/posts?mine=true&cursor=${'a'.repeat(257)}`, {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest(`http://localhost:3000/api/member/posts?cursor=${'a'.repeat(520)}`, {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts?mine=true&&size=10', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
          method: 'POST',
          headers: validHeaders,
          body: JSON.stringify({ body: 'hi', visibility: 'public', recipe: null }),
        }),
        { params: Promise.resolve({ path: ['member', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/posts/42?mine=true', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
      ),
      PUT(
        new NextRequest('http://localhost:3000/api/member/posts/42?version=1', {
          method: 'PUT',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
      ),
      DELETE(
        new NextRequest('http://localhost:3000/api/member/posts/42?version=1', {
          method: 'DELETE',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'posts', '42'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/me?foo=1', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'me'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/me?=', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['member', 'me'] }) },
      ),
      GET(
        {
          method: 'GET',
          url: 'http://localhost:3000/api/member/me?',
          headers: new Headers({ host: 'localhost:3000' }),
        } as unknown as NextRequest,
        { params: Promise.resolve({ path: ['member', 'me'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/public/events/view?foo=1', {
          method: 'POST',
          headers: validHeaders,
        }),
        { params: Promise.resolve({ path: ['public', 'events', 'view'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/auth/me?foo=1', {
          headers: { host: 'localhost:3000' },
        }),
        { params: Promise.resolve({ path: ['auth', 'me'] }) },
      ),
    ];

    const rejectedResponses = await Promise.all(rejectedQueries);
    for (const r of rejectedResponses) {
      expect(r.status).toBe(400);
      const json = (await r.json()) as { code?: string };
      expect(json.code).toBe('INVALID_QUERY');
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('QA02-R2: enforces query value contracts on GET /api/member/posts (mine, size, cursor) and blocks NUL/%25/%23 before upstream', async () => {
    const capturedUrls: string[] = [];
    const spyFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    // Cursor hợp lệ tạo đúng theo PostValidator.encodeCursor(Instant, id): "<epochSecond>.<nano>:<id>" -> base64url không đệm
    const t32Cursor = Buffer.from('1798002367.123456000:42', 'utf8').toString('base64url');
    const validQueries = [
      'http://localhost:3000/api/member/posts',
      'http://localhost:3000/api/member/posts?mine=true',
      `http://localhost:3000/api/member/posts?mine=true&size=1&cursor=${t32Cursor}`,
      'http://localhost:3000/api/member/posts?mine=true&size=100&cursor=a_b-C_09',
      `http://localhost:3000/api/member/posts?mine=true&cursor=${'a'.repeat(256)}`,
      'http://localhost:3000/api/member/posts?mine=true#foreign=1',
    ];

    for (const url of validQueries) {
      const res = await GET(new NextRequest(url, { headers: { host: 'localhost:3000' } }), {
        params: Promise.resolve({ path: ['member', 'posts'] }),
      });
      expect(res.status, url).toBe(200);
    }
    expect(capturedUrls).toEqual([
      'http://127.0.0.1:18080/api/member/posts',
      'http://127.0.0.1:18080/api/member/posts?mine=true',
      `http://127.0.0.1:18080/api/member/posts?mine=true&size=1&cursor=${t32Cursor}`,
      'http://127.0.0.1:18080/api/member/posts?mine=true&size=100&cursor=a_b-C_09',
      `http://127.0.0.1:18080/api/member/posts?mine=true&cursor=${'a'.repeat(256)}`,
      'http://127.0.0.1:18080/api/member/posts?mine=true',
    ]);

    spyFetch.mockClear();

    const invalidUrls = [
      'http://localhost:3000/api/member/posts?mine=false',
      'http://localhost:3000/api/member/posts?mine=TRUE',
      'http://localhost:3000/api/member/posts?mine=',
      'http://localhost:3000/api/member/posts?mine',
      'http://localhost:3000/api/member/posts?mine=true&size=abc',
      'http://localhost:3000/api/member/posts?mine=true&size=0',
      'http://localhost:3000/api/member/posts?mine=true&size=-1',
      'http://localhost:3000/api/member/posts?mine=true&size=101',
      'http://localhost:3000/api/member/posts?mine=true&size=007',
      'http://localhost:3000/api/member/posts?mine=true&size=01',
      'http://localhost:3000/api/member/posts?mine=true&size=+20',
      'http://localhost:3000/api/member/posts?mine=true&size=',
      'http://localhost:3000/api/member/posts?mine=true&cursor=%00',
      'http://localhost:3000/api/member/posts?mine=true&cursor=%252F',
      'http://localhost:3000/api/member/posts?mine=true&cursor=abc%25def',
      'http://localhost:3000/api/member/posts?mine=true&cursor=%23fragment',
      'http://localhost:3000/api/member/posts?mine=true&cursor=abc=',
      'http://localhost:3000/api/member/posts?mine=true&cursor=abc%2Fdef',
      'http://localhost:3000/api/member/posts?mine=true&cursor=abc+def',
      'http://localhost:3000/api/member/posts?mine=true&cursor=',
      `http://localhost:3000/api/member/posts?mine=true&cursor=${'a'.repeat(257)}`,
    ];

    for (const url of invalidUrls) {
      const res = await GET(new NextRequest(url, { headers: { host: 'localhost:3000' } }), {
        params: Promise.resolve({ path: ['member', 'posts'] }),
      });
      expect(res.status, url).toBe(400);
      expect(res.headers.get('content-type')).toContain('application/problem+json');
      const json = (await res.json()) as { status?: number; code?: string };
      expect(json.status).toBe(400);
      expect(json.code).toBe('INVALID_QUERY');
    }
    expect(spyFetch).not.toHaveBeenCalled();
  });

  it('QA02-R3: rejects empty segments, missing =, empty key/value, and runtime-stripped raw queries before upstream, and reconstructs canonical query order', async () => {
    const capturedUrls: string[] = [];
    const spyFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    const invalidBoundaryUrls = [
      'http://localhost:3000/api/member/posts?&&',
      'http://localhost:3000/api/member/posts?&',
      'http://localhost:3000/api/member/posts?&mine=true',
      'http://localhost:3000/api/member/posts?mine=true&',
      'http://localhost:3000/api/member/posts?mine=true&&size=1',
      'http://localhost:3000/api/member/posts?mine=true&size=1&',
      'http://localhost:3000/api/member/posts?=',
      'http://localhost:3000/api/member/posts?mine',
      'http://localhost:3000/api/member/posts?mine=&size=',
      'http://localhost:3000/api/member/posts?mine=true&cursor=abc&',
      `http://localhost:3000/api/member/posts?${'k'.repeat(65)}=true`,
    ];

    for (const url of invalidBoundaryUrls) {
      const res = await GET(new NextRequest(url, { headers: { host: 'localhost:3000' } }), {
        params: Promise.resolve({ path: ['member', 'posts'] }),
      });
      expect(res.status, url).toBe(400);
      const json = (await res.json()) as { code?: string };
      expect(json.code, url).toBe('INVALID_QUERY');
    }

    // Mô phỏng Next runtime khi normalizeCdnUrl làm mất '&&' khỏi incomingUrl.search nhưng src/proxy.ts giữ nguyên trong RAW_API_QUERY_HEADER
    for (const [normalizedUrl, rawSearch] of [
      ['http://localhost:3000/api/member/posts', '?&&'],
      ['http://localhost:3000/api/member/posts?mine=true&size=1', '?mine=true&&size=1'],
      ['http://localhost:3000/api/member/posts?mine=true', '?mine=true&'],
      ['http://localhost:3000/api/member/me', '?&&'],
      ['http://localhost:3000/api/auth/me', '?&'],
    ] as const) {
      const segments = new URL(normalizedUrl).pathname.replace(/^\/api\//, '').split('/');
      const res = await GET(
        new NextRequest(normalizedUrl, {
          headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: rawSearch },
        }),
        { params: Promise.resolve({ path: segments }) },
      );
      expect(res.status, `${normalizedUrl} raw=${rawSearch}`).toBe(400);
      const json = (await res.json()) as { code?: string };
      expect(json.code, `${normalizedUrl} raw=${rawSearch}`).toBe('INVALID_QUERY');
    }

    expect(spyFetch).not.toHaveBeenCalled();

    // Thứ tự đảo vẫn hợp lệ và upstream nhận ĐÚNG chuỗi query dựng lại theo thứ tự cố định (mine, size, cursor), không có '?' khi rỗng
    const t32Cursor = Buffer.from('1798027204.0:4', 'utf8').toString('base64url');
    const canonicalCases: Array<{ incoming: string; expectedUpstream: string }> = [
      {
        incoming: 'http://localhost:3000/api/member/posts',
        expectedUpstream: 'http://127.0.0.1:18080/api/member/posts',
      },
      {
        incoming: 'http://localhost:3000/api/member/posts?size=1&mine=true',
        expectedUpstream: 'http://127.0.0.1:18080/api/member/posts?mine=true&size=1',
      },
      {
        incoming: `http://localhost:3000/api/member/posts?cursor=${t32Cursor}&size=25&mine=true`,
        expectedUpstream: `http://127.0.0.1:18080/api/member/posts?mine=true&size=25&cursor=${t32Cursor}`,
      },
      {
        incoming: `http://localhost:3000/api/member/posts?cursor=${t32Cursor}&size=10`,
        expectedUpstream: `http://127.0.0.1:18080/api/member/posts?size=10&cursor=${t32Cursor}`,
      },
    ];

    for (const c of canonicalCases) {
      const res = await GET(new NextRequest(c.incoming, { headers: { host: 'localhost:3000' } }), {
        params: Promise.resolve({ path: ['member', 'posts'] }),
      });
      expect(res.status, c.incoming).toBe(200);
    }
    expect(capturedUrls).toEqual(canonicalCases.map((c) => c.expectedUpstream));
  });

  it('QA02-R4-02: fails closed when x-wtc-raw-query mismatches request.url (both directions, repeated/mixed-case) and works directly without header', async () => {
    const capturedUrls: string[] = [];
    const spyFetch = vi.fn(async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    // 1. Header sạch/rỗng + URL xấu -> 400 trước upstream (không tin header đơn lẻ)
    const mismatchCases: Array<NextRequest> = [
      new NextRequest('http://localhost:3000/api/member/posts?mine=false', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '?mine=true' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?mine=false', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?mine=false', {
        headers: { host: 'localhost:3000', 'X-WtC-RaW-QuErY': '?mine=true' },
      }),
      // 2. Header xấu + URL sạch -> 400 trước upstream
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '?mine=false' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: { host: 'localhost:3000', 'X-WtC-RaW-QuErY': '?size=abc' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '?mine=true' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '?' },
      }),
      new NextRequest('http://localhost:3000/api/member/me', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '?mine=true' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: 'mine=true' },
      }),
    ];

    // 3. Header lặp (cùng tên khác hoa thường) -> Fetch Headers nối ", " -> lệch URL -> 400
    const repeatedHeaders1 = new Headers({ host: 'localhost:3000' });
    repeatedHeaders1.append(RAW_API_QUERY_HEADER, '?mine=true');
    repeatedHeaders1.append('X-WtC-RaW-QuErY', '?mine=true');
    mismatchCases.push(
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: repeatedHeaders1,
      }),
    );

    const repeatedHeaders2 = new Headers({ host: 'localhost:3000' });
    repeatedHeaders2.append(RAW_API_QUERY_HEADER, '');
    repeatedHeaders2.append('X-WTC-RAW-QUERY', '?mine=true');
    mismatchCases.push(
      new NextRequest('http://localhost:3000/api/member/posts?mine=true', {
        headers: repeatedHeaders2,
      }),
    );

    for (const req of mismatchCases) {
      const segments = new URL(req.url).pathname.replace(/^\/api\//, '').split('/');
      const res = await GET(req, { params: Promise.resolve({ path: segments }) });
      expect(res.status, `${req.url} hdr=${req.headers.get(RAW_API_QUERY_HEADER)}`).toBe(400);
      expect(res.headers.get('content-type')).toContain('application/problem+json');
      const json = (await res.json()) as { code?: string };
      expect(json.code).toBe('INVALID_QUERY');
    }
    expect(spyFetch).not.toHaveBeenCalled();

    // 4. Khi header khớp request.url (hoặc vắng mặt khi gọi trực tiếp handler) -> hợp lệ qua, không query -> không có '?'
    const matchedCases = [
      new NextRequest('http://localhost:3000/api/member/posts', {
        headers: { host: 'localhost:3000', [RAW_API_QUERY_HEADER]: '' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?size=2&mine=true', {
        headers: { host: 'localhost:3000', 'X-WtC-RaW-QuErY': '?size=2&mine=true' },
      }),
      // Gọi handler trực tiếp không có header (cả có query lẫn không query)
      new NextRequest('http://localhost:3000/api/member/posts', {
        headers: { host: 'localhost:3000' },
      }),
      new NextRequest('http://localhost:3000/api/member/posts?size=3&mine=true', {
        headers: { host: 'localhost:3000' },
      }),
    ];

    for (const req of matchedCases) {
      const res = await GET(req, { params: Promise.resolve({ path: ['member', 'posts'] }) });
      expect(res.status, req.url).toBe(200);
    }
    expect(capturedUrls).toEqual([
      'http://127.0.0.1:18080/api/member/posts',
      'http://127.0.0.1:18080/api/member/posts?mine=true&size=2',
      'http://127.0.0.1:18080/api/member/posts',
      'http://127.0.0.1:18080/api/member/posts?mine=true&size=3',
    ]);
  });

  it('T35b: opens exactly 5 member + 2 public routes, strips Cookie/Authorization on public GETs, and rejects bad IDs/queries/methods before upstream', async () => {
    const captured: Array<{ method: string; url: string; headers: Headers }> = [];
    const spyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        method: init?.method ?? 'GET',
        url: String(input),
        headers: new Headers(init?.headers),
      });
      const resHeaders = new Headers({ 'Content-Type': 'application/json' });
      resHeaders.append('Set-Cookie', 'WTC_MEMBER_SESSION=keep-for-member; Path=/');
      return new Response(init?.method === 'PUT' || init?.method === 'DELETE' ? null : JSON.stringify({ items: [], nextCursor: null, hasMore: false }), {
        status: init?.method === 'PUT' || init?.method === 'DELETE' ? 204 : 200,
        headers: resHeaders,
      });
    });
    globalThis.fetch = spyFetch as unknown as typeof fetch;

    const memberHeaders = {
      host: 'localhost:3000',
      origin: 'http://localhost:3000',
      cookie: 'JSESSIONID=admin; WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=xsrf1',
      authorization: 'Bearer secret-auth',
      'x-member-xsrf-token': 'xsrf1',
      'x-xsrf-token': 'admin-xsrf',
    };

    // 1. Public GET routes: open + canonicalized query + ZERO cookie/Authorization/CSRF/Set-Cookie forwarding
    const pubFeedRes = await GET(
      new NextRequest('http://localhost:3000/api/public/feed?cursor=cur_1&size=20', {
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['public', 'feed'] }) },
    );
    expect(pubFeedRes.status).toBe(200);
    expect(pubFeedRes.headers.getSetCookie()).toEqual([]);
    expect(captured[0]?.url).toBe('http://127.0.0.1:18080/api/public/feed?size=20&cursor=cur_1');
    expect(captured[0]?.headers.get('cookie')).toBeNull();
    expect(captured[0]?.headers.get('authorization')).toBeNull();
    expect(captured[0]?.headers.get('x-member-xsrf-token')).toBeNull();
    expect(captured[0]?.headers.get('x-xsrf-token')).toBeNull();

    const pubMemberPostsRes = await GET(
      new NextRequest('http://localhost:3000/api/public/members/42/posts?size=10', {
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['public', 'members', '42', 'posts'] }) },
    );
    expect(pubMemberPostsRes.status).toBe(200);
    expect(pubMemberPostsRes.headers.getSetCookie()).toEqual([]);
    expect(captured[1]?.url).toBe('http://127.0.0.1:18080/api/public/members/42/posts?size=10');
    expect(captured[1]?.headers.get('cookie')).toBeNull();
    expect(captured[1]?.headers.get('authorization')).toBeNull();

    // 2. Five member routes: allowed with member-only cookie isolation
    const memberFeedRes = await GET(
      new NextRequest('http://localhost:3000/api/member/feed?cursor=abc&size=15', {
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['member', 'feed'] }) },
    );
    expect(memberFeedRes.status).toBe(200);
    expect(captured[2]?.url).toBe('http://127.0.0.1:18080/api/member/feed?size=15&cursor=abc');
    expect(captured[2]?.headers.get('cookie')).toBe('WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=xsrf1');

    const memberPostsRes = await GET(
      new NextRequest('http://localhost:3000/api/member/members/42/posts?size=5', {
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['member', 'members', '42', 'posts'] }) },
    );
    expect(memberPostsRes.status).toBe(200);
    expect(captured[3]?.url).toBe('http://127.0.0.1:18080/api/member/members/42/posts?size=5');

    const relRes = await GET(
      new NextRequest('http://localhost:3000/api/member/members/42/relation', {
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['member', 'members', '42', 'relation'] }) },
    );
    expect(relRes.status).toBe(200);
    expect(captured[4]?.url).toBe('http://127.0.0.1:18080/api/member/members/42/relation');

    const putFollowRes = await PUT(
      new NextRequest('http://localhost:3000/api/member/members/42/follow', {
        method: 'PUT',
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['member', 'members', '42', 'follow'] }) },
    );
    expect(putFollowRes.status).toBe(204);
    expect(captured[5]?.method).toBe('PUT');

    const delFollowRes = await DELETE(
      new NextRequest('http://localhost:3000/api/member/members/42/follow', {
        method: 'DELETE',
        headers: memberHeaders,
      }),
      { params: Promise.resolve({ path: ['member', 'members', '42', 'follow'] }) },
    );
    expect(delFollowRes.status).toBe(204);
    expect(captured[6]?.method).toBe('DELETE');

    // 3. Rejections BEFORE upstream: bad query edges, disallowed public profile route, bad IDs, wrong methods
    spyFetch.mockClear();
    const badQueryCases = [
      GET(
        new NextRequest('http://localhost:3000/api/public/feed?cursor=', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/feed?size=', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/feed?&&', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/feed?mine=true', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/feed?size=101', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/members/42/posts?cursor=', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'members', '42', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/feed?size=0', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/members/42/posts?unknown=1', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'members', '42', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/members/42/relation?foo=1', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'members', '42', 'relation'] }) },
      ),
      PUT(
        new NextRequest('http://localhost:3000/api/member/members/42/follow?foo=1', {
          method: 'PUT',
          headers: memberHeaders,
        }),
        { params: Promise.resolve({ path: ['member', 'members', '42', 'follow'] }) },
      ),
    ];
    for (const r of await Promise.all(badQueryCases)) {
      expect(r.status).toBe(400);
      expect(((await r.json()) as { code?: string }).code).toBe('INVALID_QUERY');
    }

    const badRouteOrMethodCases = [
      GET(
        new NextRequest('http://localhost:3000/api/public/members/42', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'members', '42'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/members/0/posts', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'members', '0', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/members/01/posts', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'members', '01', 'posts'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/public/members/abc/posts', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'members', 'abc', 'posts'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/public/feed', { method: 'POST', headers: memberHeaders }),
        { params: Promise.resolve({ path: ['public', 'feed'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/member/feed', { method: 'POST', headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'feed'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/members/42/follow', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'members', '42', 'follow'] }) },
      ),
      POST(
        new NextRequest('http://localhost:3000/api/member/members/42/follow', { method: 'POST', headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'members', '42', 'follow'] }) },
      ),
      GET(
        new NextRequest('http://localhost:3000/api/member/members/9223372036854775808/relation', { headers: memberHeaders }),
        { params: Promise.resolve({ path: ['member', 'members', '9223372036854775808', 'relation'] }) },
      ),
    ];
    for (const r of await Promise.all(badRouteOrMethodCases)) {
      expect([400, 404]).toContain(r.status);
    }

    expect(spyFetch).not.toHaveBeenCalled();
  });
  it('rejects PATCH outside the exact comment route without fetching upstream', async () => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    for (const [path, allow] of [
      ['auth/login', 'GET, POST, PUT, DELETE'],
      ['admin/recipes/1', 'GET, POST, PUT, DELETE'],
      ['admin/audit', 'GET, POST, PUT, DELETE'],
      ['admin/policies', 'GET, POST, PUT, DELETE'],
      ['member/me', 'GET'],
      ['member/posts', 'GET, POST'],
      ['public/recipes', ''],
      ['public/posts/1', ''],
      ['public/feed', 'GET'],
      ['member/feed', 'GET'],
      ['member/members/1/follow', 'PUT, DELETE'],
      ['auth/csrf', 'GET, POST, PUT, DELETE'],
      ['admin/ping', 'GET, POST, PUT, DELETE'],
      ['member/posts/1', 'GET, PUT, DELETE'],
      ['public/posts/1/comments', 'GET'],
      ['member/comments/1/', 'DELETE'],
      ['member/comments/01', ''],
      ['member/comments/9223372036854775808', ''],
    ]) {
      for (const query of ['', '?unexpected=1']) {
        const res = await PATCH(new NextRequest('http://localhost:3000/api/' + path + query, {
          method: 'PATCH',
        }), { params: Promise.resolve({ path: path.replace(/\/$/, '').split('/') }) });
        expect(res.status).toBe(405);
        expect(res.headers.get('allow')).toBe(allow);
        expect(res.headers.get('content-type')).toContain('application/problem+json');
      }
    }
    const res = await PATCH(new NextRequest('http://localhost:3000/api/member/comments/1?unexpected=1', {
      method: 'PATCH',
    }), { params: Promise.resolve({ path: ['member', 'comments', '1'] }) });
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['member/comments/1', 'PATCH, DELETE'],
    ['public/posts/1/comments', 'GET'],
    ['member/posts/1', 'GET, PUT, DELETE'],
    ['auth/csrf', 'GET, POST, PUT, DELETE'],
    ['admin/ping', 'GET, POST, PUT, DELETE'],
    ['public/posts/1', ''],
    ['member/comments/01', ''],
    ['member/comments/9223372036854775808', ''],
    ['member/posts/1/comments', 'GET, POST'],
    ['public/posts/1/comments/changes', 'GET'],
    ['member/posts/1/typing', 'POST'],
  ])('reports route allowlist for OPTIONS/HEAD %s', async (path, allow) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    for (const method of ['OPTIONS', 'HEAD']) {
      const res = await OPTIONS(new NextRequest(`http://localhost:3000/api/${path}`, { method }), {
        params: Promise.resolve({ path: path.split('/') }),
      });
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe(allow);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['member/suggestions', 'GET'],
    ['member/suggestions/ingredients', 'POST'],
    ['member/suggestions/ingredients/ca-chua-1/rename', 'POST'],
    ['member/suggestions/units/gram-1/rename', 'POST'],
    ['admin/suggestions', 'GET'],
    ['admin/suggestions/1', 'GET'],
    ['admin/suggestions/1/decision', 'POST'],
    ['admin/suggestions/1/obsolete', 'POST'],
  ])('restricts T40 route %s to %s', async (path, allowed) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    for (const [method, handler] of [
      ['GET', GET],
      ['POST', POST],
      ['PUT', PUT],
      ['DELETE', DELETE],
      ['PATCH', PATCH],
      ['HEAD', HEAD],
      ['OPTIONS', OPTIONS],
    ] as const) {
      if (method === allowed) continue;
      const response = await handler(
        new NextRequest(`http://localhost:3000/api/${path}`, { method }),
        { params: Promise.resolve({ path: path.split('/') }) },
      );
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe(allowed);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards exact T40 routes with cookie isolation and canonical query rebuild', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers) });
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;

    const mRes = await GET(
      new NextRequest('http://localhost:3000/api/member/suggestions?size=20&cursor=abc', {
        headers: {
          host: 'localhost:3000',
          cookie: 'JSESSIONID=adm-secret; WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf',
        },
      }),
      { params: Promise.resolve({ path: ['member', 'suggestions'] }) },
    );
    expect(mRes.status).toBe(200);
    expect(calls[0].url).toBe('http://127.0.0.1:18080/api/member/suggestions?cursor=abc&size=20');
    expect(calls[0].headers.get('cookie')).toBe('WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf');

    const aRes = await GET(
      new NextRequest('http://localhost:3000/api/admin/suggestions?size=10&kind=rename_unit&status=open', {
        headers: { host: 'localhost:3000', cookie: 'JSESSIONID=adm1; XSRF-TOKEN=axsrf' },
      }),
      { params: Promise.resolve({ path: ['admin', 'suggestions'] }) },
    );
    expect(aRes.status).toBe(200);
    expect(calls[1].url).toBe('http://127.0.0.1:18080/api/admin/suggestions?status=open&kind=rename_unit&size=10');
    expect(calls[1].headers.get('cookie')).toBe('JSESSIONID=adm1; XSRF-TOKEN=axsrf');

    for (const [path, handler, method] of [
      ['member/suggestions/ingredients', POST, 'POST'],
      ['member/suggestions/ingredients/ca-chua-1/rename', POST, 'POST'],
      ['member/suggestions/units/g/rename', POST, 'POST'],
      ['admin/suggestions/42', GET, 'GET'],
      ['admin/suggestions/42/decision', POST, 'POST'],
      ['admin/suggestions/42/obsolete', POST, 'POST'],
    ] as const) {
      const res = await handler(
        new NextRequest(`http://localhost:3000/api/${path}`, {
          method,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        { params: Promise.resolve({ path: path.split('/') }) },
      );
      expect(res.status).toBe(200);
    }
  });

  it.each([
    'admin/suggestions/0',
    'admin/suggestions/01',
    'admin/suggestions/9223372036854775808',
    'admin/suggestions/1/extra',
    'admin/suggestions/1/decision/extra',
    'member/suggestions/extra',
    'member/suggestions/ingredients/-bad/rename',
    'member/suggestions/ingredients/BadSlug/rename',
    'member/suggestions/ingredients/a_b/rename',
    `member/suggestions/ingredients/${'a'.repeat(65)}/rename`,
    'member/suggestions/units/-bad/rename',
    'member/suggestions/cuisines/vietnamese/rename',
  ])('rejects invalid T40 path %s with 404', async path => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/${path}`), {
      params: Promise.resolve({ path: path.split('/') }),
    });
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['member/suggestions', 'size='],
    ['member/suggestions', 'size=51'],
    ['member/suggestions', 'cursor='],
    ['member/suggestions', 'cursor=a%2Fb'],
    ['member/suggestions', 'extra=1'],
    ['member/suggestions', 'size=1&size=2'],
    ['admin/suggestions', 'status=bad'],
    ['admin/suggestions', 'kind=bad'],
    ['admin/suggestions', 'size=51'],
    ['admin/suggestions', 'cursor='],
    ['admin/suggestions', 'status=open&status=open'],
    ['admin/suggestions', 'extra=1'],
  ])('rejects hostile T40 query %s?%s with 400', async (path, query) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/${path}?${query}`), {
      params: Promise.resolve({ path: path.split('/') }),
    });
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    'member/suggestions/ingredients',
    'member/suggestions/ingredients/ca-chua/rename',
    'member/suggestions/units/gram/rename',
    'admin/suggestions/1/decision',
    'admin/suggestions/1/obsolete',
  ])('bounds T40 body at 4096 bytes for %s', async path => {
    const upstream = vi.fn(async () => Response.json({ ok: true }));
    globalThis.fetch = upstream;
    const okRes = await POST(
      new NextRequest(`http://localhost:3000/api/${path}`, { method: 'POST', body: ' '.repeat(4096) }),
      { params: Promise.resolve({ path: path.split('/') }) },
    );
    expect(okRes.status).toBe(200);
    const failRes = await POST(
      new NextRequest(`http://localhost:3000/api/${path}`, { method: 'POST', body: ' '.repeat(4097) }),
      { params: Promise.resolve({ path: path.split('/') }) },
    );
    expect(failRes.status).toBe(413);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([
    ['member/posts/1/quantity-suggestions', 'POST'],
    ['member/quantity-suggestions', 'GET'],
    ['member/quantity-suggestions/incoming', 'GET'],
    ['member/quantity-suggestions/incoming/1', 'GET'],
    ['member/quantity-suggestions/incoming/1/decision', 'POST'],
  ])('restricts T40c route %s to %s', async (path, allowed) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    for (const [method, handler] of [
      ['GET', GET],
      ['POST', POST],
      ['PUT', PUT],
      ['DELETE', DELETE],
      ['PATCH', PATCH],
      ['HEAD', HEAD],
      ['OPTIONS', OPTIONS],
    ] as const) {
      if (method === allowed) continue;
      const response = await handler(
        new NextRequest(`http://localhost:3000/api/${path}`, { method }),
        { params: Promise.resolve({ path: path.split('/') }) },
      );
      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe(allowed);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards exact T40c routes with cookie isolation and canonical query rebuild', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), headers: new Headers(init?.headers) });
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;

    const myRes = await GET(
      new NextRequest('http://localhost:3000/api/member/quantity-suggestions?size=20&cursor=abc', {
        headers: {
          host: 'localhost:3000',
          cookie: 'JSESSIONID=adm-secret; WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf',
        },
      }),
      { params: Promise.resolve({ path: ['member', 'quantity-suggestions'] }) },
    );
    expect(myRes.status).toBe(200);
    expect(calls[0].url).toBe('http://127.0.0.1:18080/api/member/quantity-suggestions?cursor=abc&size=20');
    expect(calls[0].headers.get('cookie')).toBe('WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf');

    const incRes = await GET(
      new NextRequest('http://localhost:3000/api/member/quantity-suggestions/incoming?size=10&status=open&cursor=xyz', {
        headers: {
          host: 'localhost:3000',
          cookie: 'JSESSIONID=adm-secret; WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf',
        },
      }),
      { params: Promise.resolve({ path: ['member', 'quantity-suggestions', 'incoming'] }) },
    );
    expect(incRes.status).toBe(200);
    expect(calls[1].url).toBe(
      'http://127.0.0.1:18080/api/member/quantity-suggestions/incoming?status=open&cursor=xyz&size=10',
    );
    expect(calls[1].headers.get('cookie')).toBe('WTC_MEMBER_SESSION=m1; WTC_MEMBER_XSRF=mxsrf');

    for (const [path, handler, method] of [
      ['member/posts/42/quantity-suggestions', POST, 'POST'],
      ['member/quantity-suggestions/incoming/42', GET, 'GET'],
      ['member/quantity-suggestions/incoming/42/decision', POST, 'POST'],
    ] as const) {
      const res = await handler(
        new NextRequest(`http://localhost:3000/api/${path}`, {
          method,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        { params: Promise.resolve({ path: path.split('/') }) },
      );
      expect(res.status).toBe(200);
    }
  });

  it.each([
    'member/posts/0/quantity-suggestions',
    'member/posts/01/quantity-suggestions',
    'member/posts/9223372036854775808/quantity-suggestions',
    'member/posts/1/quantity-suggestions/extra',
    'member/quantity-suggestions/extra',
    'member/quantity-suggestions/incoming/0',
    'member/quantity-suggestions/incoming/01',
    'member/quantity-suggestions/incoming/9223372036854775808',
    'member/quantity-suggestions/incoming/1/extra',
    'member/quantity-suggestions/incoming/1/decision/extra',
    'public/quantity-suggestions',
    'public/posts/1/quantity-suggestions',
  ])('rejects invalid T40c path %s with 404', async path => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/${path}`), {
      params: Promise.resolve({ path: path.split('/') }),
    });
    expect(response.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    ['member/quantity-suggestions', 'size='],
    ['member/quantity-suggestions', 'size=51'],
    ['member/quantity-suggestions', 'cursor='],
    ['member/quantity-suggestions', 'cursor=a%2Fb'],
    ['member/quantity-suggestions', 'extra=1'],
    ['member/quantity-suggestions', 'size=1&size=2'],
    ['member/quantity-suggestions/incoming', 'status=bad'],
    ['member/quantity-suggestions/incoming', 'size=51'],
    ['member/quantity-suggestions/incoming', 'cursor='],
    ['member/quantity-suggestions/incoming', 'status=open&status=open'],
    ['member/quantity-suggestions/incoming', 'extra=1'],
  ])('rejects hostile T40c query %s?%s with 400', async (path, query) => {
    const upstream = vi.fn();
    globalThis.fetch = upstream;
    const response = await GET(new NextRequest(`http://localhost:3000/api/${path}?${query}`), {
      params: Promise.resolve({ path: path.split('/') }),
    });
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([
    'member/posts/1/quantity-suggestions',
    'member/quantity-suggestions/incoming/1/decision',
  ])('bounds T40c body at 4096 bytes for %s', async path => {
    const upstream = vi.fn(async () => Response.json({ ok: true }));
    globalThis.fetch = upstream;
    const okRes = await POST(
      new NextRequest(`http://localhost:3000/api/${path}`, { method: 'POST', body: ' '.repeat(4096) }),
      { params: Promise.resolve({ path: path.split('/') }) },
    );
    expect(okRes.status).toBe(200);
    const failRes = await POST(
      new NextRequest(`http://localhost:3000/api/${path}`, { method: 'POST', body: ' '.repeat(4097) }),
      { params: Promise.resolve({ path: path.split('/') }) },
    );
    expect(failRes.status).toBe(413);
    expect(upstream).toHaveBeenCalledOnce();
  });

});
