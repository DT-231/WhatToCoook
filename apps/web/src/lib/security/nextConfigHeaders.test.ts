import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../../../next.config';

type HeaderEntry = { key: string; value: string };
type HeaderRule = { source: string; headers: HeaderEntry[] };

async function getRules(): Promise<HeaderRule[]> {
  return (await config.headers?.()) ?? [];
}

function getGlobalHeaderMap(rules: HeaderRule[]): Map<string, string> {
  const globalRule = rules.find((r) => r.source === '/:path*');
  expect(globalRule, 'global /:path* header rule must exist').toBeDefined();
  return new Map(globalRule!.headers.map((h) => [h.key, h.value]));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('next.config.ts security headers and CSP switch (T23 SEC-03/SEC-04)', () => {
  it('emits required hardening headers and Content-Security-Policy-Report-Only by default in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CSP_ENFORCE', undefined as unknown as string);
    delete process.env.CSP_ENFORCE;

    const rules = await getRules();
    const headers = getGlobalHeaderMap(rules);

    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=()');
    expect(headers.get('Strict-Transport-Security')).toBe('max-age=31536000; includeSubDomains');

    expect(headers.has('Content-Security-Policy')).toBe(false);
    const csp = headers.get('Content-Security-Policy-Report-Only');
    expect(csp).toBeDefined();

    const directives = csp!.split(';').map((d) => d.trim());
    expect(directives).toContain("default-src 'self'");
    expect(directives).toContain("script-src 'self' 'unsafe-inline'");
    expect(directives).toContain("style-src 'self' 'unsafe-inline'");
    expect(directives).toContain("img-src 'self'");
    expect(directives).toContain("font-src 'self'");
    expect(directives).toContain("connect-src 'self'");
    expect(directives).toContain("object-src 'none'");
    expect(directives).toContain("frame-src https://www.youtube-nocookie.com https://www.tiktok.com");
    expect(directives).toContain("base-uri 'self'");
    expect(directives).toContain("form-action 'self'");
    expect(directives).toContain("frame-ancestors 'none'");

    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
    expect(csp).not.toContain('report-uri');
    expect(csp).not.toContain('report-to');
  });

  it('keeps Report-Only for false or non-true CSP_ENFORCE values and switches to enforcing when CSP_ENFORCE=true', async () => {
    vi.stubEnv('NODE_ENV', 'production');

    for (const val of ['false', '', '0', 'yes', 'enforce']) {
      vi.stubEnv('CSP_ENFORCE', val);
      const headers = getGlobalHeaderMap(await getRules());
      expect(headers.has('Content-Security-Policy-Report-Only'), `CSP_ENFORCE=${val}`).toBe(true);
      expect(headers.has('Content-Security-Policy'), `CSP_ENFORCE=${val}`).toBe(false);
    }

    for (const val of ['true', ' TRUE ', 'True']) {
      vi.stubEnv('CSP_ENFORCE', val);
      const headers = getGlobalHeaderMap(await getRules());
      expect(headers.has('Content-Security-Policy'), `CSP_ENFORCE=${val}`).toBe(true);
      expect(headers.has('Content-Security-Policy-Report-Only'), `CSP_ENFORCE=${val}`).toBe(false);
    }
  });

  it('omits HSTS and allows dev-only unsafe-eval when NODE_ENV=development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    delete process.env.CSP_ENFORCE;

    const headers = getGlobalHeaderMap(await getRules());
    expect(headers.has('Strict-Transport-Security')).toBe(false);
    const csp = headers.get('Content-Security-Policy-Report-Only') ?? '';
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
  });

  it('preserves T21 SEO headers, root redirect, and authInterrupts', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const rules = await getRules();

    const bySource = new Map(rules.map((r) => [r.source, r.headers]));
    expect(bySource.get('/sitemap.xml')).toEqual([{ key: 'Cache-Control', value: 'no-store' }]);
    expect(bySource.get('/:locale/results')).toEqual([
      { key: 'X-Robots-Tag', value: 'noindex, follow' },
    ]);
    for (const adminSrc of ['/admin', '/admin/:path*', '/api/admin/:path*', '/api/auth/:path*']) {
      expect(bySource.get(adminSrc)).toEqual([{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]);
    }

    for (const memberPage of [
      '/:locale/login',
      '/:locale/register',
      '/:locale/forgot-password',
      '/:locale/account',
      '/:locale/my-posts',
      '/:locale/members/:path*',
      '/:locale/posts/new',
      '/:locale/posts/:id/edit',
    ]) {
      expect(bySource.get(memberPage)).toEqual([
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'no-store' },
      ]);
    }

    for (const tokenPage of ['/:locale/verify-email', '/:locale/reset-password', '/api/member/:path*']) {
      expect(bySource.get(tokenPage)).toEqual([
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'no-store' },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ]);
    }

    expect(config.experimental?.authInterrupts).toBe(true);
    expect(await config.redirects?.()).toEqual([
      { source: '/', destination: '/vi', permanent: false },
    ]);
  });
});
