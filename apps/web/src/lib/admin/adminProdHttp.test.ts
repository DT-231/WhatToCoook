import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(import.meta.dirname, '../../..');
const BUILD_ID_PATH = path.join(WEB_DIR, '.next/BUILD_ID');
const runProdHttpRegression =
  process.env.WTC_PROD_HTTP_TEST === '1' && existsSync(BUILD_ID_PATH);

const CHROME_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

describe.skipIf(!runProdHttpRegression)(
  'Production Next.js HTTP status regression for /admin boundary (T21-QA01)',
  () => {
    type BackendMode =
      | 'unauthenticated'
      | 'authenticated'
      | 'forbidden_403'
      | 'forbidden_role'
      | 'upstream_503';

    type PolicyFaultMode = 'none' | 'detail_503' | 'version_503';

    let backendMode: BackendMode = 'unauthenticated';
    let policyFaultMode: PolicyFaultMode = 'none';
    let backendServer: Server;
    let backendPort = 0;
    let backendListening = false;
    let webServer: Server;
    let baseUrl = '';
    let nextApp: { prepare(): Promise<void>; getRequestHandler(): (req: unknown, res: unknown) => void; close?: () => Promise<void> };
    let originalApiBaseUrl: string | undefined;
    let originalWebOrigin: string | undefined;

    function createBackendServer(): Server {
      return createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        const cookie = req.headers.cookie || '';

        if (url.pathname === '/api/auth/csrf') {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': 'XSRF-TOKEN=csrf-tok-1; Path=/; SameSite=Lax',
          });
          res.end(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'csrf-tok-1' }));
          return;
        }

        if (url.pathname === '/api/auth/login' && req.method === 'POST') {
          if (req.headers['x-xsrf-token'] !== 'csrf-tok-1') {
            res.writeHead(403, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 403, code: 'FORBIDDEN' }));
            return;
          }
          backendMode = 'authenticated';
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': 'JSESSIONID=valid-session-1; Path=/; HttpOnly; SameSite=Lax',
          });
          res.end(JSON.stringify({ username: 'po-owner', roles: ['ROLE_ADMIN'] }));
          return;
        }

        if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
          backendMode = 'unauthenticated';
          res.writeHead(204, {
            'Set-Cookie': 'JSESSIONID=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
          });
          res.end();
          return;
        }

        if (url.pathname === '/api/auth/me') {
          if (backendMode === 'upstream_503') {
            res.writeHead(503, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 503, code: 'UNAVAILABLE' }));
            return;
          }
          if (backendMode === 'forbidden_403') {
            res.writeHead(403, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 403, code: 'FORBIDDEN' }));
            return;
          }
          if (backendMode === 'forbidden_role') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ username: 'guest@whattocook.vn', roles: ['ROLE_USER'] }));
            return;
          }
          if (backendMode === 'authenticated' && cookie.includes('JSESSIONID=valid-session-1')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ username: 'po-owner', roles: ['ROLE_ADMIN'] }));
            return;
          }
          res.writeHead(401, { 'Content-Type': 'application/problem+json' });
          res.end(JSON.stringify({ status: 401, code: 'UNAUTHORIZED' }));
          return;
        }

        if (url.pathname === '/api/public/catalog') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ingredients: [], units: [], cuisines: [] }));
          return;
        }

        if (url.pathname === '/api/admin/policies/terms') {
          if (policyFaultMode === 'detail_503') {
            res.writeHead(503, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 503, code: 'UNAVAILABLE' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              type: 'terms',
              locale: 'vi',
              pageVersion: 2,
              published: null,
              draft: {
                id: 1,
                type: 'terms',
                locale: 'vi',
                title: 'Điều khoản',
                bodyMarkdown: '# Mục 1\n\nNội dung.',
                changeSummary: null,
                status: 'draft',
                versionNumber: null,
                effectiveFrom: null,
                createdBy: 'po-owner',
                publishedBy: null,
                publishedAt: null,
                createdAt: '2026-12-21T05:00:00Z',
                updatedAt: '2026-12-21T05:00:00Z',
                version: 0,
              },
            }),
          );
          return;
        }

        if (url.pathname === '/api/admin/policies/terms/versions/1') {
          if (policyFaultMode === 'version_503') {
            res.writeHead(503, { 'Content-Type': 'application/problem+json' });
            res.end(JSON.stringify({ status: 503, code: 'UNAVAILABLE' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 1,
              type: 'terms',
              locale: 'vi',
              title: 'Điều khoản',
              bodyMarkdown: '# Mục 1\n\nNội dung.',
              changeSummary: null,
              status: 'draft',
              versionNumber: null,
              effectiveFrom: null,
              createdBy: 'po-owner',
              publishedBy: null,
              publishedAt: null,
              createdAt: '2026-12-21T05:00:00Z',
              updatedAt: '2026-12-21T05:00:00Z',
              version: 0,
            }),
          );
          return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 404 }));
      });
    }

    beforeAll(async () => {
      originalApiBaseUrl = process.env.API_BASE_URL;
      originalWebOrigin = process.env.WEB_ORIGIN;
      backendServer = createBackendServer();
      await new Promise<void>((resolve) => backendServer.listen(0, '127.0.0.1', resolve));
      backendListening = true;
      const addr = backendServer.address();
      backendPort = typeof addr === 'object' && addr ? addr.port : 0;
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
      if (backendListening) {
        await new Promise<void>((resolve) => backendServer.close(() => resolve()));
      }
      await nextApp.close?.();
    });

    it('returns real HTTP 403 on forbidden, HTTP 500 on upstream/down errors, and preserves auth/login/logout without redirect loops', async () => {
      // 1. Unauthenticated -> 307 redirect -> /admin/login 200 (no loop)
      backendMode = 'unauthenticated';
      const unauthRes = await fetch(`${baseUrl}/admin`, { redirect: 'manual' });
      expect(unauthRes.status).toBe(307);
      expect(unauthRes.headers.get('location')).toBe('/admin/login?next=%2Fadmin');
      expect(unauthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

      const loginPageRes = await fetch(`${baseUrl}${unauthRes.headers.get('location')}`, {
        redirect: 'manual',
      });
      expect(loginPageRes.status).toBe(200);
      expect(loginPageRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(await loginPageRes.text()).toContain('Đăng nhập quản trị');

      // 2. /api/auth/me 403 -> real HTTP 403 on protected admin URLs & login
      backendMode = 'forbidden_403';
      for (const p of ['/admin', '/admin/recipes', '/admin/catalog', '/admin/login']) {
        const res403 = await fetch(`${baseUrl}${p}`, {
          redirect: 'manual',
          headers: CHROME_HEADERS,
        });
        expect(res403.status, `path=${p}`).toBe(403);
        expect(res403.headers.get('x-robots-tag')).toBe('noindex, nofollow');
        const payload = await res403.text();
        expect(payload).toContain('AdminForbiddenView');
      }

      // 3. /api/auth/me 200 without ROLE_ADMIN -> real HTTP 403 + username in payload
      backendMode = 'forbidden_role';
      const roleRes = await fetch(`${baseUrl}/admin`, {
        redirect: 'manual',
        headers: CHROME_HEADERS,
      });
      expect(roleRes.status).toBe(403);
      expect(await roleRes.text()).toContain('guest@whattocook.vn');

      // 4. Upstream 503 -> real HTTP 500 under both curl and Chrome UA; /admin/login remains 200
      backendMode = 'upstream_503';
      for (const headers of [{ 'User-Agent': 'curl/8.7.1' }, CHROME_HEADERS]) {
        const errRes = await fetch(`${baseUrl}/admin`, { redirect: 'manual', headers });
        expect(errRes.status).toBe(500);
        expect(errRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      }
      const loginErrRes = await fetch(`${baseUrl}/admin/login`, {
        redirect: 'manual',
        headers: CHROME_HEADERS,
      });
      expect(loginErrRes.status).toBe(200);
      expect(await loginErrRes.text()).toContain('Không kết nối được máy chủ quản trị');

      // 5. Backend closed (ECONNREFUSED) -> real HTTP 500 on protected URLs
      await new Promise<void>((resolve) => backendServer.close(() => resolve()));
      backendListening = false;
      for (const p of ['/admin', '/admin/recipes', '/admin/review']) {
        const downRes = await fetch(`${baseUrl}${p}`, {
          redirect: 'manual',
          headers: CHROME_HEADERS,
        });
        expect(downRes.status, `down path=${p}`).toBe(500);
        expect(downRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      }

      // 6. Backend up -> CSRF + login -> authenticated /admin 200 -> /admin/login 307 /admin -> logout -> 307
      backendServer = createBackendServer();
      await new Promise<void>((resolve) => backendServer.listen(backendPort, '127.0.0.1', resolve));
      backendListening = true;
      backendMode = 'unauthenticated';

      const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`);
      expect(csrfRes.status).toBe(200);
      const csrfJson = (await csrfRes.json()) as { token: string };
      const xsrfCookie =
        csrfRes.headers.getSetCookie().find((c) => c.startsWith('XSRF-TOKEN='))?.split(';')[0] ??
        'XSRF-TOKEN=csrf-tok-1';

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': csrfJson.token,
          Cookie: xsrfCookie,
        },
        body: JSON.stringify({ username: 'po-owner', password: 'password-15-chars' }),
      });
      expect(loginRes.status).toBe(200);
      const sessionCookie = loginRes.headers
        .getSetCookie()
        .find((c) => c.startsWith('JSESSIONID='))
        ?.split(';')[0];
      expect(sessionCookie).toBeDefined();

      const cookieHeader = `${xsrfCookie}; ${sessionCookie}`;
      const authRes = await fetch(`${baseUrl}/admin`, {
        redirect: 'manual',
        headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
      });
      expect(authRes.status).toBe(200);
      expect(authRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const authHtml = await authRes.text();
      expect(authHtml).toContain('po-owner');
      expect(authHtml).toContain('Đăng xuất');

      // 6b. Authenticated admin policy SSR routes return 200 on normal data and real HTTP 500 on upstream failure (T19-QA03)
      for (const p of [
        '/admin/policies/terms',
        '/admin/policies/terms/preview',
        '/admin/policies/terms/preview?versionId=1',
      ]) {
        const okRes = await fetch(`${baseUrl}${p}`, {
          redirect: 'manual',
          headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
        });
        expect(okRes.status, `ok policy path=${p}`).toBe(200);
        expect(okRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      }

      policyFaultMode = 'detail_503';
      for (const p of ['/admin/policies/terms', '/admin/policies/terms/preview']) {
        const errRes = await fetch(`${baseUrl}${p}`, {
          redirect: 'manual',
          headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
        });
        expect(errRes.status, `detail 503 policy path=${p}`).toBe(500);
        expect(errRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      }

      policyFaultMode = 'version_503';
      const versionErrRes = await fetch(`${baseUrl}/admin/policies/terms/preview?versionId=1`, {
        redirect: 'manual',
        headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
      });
      expect(versionErrRes.status).toBe(500);
      expect(versionErrRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      policyFaultMode = 'none';

      const loginWhenAuthRes = await fetch(`${baseUrl}/admin/login?next=%2Fadmin`, {
        redirect: 'manual',
        headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
      });
      expect(loginWhenAuthRes.status).toBe(307);
      expect(loginWhenAuthRes.headers.get('location')).toBe('/admin');

      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'X-XSRF-TOKEN': csrfJson.token,
          Cookie: cookieHeader,
        },
      });
      expect(logoutRes.status).toBe(204);

      const postLogoutRes = await fetch(`${baseUrl}/admin`, {
        redirect: 'manual',
        headers: { ...CHROME_HEADERS, Cookie: cookieHeader },
      });
      expect(postLogoutRes.status).toBe(307);
      expect(postLogoutRes.headers.get('location')).toBe('/admin/login?next=%2Fadmin&expired=1');
    }, 30000);
  },
);
