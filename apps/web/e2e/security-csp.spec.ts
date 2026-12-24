import { expect, test, type Page } from '@playwright/test';

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const EXPECTED_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

function isAllowedLocalOrInlineRequest(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === EXPECTED_ORIGIN || parsed.protocol === 'data:' || parsed.protocol === 'blob:';
  } catch {
    return false;
  }
}

type CspViolationRecord = {
  blockedURI: string;
  violatedDirective: string;
  effectiveDirective: string;
  disposition: string;
  sourceFile: string;
};

async function attachGuards(page: Page) {
  const cspViolations: CspViolationRecord[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const unexpectedHttpErrors: string[] = [];
  let expectIntentional404 = false;

  await page.exposeFunction('__recordCspViolation', (v: CspViolationRecord) => {
    cspViolations.push(v);
  });

  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const fn = (window as unknown as { __recordCspViolation?: (v: CspViolationRecord) => void })
        .__recordCspViolation;
      if (fn) {
        fn({
          blockedURI: e.blockedURI,
          violatedDirective: e.violatedDirective,
          effectiveDirective: e.effectiveDirective,
          disposition: e.disposition,
          sourceFile: e.sourceFile,
        });
      }
    });
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      const locUrl = msg.location()?.url ?? '';
      const isFavicon404 =
        text.includes('404 (Not Found)') && locUrl.endsWith('/favicon.ico');
      if (
        (expectIntentional404 || isFavicon404) &&
        text.includes('404 (Not Found)') &&
        !/Content[- ]Security[- ]Policy|Refused to/i.test(text)
      ) {
        return;
      }
      consoleErrors.push(`${text}${locUrl ? ` (${locUrl})` : ''}`);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });
  page.on('request', (req) => {
    const reqUrl = req.url();
    if (!isAllowedLocalOrInlineRequest(reqUrl)) {
      externalRequests.push(reqUrl);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !expectIntentional404) {
      // /favicon.ico has no file in public/ yet; only flag app/asset/API errors
      const resPath = new URL(res.url()).pathname;
      if (resPath !== '/favicon.ico') {
        unexpectedHttpErrors.push(`${res.status()} ${resPath}`);
      }
    }
  });

  return {
    setIntentional404(val: boolean) {
      expectIntentional404 = val;
    },
    assertClean(label: string) {
      expect(cspViolations, `${label}: CSP violations`).toEqual([]);
      expect(pageErrors, `${label}: page errors`).toEqual([]);
      expect(consoleErrors, `${label}: console errors`).toEqual([]);
      expect(externalRequests, `${label}: external requests`).toEqual([]);
      expect(unexpectedHttpErrors, `${label}: unexpected HTTP >=400 responses`).toEqual([]);
    },
  };
}

function assertDocumentSecurityHeaders(headers: Record<string, string>, label: string) {
  expect(headers['x-content-type-options'], `${label}: nosniff`).toBe('nosniff');
  expect(headers['referrer-policy'], `${label}: referrer-policy`).toBe(
    'strict-origin-when-cross-origin',
  );
  expect(headers['x-frame-options'], `${label}: x-frame-options`).toBe('DENY');
  expect(headers['permissions-policy'], `${label}: permissions-policy`).toBe(
    'camera=(), microphone=(), geolocation=()',
  );
  expect(headers['strict-transport-security'], `${label}: hsts`).toBe(
    'max-age=31536000; includeSubDomains',
  );
  const cspHeader =
    process.env.EXPECT_CSP_ENFORCE === '1'
      ? headers['content-security-policy']
      : headers['content-security-policy-report-only'];
  expect(cspHeader, `${label}: CSP header`).toBeTruthy();
  expect(cspHeader).toContain("default-src 'self'");
  expect(cspHeader).toContain("script-src 'self' 'unsafe-inline'");
  expect(cspHeader).toContain("img-src 'self'");
  expect(cspHeader).toContain('frame-src https://www.youtube-nocookie.com https://www.tiktok.com');
  expect(cspHeader).not.toContain('unsafe-eval');
}

const VIEWPORTS = [
  { name: 'desktop-1280', width: 1280, height: 900 },
  { name: 'mobile-375', width: 375, height: 812 },
] as const;

for (const vp of VIEWPORTS) {
  test(`${vp.name}: public VI/EN, results, detail, 404, and admin pages pass browser CSP and security headers`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const guards = await attachGuards(page);

    // 1. VI & EN Home (fonts, static figma icons/hero, hydration, kitchen localStorage)
    for (const locale of ['vi', 'en'] as const) {
      const res = await page.goto(`/${locale}`);
      expect(res?.status()).toBe(200);
      assertDocumentSecurityHeaders(res!.headers(), `${vp.name}/${locale}`);
      await expect(page.getByRole('combobox')).toBeVisible();

      const assetsOk = await page.evaluate(async () => {
        await document.fonts.ready;
        const imgs = Array.from(document.querySelectorAll('img'));
        return {
          fontCount: document.fonts.size,
          brokenImgs: imgs
            .filter((img) => img.getClientRects().length > 0 && (!img.complete || img.naturalWidth === 0))
            .map((i) => i.currentSrc || i.src),
        };
      });
      expect(assetsOk.fontCount).toBeGreaterThan(0);
      expect(assetsOk.brokenImgs).toEqual([]);
    }

    // 2. Results (VI & EN)
    for (const locale of ['vi', 'en'] as const) {
      const res = await page.goto(`/${locale}/results?i=trung-ga,ca-chua&off=nuoc-mam`);
      expect(res?.status()).toBe(200);
      assertDocumentSecurityHeaders(res!.headers(), `${vp.name}/${locale}/results`);
      expect(res!.headers()['x-robots-tag']).toBe('noindex, follow');
      await expect(page.locator('article[data-recipe-id="canh-ca-chua-trung"]')).toBeVisible();
    }

    // 3. Detail SSR (VI & EN) + JSON-LD + analytics view tracker
    for (const locale of ['vi', 'en'] as const) {
      const res = await page.goto(`/${locale}/recipes/canh-ca-chua-trung`);
      expect(res?.status()).toBe(200);
      assertDocumentSecurityHeaders(res!.headers(), `${vp.name}/${locale}/detail`);
      await expect(page.locator('[data-recipe-detail="true"]')).toBeVisible();
      const ldJsonText = await page.locator('script[type="application/ld+json"]').textContent();
      expect(() => JSON.parse(ldJsonText || '')).not.toThrow();
    }

    // 4. 404 (localized & root not-found)
    guards.setIntentional404(true);
    const notFoundLocaleRes = await page.goto('/vi/does-not-exist-404');
    expect(notFoundLocaleRes?.status()).toBe(404);
    assertDocumentSecurityHeaders(notFoundLocaleRes!.headers(), `${vp.name}/vi/404`);

    const notFoundRootRes = await page.goto('/nonexistent-root-404');
    expect(notFoundRootRes?.status()).toBe(404);
    assertDocumentSecurityHeaders(notFoundRootRes!.headers(), `${vp.name}/root/404`);
    guards.setIntentional404(false);

    // 5. Admin Login + CSRF + Session Login -> Admin Pages (including AnalyticsBarChart inline style)
    const loginPageRes = await page.goto('/admin/login');
    expect(loginPageRes?.status()).toBe(200);
    assertDocumentSecurityHeaders(loginPageRes!.headers(), `${vp.name}/admin/login`);
    expect(loginPageRes!.headers()['x-robots-tag']).toBe('noindex, nofollow');

    await page.locator('#admin-username').fill('e2e-admin');
    await page.locator('#admin-password').fill('e2e-test-pass-15ch');
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(/\/admin$/);

    const adminPaths = [
      '/admin',
      '/admin/recipes',
      '/admin/recipes/new',
      '/admin/recipes/canh-ca-chua-trung',
      '/admin/recipes/canh-ca-chua-trung/preview',
      '/admin/catalog',
      '/admin/review',
      '/admin/review/canh-ca-chua-trung',
      '/admin/history',
      '/admin/analytics',
      '/admin/analytics/canh-ca-chua-trung',
    ];

    for (const adminPath of adminPaths) {
      const res = await page.goto(adminPath);
      expect(res?.status(), `admin path=${adminPath}`).toBe(200);
      assertDocumentSecurityHeaders(res!.headers(), `${vp.name}${adminPath}`);
      expect(res!.headers()['x-robots-tag']).toBe('noindex, nofollow');
      await expect(page.locator('main, [role="main"], h1').first()).toBeVisible();
    }

    guards.assertClean(vp.name);
  });
}
