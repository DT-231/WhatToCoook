import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const SCREENSHOT_DIR =
  process.env.T22_SCREENSHOT_DIR ||
  path.resolve(process.cwd(), 'test-results', 't22-screenshots');

const VIEWPORT_CASES = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

const LOCALE_CASES = [
  {
    locale: 'vi' as const,
    otherLocale: 'en' as const,
    eggQuery: 'trứng',
    tomatoQuery: 'cà chua',
    fishSaucePattern: /Nước mắm/i,
    emptyCuisinePattern: /Món Hàn/i,
    msg02Pattern: /Chưa tìm thấy món phù hợp/i,
    msg03Pattern: /Không tải được dữ liệu/i,
    retryPattern: /Thử lại/i,
    missingOneBadge: /Thiếu 1 nguyên liệu/i,
    translatedHeadingEn: /Recipe details|Ingredients needed|Missing/i,
  },
  {
    locale: 'en' as const,
    otherLocale: 'vi' as const,
    eggQuery: 'egg',
    tomatoQuery: 'tomato',
    fishSaucePattern: /Fish sauce/i,
    emptyCuisinePattern: /Korean/i,
    msg02Pattern: /No matching recipes found/i,
    msg03Pattern: /Couldn't load data/i,
    retryPattern: /Retry/i,
    missingOneBadge: /Missing 1 ingredient/i,
    translatedHeadingVi: /Chi tiết món|Nguyên liệu cần có|Còn thiếu/i,
  },
];

async function setMockFaultMode(
  mode: 'normal' | 'catalog-503' | 'catalog-503-once' | 'match-503' | 'match-503-once' | 'detail-503-once',
) {
  const res = await fetch(`${API_BASE}/__e2e/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}

async function resetMockViews(): Promise<void> {
  await fetch(`${API_BASE}/__e2e/views`, { method: 'DELETE' });
}

async function getMockViews(): Promise<Array<{ recipeId: string | null; sessionId: string | null }>> {
  const res = await fetch(`${API_BASE}/__e2e/views`);
  const data = (await res.json()) as { views: Array<{ recipeId: string | null; sessionId: string | null }> };
  return data.views;
}

async function saveNamedScreenshot(page: Page, filename: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

async function pickIngredientViaCombobox(page: Page, query: string) {
  const combobox = page.getByRole('combobox');
  await combobox.click();
  await combobox.fill(query);
  const firstOption = page.getByRole('option').first();
  await expect(firstOption).toBeVisible();
  await firstOption.click();
}

async function expectZeroHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth, `${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`).toBeLessThanOrEqual(
    metrics.innerWidth,
  );
}

async function expectInteractiveTargetsAtLeast44(page: Page, label: string) {
  const smallTargets = await page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll('a, button, input, select, textarea, [role="combobox"], [role="button"]'),
    );
    const bad: Array<{ tag: string; text: string; width: number; height: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.classList.contains('sr-only')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return bad;
  });
  expect(smallTargets, `${label}: interactive targets smaller than 44px`).toEqual([]);
}

async function expectAxeCleanWcag21AA(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    severe,
    `${label}: serious/critical axe violations: ${JSON.stringify(
      severe.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    )}`,
  ).toEqual([]);
}

async function expectFocusVisibleRing(locator: Locator, label: string) {
  await expect(locator, `${label}: focus`).toBeFocused();
  const focusStyle = await locator.evaluate((el) => {
    const cs = window.getComputedStyle(el);
    return {
      matchesFocusVisible: el.matches(':focus-visible'),
      outlineStyle: cs.outlineStyle,
      outlineWidth: parseFloat(cs.outlineWidth || '0'),
    };
  });
  expect(focusStyle.matchesFocusVisible, `${label} :focus-visible`).toBe(true);
  expect(focusStyle.outlineStyle, `${label} outlineStyle`).not.toBe('none');
  expect(focusStyle.outlineWidth, `${label} outlineWidth`).toBeGreaterThanOrEqual(2);
}

test.beforeEach(async () => {
  await setMockFaultMode('normal');
  await resetMockViews();
});

test.describe('T22 core E2E flows across 3 viewports x 2 locales', () => {
  for (const vp of VIEWPORT_CASES) {
    for (const lc of LOCALE_CASES) {
      test(`${vp.name} x ${lc.locale}: pick 2 ingredients, turn off fish sauce, results, detail, locale switch preserves state`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        // 1. Home
        await page.goto(`/${lc.locale}`);
        await expect(page.getByRole('combobox')).toBeVisible();
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/${lc.locale}$`));
        await expectZeroHorizontalOverflow(page, `${vp.name}/${lc.locale}/home-initial`);
        await expectInteractiveTargetsAtLeast44(page, `${vp.name}/${lc.locale}/home`);

        // Pick 2 ingredients
        await pickIngredientViaCombobox(page, lc.eggQuery);
        await pickIngredientViaCombobox(page, lc.tomatoQuery);

        // Turn off fish sauce
        const fishSauceBtn = page.getByRole('button', { name: lc.fishSaucePattern });
        await expect(fishSauceBtn).toHaveAttribute('aria-pressed', 'true');
        await fishSauceBtn.click();
        await expect(fishSauceBtn).toHaveAttribute('aria-pressed', 'false');

        await expectZeroHorizontalOverflow(page, `${vp.name}/${lc.locale}/home-selected`);
        if (lc.locale === 'vi' || vp.width === 375) {
          await saveNamedScreenshot(page, `home-${lc.locale}-${vp.name}.png`);
        }

        // Verify Home axe on initial & interactive state
        await expectAxeCleanWcag21AA(page, `${vp.name}/${lc.locale}/home`);

        // 2. Results
        const submitBtn = page.locator('button[data-results-href]');
        await expect(submitBtn).toBeEnabled();
        await submitBtn.click();

        await page.waitForURL(new RegExp(`/${lc.locale}/results`));
        const recipeCard = page.locator('article[data-recipe-id="canh-ca-chua-trung"]');
        await expect(recipeCard).toBeVisible();
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/i);
        await expectZeroHorizontalOverflow(page, `${vp.name}/${lc.locale}/results`);
        await expectInteractiveTargetsAtLeast44(page, `${vp.name}/${lc.locale}/results`);
        await expectAxeCleanWcag21AA(page, `${vp.name}/${lc.locale}/results`);

        if (lc.locale === 'vi' || vp.width === 375) {
          await saveNamedScreenshot(page, `results-${lc.locale}-${vp.name}.png`);
        }

        // 3. Detail + T20 view tracking + T21 JSON-LD / canonical
        await recipeCard.locator('a').first().click();
        await page.waitForURL(new RegExp(`/${lc.locale}/recipes/canh-ca-chua-trung`));

        await expect(page.locator('[data-recipe-detail="true"]')).toBeVisible();
        await expect(page.locator('[data-missing-summary="true"]')).toBeVisible();
        await expect(page.locator('[data-missing-item="nuoc-mam"]')).toBeVisible();
        await expect(
          page.locator('[data-ingredient-id="nuoc-mam"][data-ingredient-status="missing"]'),
        ).toBeVisible();
        await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(1);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          /\/vi\/recipes\/canh-ca-chua-trung$/,
        );

        await expectZeroHorizontalOverflow(page, `${vp.name}/${lc.locale}/detail`);
        await expectInteractiveTargetsAtLeast44(page, `${vp.name}/${lc.locale}/detail`);
        await expectAxeCleanWcag21AA(page, `${vp.name}/${lc.locale}/detail`);

        // Confirm T20 view tracking fired once
        await expect
          .poll(async () => (await getMockViews()).filter((v) => v.recipeId === 'canh-ca-chua-trung').length)
          .toBeGreaterThanOrEqual(1);

        if (lc.locale === 'vi' || vp.width === 375) {
          await saveNamedScreenshot(page, `detail-${lc.locale}-${vp.name}.png`);
        }

        // 4. Switch locale and verify preserved kitchen choices + translated UI + untranslated recipe body (US-18)
        const switchBtn = page
          .getByRole('contentinfo')
          .locator(`[data-locale-switch="${lc.otherLocale}"]`);
        await switchBtn.click();
        await page.waitForURL(new RegExp(`/${lc.otherLocale}/recipes/canh-ca-chua-trung`));

        const urlAfterSwitch = new URL(page.url());
        expect(urlAfterSwitch.searchParams.get('i')).toContain('trung-ga');
        expect(urlAfterSwitch.searchParams.get('i')).toContain('ca-chua');
        expect(urlAfterSwitch.searchParams.get('off')).toContain('nuoc-mam');
        // Recipe title remains original VI per US-18
        await expect(page.getByRole('heading', { level: 1 })).toContainText('Canh cà chua trứng');
        await expect(page.locator('[data-missing-item="nuoc-mam"]')).toBeVisible();
        await expectZeroHorizontalOverflow(page, `${vp.name}/${lc.otherLocale}/detail-after-switch`);

        // Also verify Results locale switch preserves URL choices
        await page.goto(`/${lc.locale}/results?i=trung-ga,ca-chua&off=nuoc-mam`);
        await page
          .getByRole('contentinfo')
          .locator(`[data-locale-switch="${lc.otherLocale}"]`)
          .click();
        await page.waitForURL(new RegExp(`/${lc.otherLocale}/results`));
        await expect(page.locator('html')).toHaveAttribute('lang', lc.otherLocale);
        const resultsUrl = new URL(page.url());
        expect(resultsUrl.searchParams.get('i')).toContain('trung-ga');
        expect(resultsUrl.searchParams.get('off')).toContain('nuoc-mam');
        await expect(page.locator('article[data-recipe-id="canh-ca-chua-trung"]').first()).toBeVisible();

        // Also verify Home locale switch preserves localStorage choices across locales
        await page.goto(`/${lc.otherLocale}`);
        await expect(page.getByRole('button', { name: /Nước mắm|Fish sauce/i })).toHaveAttribute(
          'aria-pressed',
          'false',
        );
        await expect(page.locator('button[data-results-href]')).toBeEnabled();
      });
    }
  }
});

test.describe('T22 Accessibility, Motion, Zoom 200%, and Error States', () => {
  test('Keyboard navigation, skip-to-content link, combobox ArrowDown/Enter, focus-visible', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vi');

    // Tab once -> Skip to content link receives visible focus
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: /Bỏ qua tới nội dung chính/i });
    await expectFocusVisibleRing(skipLink, 'skip-link');

    // Activate skip link -> focuses main content
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    // Combobox keyboard flow: fill -> ArrowDown -> Enter selects option
    const combobox = page.getByRole('combobox');
    await combobox.focus();
    await combobox.fill('trứng');
    await expect(page.getByRole('option').first()).toBeVisible();
    await combobox.press('ArrowDown');
    await combobox.press('Enter');

    await expect(page.getByRole('button', { name: /Bỏ Trứng gà/i })).toBeVisible();

    // LocaleSwitch works via Space key
    const switchBtn = page.getByRole('banner').locator('[data-locale-switch="en"]');
    await switchBtn.focus();
    await page.keyboard.press('Space');
    await page.waitForURL(/\/en(?:\?|$)/);
  });

  test('prefers-reduced-motion: reduce disables transitions and hover transforms', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/vi');

    const switchBtn = page.getByRole('banner').locator('[data-locale-switch="en"]');
    await switchBtn.hover();
    const styles = await switchBtn.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return {
        transitionDuration: cs.transitionDuration,
        transform: cs.transform,
      };
    });
    expect(styles.transitionDuration === '0s' || styles.transitionDuration === '0ms').toBe(true);
    expect(styles.transform).toBe('none');
  });

  test('200% zoom reflow (640px CSS width equivalent of 1280px at 200%) has 0 horizontal overflow on all 3 pages', async ({
    page,
  }) => {
    // At 200% browser zoom on a 1280px desktop screen, the layout viewport is 640px wide
    await page.setViewportSize({ width: 640, height: 480 });

    await page.goto('/vi');
    await expectZeroHorizontalOverflow(page, 'zoom-200-home-vi');
    await expectAxeCleanWcag21AA(page, 'zoom-200-home-vi');

    await page.goto('/vi/results?i=trung-ga,ca-chua&off=nuoc-mam');
    await expectZeroHorizontalOverflow(page, 'zoom-200-results-vi');
    await expectAxeCleanWcag21AA(page, 'zoom-200-results-vi');

    await page.goto('/vi/recipes/canh-ca-chua-trung?i=trung-ga,ca-chua&off=nuoc-mam&missing=nuoc-mam');
    await expectZeroHorizontalOverflow(page, 'zoom-200-detail-vi');
    await expectAxeCleanWcag21AA(page, 'zoom-200-detail-vi');
  });

  test('Empty MSG-02 vs Network Error MSG-03 and Retry recovery', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    // MSG-02 empty state on Korean cuisine filter (0 recipes in fixture)
    await page.goto('/vi/results?i=trung-ga,ca-chua&cuisine=han');
    await expect(page.getByText(/Chưa có món để hiển thị với lựa chọn này/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Thử lại/i })).toHaveCount(0);
    await saveNamedScreenshot(page, 'results-empty-msg02-vi-375.png');

    // MSG-03 network/backend error on Results + Retry recovery
    await setMockFaultMode('match-503-once');
    await page.goto('/vi/results?i=trung-ga,ca-chua&off=nuoc-mam');
    await expect(page.locator('#main-content').getByRole('alert')).toContainText(
      /Chưa tải được dữ liệu/i,
    );
    await expect(page.getByRole('button', { name: /Thử lại/i })).toBeVisible();
    await saveNamedScreenshot(page, 'results-error-msg03-vi-375.png');

    await page.getByRole('button', { name: /Thử lại/i }).click();
    await expect(page.locator('article[data-recipe-id="canh-ca-chua-trung"]')).toBeVisible();

    // MSG-03 on Home catalog load failure + Retry recovery
    await setMockFaultMode('catalog-503-once');
    await page.goto('/en');
    await expect(page.locator('#main-content').getByRole('alert')).toContainText(
      /Could not load data/i,
    );
    await page.getByRole('button', { name: /Try again/i }).click();
    await expect(page.getByRole('combobox')).toBeVisible();

    // 404 detail MSG-04
    await page.goto('/vi/recipes/does-not-exist-404');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      /Nội dung không còn khả dụng/i,
    );
  });
});

test.describe('T28 Hero image optimization', () => {
  test('SSR HTML includes hero picture without data URI, and >=768px renders hero with JS disabled', async ({
    browser,
    request,
  }) => {
    const ssrRes = await request.get('/vi');
    expect(ssrRes.status()).toBe(200);
    const ssrHtml = await ssrRes.text();
    expect(ssrHtml).toContain('<picture>');
    expect(ssrHtml).toContain('hero-salad-512.avif');
    expect(ssrHtml).toContain('hero-salad-512.webp');
    expect(ssrHtml).toContain('src="/figma/hero-placeholder.svg"');
    expect(ssrHtml).not.toContain('data:image/');

    for (const vp of [
      { width: 1280, height: 900 },
      { width: 768, height: 1024 },
    ]) {
      const ctx = await browser.newContext({ viewport: vp, javaScriptEnabled: false });
      const page = await ctx.newPage();
      const heroRequests: string[] = [];
      page.on('request', (req) => {
        if (req.url().includes('hero-salad') || req.url().includes('hero-placeholder')) {
          heroRequests.push(req.url());
        }
      });

      await page.goto('/vi');
      const heroImg = page.locator('img[alt="Tô salad rau củ tươi đầy màu sắc"]');
      await expect(heroImg).toBeVisible();
      const ready = await heroImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return {
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          currentSrc: img.currentSrc,
          srcAttr: img.getAttribute('src'),
        };
      });
      expect(ready.complete).toBe(true);
      expect(ready.naturalWidth).toBeGreaterThanOrEqual(512);
      expect(ready.srcAttr).toBe('/figma/hero-placeholder.svg');
      expect(ready.currentSrc).toMatch(/\/figma\/hero-salad-512\.(avif|webp)$/);
      expect(heroRequests).toHaveLength(1);
      expect(heroRequests[0]).toMatch(/\/figma\/hero-salad-512\.(avif|webp)$/);
      await ctx.close();
    }
  });

  test('375px mobile sends 0 hero-salad requests with valid img src and 0 console errors', async ({ page }) => {
    const heroRequests: string[] = [];
    const placeholderResponses: Array<{ url: string; status: number; bytes: number }> = [];
    const consoleErrors: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('hero-salad')) heroRequests.push(req.url());
    });
    page.on('response', async (res) => {
      if (res.url().includes('hero-placeholder')) {
        placeholderResponses.push({
          url: res.url(),
          status: res.status(),
          bytes: (await res.body()).byteLength,
        });
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.location()?.url?.endsWith('/favicon.ico')) {
        consoleErrors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/vi');
    await expect(page.getByRole('combobox')).toBeVisible();
    await page.waitForLoadState('networkidle');

    const mobileHeroImg = await page.locator('picture img').evaluate((el) => {
      const img = el as HTMLImageElement;
      return {
        srcAttr: img.getAttribute('src'),
        currentSrc: img.currentSrc,
      };
    });
    expect(mobileHeroImg.srcAttr).toBe('/figma/hero-placeholder.svg');
    expect(mobileHeroImg.currentSrc).toMatch(/\/figma\/hero-placeholder\.svg$/);
    if (placeholderResponses.length > 0) {
      expect(placeholderResponses[0].status).toBe(200);
      expect(placeholderResponses[0].bytes).toBeLessThanOrEqual(200);
    }
    expect(heroRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    await expectZeroHorizontalOverflow(page, 't28-mobile-375');
  });

  test('1280px desktop and 768px tablet load optimized hero image <= 60KB, >= 30% savings, 0 CLS, VI/EN alt', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.location()?.url?.endsWith('/favicon.ico')) {
        consoleErrors.push(msg.text());
      }
    });

    await page.addInitScript(() => {
      (window as unknown as { __wtcCls?: number }).__wtcCls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<
          PerformanceEntry & { hadRecentInput?: boolean; value?: number }
        >) {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            (window as unknown as { __wtcCls: number }).__wtcCls += entry.value;
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });

    for (const [locale, expectedAlt] of [
      ['vi', 'Tô salad rau củ tươi đầy màu sắc'],
      ['en', 'Colorful fresh vegetable salad bowl'],
    ] as const) {
      const heroResponses: Array<{ url: string; status: number; bytes: number }> = [];
      const onResponse = async (res: import('@playwright/test').Response) => {
        if (res.url().includes('hero-salad') || res.url().includes('hero-placeholder')) {
          const status = res.status();
          const bytes =
            status >= 200 && status < 300
              ? (await res.body()).byteLength
              : Number(res.headers()['content-length'] ?? 0);
          heroResponses.push({ url: res.url(), status, bytes });
        }
      };
      page.on('response', onResponse);

      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`/${locale}`);
      const heroImg = page.locator(`img[alt="${expectedAlt}"]`);
      await expect(heroImg).toBeVisible();

      const imgProps = await heroImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return {
          complete: img.complete,
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          srcAttr: img.getAttribute('src'),
          currentSrc: img.currentSrc,
          decoding: img.getAttribute('decoding'),
          fetchpriority: img.getAttribute('fetchpriority'),
          loading: img.getAttribute('loading'),
          widthAttr: img.getAttribute('width'),
          heightAttr: img.getAttribute('height'),
        };
      });

      expect(imgProps.complete).toBe(true);
      expect(imgProps.naturalWidth).toBeGreaterThanOrEqual(512);
      expect(imgProps.naturalHeight).toBeGreaterThanOrEqual(382);
      expect(imgProps.srcAttr).toBe('/figma/hero-placeholder.svg');
      expect(imgProps.currentSrc).toMatch(/\/figma\/hero-salad-512\.(avif|webp)$/);
      expect(imgProps.decoding).toBe('async');
      expect(imgProps.fetchpriority).toBe('high');
      expect(imgProps.loading).toBeNull();
      expect(imgProps.widthAttr).toBe('512');
      expect(imgProps.heightAttr).toBe('382');

      if (locale === 'vi') {
        expect(heroResponses).toHaveLength(1);
        expect(heroResponses[0].url).toMatch(/\/figma\/hero-salad-512\.(avif|webp)$/);
        expect(heroResponses[0].status).toBe(200);
        expect(heroResponses[0].bytes).toBeLessThanOrEqual(60 * 1024);
        expect(heroResponses[0].bytes).toBeLessThanOrEqual(Math.floor(92154 * 0.7));
      }

      const cls = await page.evaluate(
        () => (window as unknown as { __wtcCls?: number }).__wtcCls ?? -1,
      );
      expect(cls).toBe(0);
      await expectZeroHorizontalOverflow(page, `t28-desktop-1280-${locale}`);

      page.off('response', onResponse);
    }

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/vi');
    const tabletHeroImg = page.locator('img[alt="Tô salad rau củ tươi đầy màu sắc"]');
    await expect(tabletHeroImg).toBeVisible();
    const tabletReady = await tabletHeroImg.evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0;
    });
    expect(tabletReady).toBe(true);
    await expectZeroHorizontalOverflow(page, 't28-tablet-768');

    expect(consoleErrors).toEqual([]);
  });
});
