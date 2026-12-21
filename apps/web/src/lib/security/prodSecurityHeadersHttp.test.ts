import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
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

        res.writeHead(404, { 'Content-Type': 'application/problem+json' });
        res.end(JSON.stringify({ status: 404, code: 'NOT_FOUND' }));
      });

      await new Promise<void>((resolve) => backendServer.listen(0, '127.0.0.1', resolve));
      const backendAddr = backendServer.address();
      const backendPort = typeof backendAddr === 'object' && backendAddr ? backendAddr.port : 0;
      process.env.API_BASE_URL = `http://127.0.0.1:${backendPort}`;

      const require = createRequire(import.meta.url);
      const next = require(path.join(WEB_DIR, 'node_modules/next')) as (opts: {
        dev: boolean;
        dir: string;
      }) => typeof nextApp;
      nextApp = next({ dev: false, dir: WEB_DIR });
      await nextApp.prepare();
      const handler = nextApp.getRequestHandler();

      webServer = createServer((req, res) => handler(req, res));
      await new Promise<void>((resolve) => webServer.listen(0, '127.0.0.1', resolve));
      const webAddr = webServer.address();
      const webPort = typeof webAddr === 'object' && webAddr ? webAddr.port : 0;
      baseUrl = `http://127.0.0.1:${webPort}`;
      process.env.WEB_ORIGIN = baseUrl;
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
  },
);
