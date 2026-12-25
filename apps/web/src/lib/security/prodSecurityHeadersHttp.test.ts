import { existsSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(import.meta.dirname, '../../..');
const BUILD_ID_PATH = path.join(WEB_DIR, '.next/BUILD_ID');
const runProdHttp = process.env.WTC_PROD_HTTP_TEST === '1' && existsSync(BUILD_ID_PATH);

describe.skipIf(!runProdHttp)(
  'Production Next.js HTTP security headers across public, SEO, and admin routes (T23)',
  () => {
    let backendServer: Server;
    let webServer: Server;
    let baseUrl = '';
    const memberPostsUpstreamUrls: string[] = [];
    const t35UpstreamLog: Array<{ url: string; cookie: string | null; auth: string | null }> = [];
    let nextApp: {
      prepare(): Promise<void>;
      getRequestHandler(): (req: unknown, res: unknown) => void;
      close?: () => Promise<void>;
    };
    let originalApiBaseUrl: string | undefined;
    let originalWebOrigin: string | undefined;

    function assertHardeningHeaders(res: Response, label: string) {
      expect(res.headers.get('x-content-type-options'), `${label}: nosniff`).toBe('nosniff');
      expect(res.headers.get('referrer-policy'), `${label}: referrer-policy`).toBe(
        'strict-origin-when-cross-origin',
      );
      expect(res.headers.get('x-frame-options'), `${label}: x-frame-options`).toBe('DENY');
      expect(res.headers.get('permissions-policy'), `${label}: permissions-policy`).toBe(
        'camera=(), microphone=(), geolocation=()',
      );
      expect(res.headers.get('strict-transport-security'), `${label}: hsts`).toBe(
        'max-age=31536000; includeSubDomains',
      );

      const cspReportOnly = res.headers.get('content-security-policy-report-only');
      expect(cspReportOnly, `${label}: csp-report-only`).toBeTruthy();
      expect(res.headers.get('content-security-policy'), `${label}: no enforcing csp`).toBeNull();
      expect(cspReportOnly).toContain("default-src 'self'");
      expect(cspReportOnly).toContain("script-src 'self' 'unsafe-inline'");
      expect(cspReportOnly).toContain("img-src 'self'");
      expect(cspReportOnly).toContain(
        'frame-src https://www.youtube-nocookie.com https://www.tiktok.com',
      );
      expect(cspReportOnly).toContain("frame-ancestors 'none'");
      expect(cspReportOnly).not.toContain('unsafe-eval');
    }

    beforeAll(async () => {
      originalApiBaseUrl = process.env.API_BASE_URL;
      originalWebOrigin = process.env.WEB_ORIGIN;

      backendServer = createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');

        if (url.pathname === '/api/auth/csrf') {
          // Simulates Spring Security headers on upstream to ensure proxy + next.config don't duplicate values
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': 'XSRF-TOKEN=csrf-hdr-1; Path=/; SameSite=Lax',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
          });
          res.end(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'csrf-hdr-1' }));
          return;
        }

        if (url.pathname === '/api/auth/me') {
          if ((req.headers.cookie || '').includes('JSESSIONID=valid-session-1')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ username: 'po-owner', roles: ['ROLE_ADMIN'] }));
          } else {
            res.writeHead(401, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 401, code: 'UNAUTHORIZED' }));
          }
          return;
        }

        if (url.pathname === '/api/public/catalog') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ingredients: [
                { id: 'trung-ga', name: { vi: 'Trứng gà', en: 'Chicken eggs' }, aliases: [], defaultAvailable: false },
              ],
              units: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
              cuisines: [{ id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } }],
            }),
          );
          return;
        }

        if (url.pathname === '/api/public/recipes/match' && req.method === 'POST') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ results: [], ignoredIds: [], quantityNotice: false }));
          return;
        }

        if (url.pathname === '/api/public/recipes/ids') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([{ id: 'canh-ca-chua-trung' }]));
          return;
        }

        if (url.pathname === '/api/public/recipes/canh-ca-chua-trung') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'canh-ca-chua-trung',
              title: 'Canh cà chua trứng',
              language: 'vi',
              servings: 2,
              cuisine: { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
              ingredients: [
                {
                  position: 1,
                  ingredient: { id: 'trung-ga', name: { vi: 'Trứng gà', en: 'Chicken eggs' } },
                  amountText: '2',
                  unit: { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
                  role: 'main',
                  optional: false,
                },
              ],
              steps: [{ position: 1, content: 'Nấu canh.' }],
              source: { title: 'Test', url: 'https://example.org/r', accessedOn: '2026-10-01' },
              updatedAt: '2026-11-15T10:00:00Z',
            }),
          );
          return;
        }

        if (url.pathname === '/api/member/posts') {
          memberPostsUpstreamUrls.push(req.url ?? '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ items: [], nextCursor: null, hasMore: false }));
          return;
        }

        if (
          url.pathname === '/api/public/feed' ||
          url.pathname === '/api/member/feed' ||
          /^\/api\/(?:public|member)\/members\/\d+\/posts$/.test(url.pathname)
        ) {
          t35UpstreamLog.push({
            url: req.url ?? '',
            cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : null,
            auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
          });
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': 'LEAK=should-not-forward; Path=/',
          });
          res.end(JSON.stringify({ items: [], nextCursor: null, hasMore: false }));
          return;
        }

        if (/^\/api\/member\/members\/\d+\/relation$/.test(url.pathname)) {
          t35UpstreamLog.push({
            url: req.url ?? '',
            cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : null,
            auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ following: false, followedBy: false, mutual: false, self: false }));
          return;
        }

        if (/^\/api\/member\/members\/\d+\/follow$/.test(url.pathname)) {
          t35UpstreamLog.push({
            url: req.url ?? '',
            cookie: typeof req.headers.cookie === 'string' ? req.headers.cookie : null,
            auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : null,
          });
          res.writeHead(204);
          res.end();
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/problem+json' });
        res.end(JSON.stringify({ status: 404, code: 'NOT_FOUND' }));
      });

      await new Promise<void>((resolve) => backendServer.listen(0, '127.0.0.1', resolve));
      const backendAddr = backendServer.address();
      const backendPort = typeof backendAddr === 'object' && backendAddr ? backendAddr.port : 0;
      process.env.API_BASE_URL = `http://127.0.0.1:${backendPort}`;

      let requestHandler: ((req: unknown, res: unknown) => void) | undefined;
      webServer = createServer((req, res) => requestHandler?.(req, res));
      await new Promise<void>((resolve) => webServer.listen(0, '127.0.0.1', resolve));
      const webAddr = webServer.address();
      const webPort = typeof webAddr === 'object' && webAddr ? webAddr.port : 0;
      baseUrl = `http://127.0.0.1:${webPort}`;
      process.env.WEB_ORIGIN = baseUrl;

      const require = createRequire(import.meta.url);
      const next = require(path.join(WEB_DIR, 'node_modules/next')) as (opts: {
        dev: boolean;
        dir: string;
        hostname: string;
        port: number;
      }) => typeof nextApp;
      nextApp = next({ dev: false, dir: WEB_DIR, hostname: '127.0.0.1', port: webPort });
      await nextApp.prepare();
      requestHandler = nextApp.getRequestHandler();
    }, 30000);

    afterAll(async () => {
      if (originalApiBaseUrl === undefined) delete process.env.API_BASE_URL;
      else process.env.API_BASE_URL = originalApiBaseUrl;
      if (originalWebOrigin === undefined) delete process.env.WEB_ORIGIN;
      else process.env.WEB_ORIGIN = originalWebOrigin;
      await new Promise<void>((resolve) => webServer.close(() => resolve()));
      await new Promise<void>((resolve) => backendServer.close(() => resolve()));
      await nextApp.close?.();
    });

    it('delivers hardening headers on public, SEO, 404, admin, and proxy routes without breaking T21/T13 headers', async () => {
      const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
      expect(rootRes.status).toBe(307);
      expect(rootRes.headers.get('location')).toBe('/vi');

      for (const locale of ['vi', 'en']) {
        const homeRes = await fetch(`${baseUrl}/${locale}`, { redirect: 'manual' });
        expect(homeRes.status).toBe(200);
        assertHardeningHeaders(homeRes, `/${locale}`);

        const resultsRes = await fetch(`${baseUrl}/${locale}/results?i=trung-ga`, {
          redirect: 'manual',
        });
        expect(resultsRes.status).toBe(200);
        expect(resultsRes.headers.get('x-robots-tag')).toBe('noindex, follow');
        assertHardeningHeaders(resultsRes, `/${locale}/results`);

        const detailRes = await fetch(`${baseUrl}/${locale}/recipes/canh-ca-chua-trung`, {
          redirect: 'manual',
        });
        expect(detailRes.status).toBe(200);
        assertHardeningHeaders(detailRes, `/${locale}/recipes/canh-ca-chua-trung`);

        const notFoundRes = await fetch(`${baseUrl}/${locale}/does-not-exist-404`, {
          redirect: 'manual',
        });
        expect(notFoundRes.status).toBe(404);
        assertHardeningHeaders(notFoundRes, `/${locale}/404`);
      }

      const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`, { redirect: 'manual' });
      expect(sitemapRes.status).toBe(200);
      expect(sitemapRes.headers.get('cache-control')).toBe('no-store');
      assertHardeningHeaders(sitemapRes, '/sitemap.xml');

      const loginRes = await fetch(`${baseUrl}/admin/login`, { redirect: 'manual' });
      expect(loginRes.status).toBe(200);
      expect(loginRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      assertHardeningHeaders(loginRes, '/admin/login');

      const adminUnauthRes = await fetch(`${baseUrl}/admin`, { redirect: 'manual' });
      expect(adminUnauthRes.status).toBe(307);
      expect(adminUnauthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      assertHardeningHeaders(adminUnauthRes, '/admin unauth');

      const adminAuthRes = await fetch(`${baseUrl}/admin`, {
        redirect: 'manual',
        headers: { Cookie: 'JSESSIONID=valid-session-1' },
      });
      expect(adminAuthRes.status).toBe(200);
      expect(adminAuthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      assertHardeningHeaders(adminAuthRes, '/admin auth');

      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`, { redirect: 'manual' });
      expect(csrfRes.status).toBe(200);
      expect(csrfRes.headers.get('cache-control')).toBe('no-store');
      expect(csrfRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      assertHardeningHeaders(csrfRes, '/api/auth/csrf');
    }, 30000);

    it('keeps proxy.ts + skipProxyUrlNormalize + fail-closed route.ts working in Next.js production HTTP runtime (QA02-R4-01 & QA02-R4-02)', async () => {
      const target = new URL(baseUrl);
      const sendRaw = (
        rawPath: string,
        rawHeaders: Record<string, string | string[]> = {},
      ): Promise<{ status: number; location: string | undefined; body: string }> =>
        new Promise((resolve, reject) => {
          const req = httpRequest(
            {
              host: target.hostname,
              port: Number(target.port),
              method: 'GET',
              path: rawPath,
              headers: { Host: target.host, ...rawHeaders },
            },
            (res) => {
              let data = '';
              res.on('data', (chunk) => {
                data += chunk;
              });
              res.on('end', () =>
                resolve({
                  status: res.statusCode ?? 0,
                  location: typeof res.headers.location === 'string' ? res.headers.location : undefined,
                  body: data,
                }),
              );
            },
          );
          req.on('error', reject);
          req.end();
        });

      memberPostsUpstreamUrls.length = 0;

      // 1. Valid queries (with and without client-spoofed/repeated/mixed-case x-wtc-raw-query): proxy strips spoofed header, matches request.url, canonicalizes to upstream
      const spoofedHeaders = {
        'x-wtc-raw-query': ['?mine=false', ''],
        'X-WtC-RaW-QuErY': '?size=999',
      };
      for (const rawPath of [
        '/api/member/posts',
        '/api/member/posts?',
        '/api/member/posts?mine=true',
        '/api/member/posts?size=1&mine=true',
      ]) {
        const res = await sendRaw(rawPath, spoofedHeaders);
        expect(res.status, rawPath).toBe(200);
      }
      expect(memberPostsUpstreamUrls).toEqual([
        '/api/member/posts',
        '/api/member/posts',
        '/api/member/posts?mine=true',
        '/api/member/posts?mine=true&size=1',
      ]);

      // 2. Empty separators with skipProxyUrlNormalize=true: proxy captures raw query, route.ts rejects 400 with 0 upstream hits
      memberPostsUpstreamUrls.length = 0;
      for (const badPath of [
        '/api/member/posts?&&',
        '/api/member/posts?mine=true&&size=1',
        '/api/member/posts?mine=false',
      ]) {
        const res = await sendRaw(badPath, { 'x-wtc-raw-query': '?mine=true' });
        expect(res.status, badPath).toBe(400);
        expect((JSON.parse(res.body) as { code?: string }).code, badPath).toBe('INVALID_QUERY');
      }
      expect(memberPostsUpstreamUrls).toEqual([]);

      // 3. QA02-R4-01 (bác bỏ): Next trailing-slash normalization trả 308 về URL sạch không mang query rác, 0 upstream hits trước redirect
      const slashRes = await sendRaw('/api/member/posts/?&&');
      expect(slashRes.status).toBe(308);
      expect(slashRes.location).toBe('/api/member/posts');
      expect(memberPostsUpstreamUrls).toEqual([]);

      const followRes = await sendRaw(slashRes.location!);
      expect(followRes.status).toBe(200);
      expect(memberPostsUpstreamUrls).toEqual(['/api/member/posts']);

      // 4. T35b 7 new routes in Next production HTTP runtime: canonicalized query, edge rejects, public cookie/Authorization stripped
      t35UpstreamLog.length = 0;
      const pubFeedRes = await sendRaw('/api/public/feed?cursor=abc_1&size=10', {
        Cookie: 'WTC_MEMBER_SESSION=secret-sess; JSESSIONID=admin-sess',
        Authorization: 'Bearer secret-token',
      });
      expect(pubFeedRes.status).toBe(200);
      expect(t35UpstreamLog[0]).toEqual({
        url: '/api/public/feed?size=10&cursor=abc_1',
        cookie: null,
        auth: null,
      });

      const pubMemberPostsRes = await sendRaw('/api/public/members/7/posts?size=5', {
        Cookie: 'WTC_MEMBER_SESSION=secret-sess',
        Authorization: 'Basic secret',
      });
      expect(pubMemberPostsRes.status).toBe(200);
      expect(t35UpstreamLog[1]).toEqual({
        url: '/api/public/members/7/posts?size=5',
        cookie: null,
        auth: null,
      });

      for (const badT35Path of [
        '/api/public/feed?cursor=',
        '/api/public/feed?size=',
        '/api/public/feed?&&',
        '/api/public/members/7/posts?cursor=',
        '/api/member/feed?cursor=',
        '/api/member/feed?size=',
        '/api/member/feed?&&',
        '/api/member/members/7/posts?cursor=',
        '/api/member/members/7/relation?foo=1',
      ]) {
        const res = await sendRaw(badT35Path);
        expect(res.status, badT35Path).toBe(400);
        expect((JSON.parse(res.body) as { code?: string }).code, badT35Path).toBe('INVALID_QUERY');
      }
      expect(t35UpstreamLog).toHaveLength(2);
    }, 30000);
  },
);
