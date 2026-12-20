import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { resetKitchenStoreForTests } from '@/lib/kitchen/store';
import type { PublicRecipeDetail } from '@/lib/recipe/detail';
import type { MatchResponse } from '@/lib/results/match';

let mockLocaleParam = 'vi';
const mockRouterRefresh = vi.fn();
const mockRouterReplace = vi.fn();
const mockRouterPush = vi.fn();

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  useRouter: () => ({
    push: mockRouterPush,
    replace: mockRouterReplace,
    refresh: mockRouterRefresh,
  }),
  useParams: () => ({ locale: mockLocaleParam }),
}));

vi.mock('next/root-params', () => ({
  locale: async () => mockLocaleParam,
}));

import LocaleError from '@/app/[locale]/error';
import RecipeError from '@/app/[locale]/recipes/[id]/error';
import RecipeNotFound from '@/app/[locale]/recipes/[id]/not-found';
import RecipeDetailPage, { generateMetadata } from '@/app/[locale]/recipes/[id]/page';
import { SourceNote } from './SourceNote';

const FIXTURE_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'egg', name: { vi: 'Trứng', en: 'Egg' }, aliases: [], defaultAvailable: false },
    { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
    { id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' }, aliases: [], defaultAvailable: false },
    { id: 'pepper', name: { vi: 'Tiêu', en: 'Black pepper' }, aliases: [], defaultAvailable: false },
    { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' }, aliases: [], defaultAvailable: false },
    { id: 'salt', name: { vi: 'Muối', en: 'Salt' }, aliases: [], defaultAvailable: true },
    { id: 'sugar', name: { vi: 'Đường', en: 'Sugar' }, aliases: [], defaultAvailable: true },
    { id: 'fish-sauce', name: { vi: 'Nước mắm', en: 'Fish sauce' }, aliases: [], defaultAvailable: true },
    { id: 'cooking-oil', name: { vi: 'Dầu ăn', en: 'Cooking oil' }, aliases: [], defaultAvailable: true },
  ],
  units: [
    { id: 'piece', name: { vi: 'quả', en: 'piece' } },
    { id: 'tbsp', name: { vi: 'thìa canh', en: 'tbsp' } },
    { id: 'tsp', name: { vi: 'thìa cà phê', en: 'tsp' } },
  ],
  cuisines: [{ id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } }],
};

// Dữ liệu giả lập tự chứa đúng hợp đồng RecipeDetailDto T08 (position cố tình đảo để kiểm sắp xếp).
const FIXTURE_RECIPE: PublicRecipeDetail = {
  id: 'canh-ca-chua-trung',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 4,
  cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 3,
      ingredient: { id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' } },
      amountText: '1–2',
      unit: { id: 'tbsp', name: { vi: 'thìa canh', en: 'tbsp' } },
      role: 'secondary',
      optional: false,
    },
    {
      position: 1,
      ingredient: { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '3  ',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
    {
      position: 2,
      ingredient: { id: 'egg', name: { vi: 'Trứng', en: 'Egg' } },
      amountText: '2',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
    {
      position: 4,
      ingredient: { id: 'fish-sauce', name: { vi: 'Nước mắm', en: 'Fish sauce' } },
      amountText: '1/2',
      unit: { id: 'tsp', name: { vi: 'thìa cà phê', en: 'tsp' } },
      role: 'secondary',
      optional: false,
    },
    {
      position: 5,
      ingredient: { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' } },
      amountText: 'Một nhúm nhỏ',
      unit: null,
      role: 'secondary',
      optional: true,
    },
  ],
  steps: [
    { position: 2, content: 'Rót trứng đã đánh vào nồi, khuấy nhẹ cho chín.' },
    { position: 1, content: 'Phi thơm tỏi, xào cà chua mềm rồi thêm nước đun sôi.' },
  ],
  source: {
    title: 'Vicky Pham — Tomato Egg Drop Soup',
    url: 'https://www.vickypham.com/blog/vietnamese-tomato-egg-drop-soup-canh-ca-chua-trung',
    accessedOn: '2026-12-15',
  },
  updatedAt: '2026-12-17T10:00:00Z',
};

afterEach(() => {
  mockLocaleParam = 'vi';
  mockRouterRefresh.mockReset();
  mockRouterReplace.mockReset();
  mockRouterPush.mockReset();
  resetKitchenStoreForTests();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('RecipeDetailPage SSR rendering, verbatim fields, cross-locale BR-09, and SEO metadata', () => {
  it('renders approved recipe HTML without JS, preserves verbatim amountText & position order, emits safe JSON-LD, and never infers author', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example/');
    const calls: Array<{ url: string; method: string; cache?: RequestCache }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? 'GET', cache: init?.cache });
        if (url.endsWith('/api/public/recipes/canh-ca-chua-trung')) {
          return new Response(JSON.stringify(FIXTURE_RECIPE), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    const meta = await generateMetadata({
      params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
    });
    expect(meta).toEqual({
      title: 'Canh cà chua trứng · WhatToCook',
      description: 'Canh cà chua trứng (4 phần). Nguyên liệu chính: Cà chua, Trứng.',
      alternates: { canonical: 'https://whattocook.example/vi/recipes/canh-ca-chua-trung' },
      openGraph: {
        type: 'article',
        title: 'Canh cà chua trứng',
        description: 'Canh cà chua trứng (4 phần). Nguyên liệu chính: Cà chua, Trứng.',
        url: 'https://whattocook.example/vi/recipes/canh-ca-chua-trung',
        siteName: 'WhatToCook',
        locale: 'vi_VN',
      },
    });

    const html = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(calls[0]).toMatchObject({ method: 'GET', cache: 'no-store' });
    const viMsg = getMessages('vi');

    // Verbatim title, verbatim amountText (including trailing spaces, range, fraction, words), MSG-10
    expect(html).toContain('Canh cà chua trứng');
    expect(html).toContain('>3  </span>');
    expect(html).toContain('>1–2</span>');
    expect(html).toContain('>1/2</span>');
    expect(html).toContain('>Một nhúm nhỏ</span>');
    expect(html).toContain(viMsg.msg.m10);
    expect(html).toContain('Chính');
    expect(html).toContain('Phụ');
    expect(html).toContain('Tùy chọn');

    // Position ordering: tomato (pos 1) -> egg (pos 2) -> garlic (pos 3); step 1 -> step 2
    expect(html.indexOf('Cà chua')).toBeLessThan(html.indexOf('Trứng'));
    expect(html.indexOf('Trứng')).toBeLessThan(html.indexOf('Tỏi'));
    expect(html.indexOf('Phi thơm tỏi')).toBeLessThan(html.indexOf('Rót trứng đã đánh'));

    // Direct cold visit shows no kitchen missing/have status column
    expect(html).not.toContain('data-missing-summary=');
    expect(html).not.toContain('data-ingredient-status=');

    // Safe source link with rel="noopener noreferrer nofollow" and accessedOn, zero author
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('Truy cập: 2026-12-15');
    expect(html.toLowerCase()).not.toContain('author');
    expect(html).not.toContain('rounded-[');

    // JSON-LD embedded via React <script> child parses cleanly
    const scriptMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const parsedJsonLd = JSON.parse(scriptMatch![1]!);
    expect(parsedJsonLd['@type']).toBe('Recipe');
    expect(parsedJsonLd.author).toBeUndefined();
  });

  it('localizes UI, catalog names, units, and unclassified label under /en while keeping Vietnamese recipe content, lang="vi", and canonical /vi/...', async () => {
    const unclassifiedViRecipe: PublicRecipeDetail = {
      ...FIXTURE_RECIPE,
      cuisine: null,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(unclassifiedViRecipe), { status: 200 })),
    );

    const metaEn = await generateMetadata({
      params: Promise.resolve({ locale: 'en', id: 'canh-ca-chua-trung' }),
    });
    expect(metaEn.alternates?.canonical).toBe('http://localhost:3000/vi/recipes/canh-ca-chua-trung');
    expect(metaEn.description).toBe(
      'Canh cà chua trứng (4 servings). Main ingredients: Tomato, Egg.',
    );

    const htmlEn = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'en', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({}),
      }),
    );

    const enMsg = getMessages('en');
    // UI chrome & catalog refs in English
    expect(htmlEn).toContain('Ingredients');
    expect(htmlEn).toContain('Directions');
    expect(htmlEn).toContain('4 servings');
    expect(htmlEn).toContain('Unclassified');
    expect(htmlEn).toContain('Tomato');
    expect(htmlEn).toContain('piece');
    expect(htmlEn).toContain('Main');
    expect(htmlEn).toContain('Secondary');
    expect(htmlEn).toContain('Optional');
    expect(htmlEn).toContain(enMsg.msg.m10);

    // Recipe content stays in original Vietnamese with lang="vi"
    expect(htmlEn).toContain('lang="vi"');
    expect(htmlEn).toContain('Canh cà chua trứng');
    expect(htmlEn).toContain('Một nhúm nhỏ');
    expect(htmlEn).toContain('Phi thơm tỏi, xào cà chua mềm rồi thêm nước đun sôi.');
  });
});

describe('Missing ingredient indication strictly from backend matching data', () => {
  it('marks missing, optional, and available rows from T10 ?missing= query (including empty ?missing= ready state) and ignores unknown IDs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(FIXTURE_RECIPE), { status: 200 })),
    );

    // 1. From T10 card with missing=garlic,fish-sauce plus spoofed unknown/<script> token
    const htmlMissing = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({
          i: 'egg,tomato',
          off: 'fish-sauce',
          cuisine: 'vietnamese',
          missing: 'garlic,fish-sauce,<script>alert(1)</script>,not-in-recipe',
        }),
      }),
    );

    expect(htmlMissing).toContain('Bạn còn thiếu 2 nguyên liệu');
    expect(htmlMissing).toContain('data-ingredient-id="tomato" data-ingredient-role="main" data-ingredient-optional="false" data-ingredient-status="have"');
    expect(htmlMissing).toContain('data-ingredient-id="garlic" data-ingredient-role="secondary" data-ingredient-optional="false" data-ingredient-status="missing"');
    expect(htmlMissing).toContain('data-ingredient-id="fish-sauce" data-ingredient-role="secondary" data-ingredient-optional="false" data-ingredient-status="missing"');
    // Optional scallion is marked optional, never falsely claimed as "have"
    expect(htmlMissing).toContain('data-ingredient-id="scallion" data-ingredient-role="secondary" data-ingredient-optional="true" data-ingredient-status="optional"');
    expect(htmlMissing).not.toContain('not-in-recipe');
    expect(htmlMissing).not.toContain('alert(1)');
    expect(htmlMissing).toContain('href="/vi/results?i=egg,tomato&amp;off=fish-sauce&amp;cuisine=vietnamese"');

    // 2. From T10 Group 0 ready-to-cook card (?missing= empty)
    const htmlReady = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({ missing: '' }),
      }),
    );
    expect(htmlReady).toContain(getMessages('vi').recipe.readyHeading);
    expect(htmlReady).toContain(getMessages('vi').results.readyBadge);

    // 3. When backend configures optional-counts-as-missing=true and marks optional scallion missing, UI reflects backend data without contradictory copy
    const htmlOptionalMissing = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'en', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({ i: 'egg,tomato', missing: 'scallion' }),
      }),
    );
    expect(htmlOptionalMissing).toContain('You are missing 1 ingredient');
    expect(htmlOptionalMissing).toContain('data-missing-item="scallion"');
    expect(htmlOptionalMissing).toContain(
      'data-ingredient-id="scallion" data-ingredient-role="secondary" data-ingredient-optional="true" data-ingredient-status="missing"',
    );
    expect(htmlOptionalMissing).toContain('Optional');
    expect(htmlOptionalMissing.toLowerCase()).not.toContain('optional items do not');
  });

  it('fetches backend POST /api/public/recipes/match when URL has i/off without missing=, and degrades gracefully if auxiliary match fails', async () => {
    let matchStatus = 200;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith('/api/public/recipes/canh-ca-chua-trung')) {
          return new Response(JSON.stringify(FIXTURE_RECIPE), { status: 200 });
        }
        if (url.endsWith('/api/public/catalog')) {
          return new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 });
        }
        if (url.endsWith('/api/public/recipes/match')) {
          if (matchStatus !== 200) return new Response('Error', { status: matchStatus });
          const body: MatchResponse = {
            results: [
              {
                id: 'canh-ca-chua-trung',
                title: FIXTURE_RECIPE.title,
                language: 'vi',
                cuisine: FIXTURE_RECIPE.cuisine,
                group: 1,
                groupLabel: '1-2',
                missingMain: [],
                missingSecondary: [{ id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' } }],
                missingTotal: 1,
              },
            ],
            ignoredIds: [],
            quantityNotice: true,
          };
          return new Response(JSON.stringify(body), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    const htmlWithBackendMatch = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({ i: 'egg,tomato' }),
      }),
    );
    expect(calls.some((u) => u.endsWith('/api/public/recipes/match'))).toBe(true);
    expect(htmlWithBackendMatch).toContain('Bạn còn thiếu 1 nguyên liệu');
    expect(htmlWithBackendMatch).toContain('data-ingredient-id="garlic" data-ingredient-role="secondary" data-ingredient-optional="false" data-ingredient-status="missing"');

    // Auxiliary match 500 does not break the 200 recipe detail page
    matchStatus = 500;
    const htmlDegraded = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({ i: 'egg,tomato' }),
      }),
    );
    expect(htmlDegraded).toContain('Canh cà chua trứng');
    expect(htmlDegraded).not.toContain('data-missing-summary=');
  });
});

describe('SourceNote SEC-45 URL safety, 404 vs 5xx boundaries, and retry recovery', () => {
  it('blocks javascript:, data:, http:, and credentialed source URLs from rendering clickable anchors', () => {
    const m = getMessages('vi');
    for (const unsafeUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http://example.com/insecure',
      'https://user:pass@example.com/recipe',
    ]) {
      const html = renderToStaticMarkup(
        createElement(SourceNote, {
          locale: 'vi',
          contentLocale: 'vi',
          m,
          source: { title: 'Nguồn tham khảo', url: unsafeUrl, accessedOn: null },
        }),
      );
      expect(html).toContain('Nguồn tham khảo');
      expect(html).not.toContain('<a ');
      expect(html).not.toContain('href=');
    }
  });

  it('triggers Next 404 + MSG-04 for backend 404, reserved segments (ids/match), invalid IDs, and unsupported locales', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND' }), { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    // Reserved segments & invalid IDs fail fast with 0 backend requests
    for (const badId of ['ids', 'match', '   ', 'bad/id', 'x'.repeat(65)]) {
      await expect(
        RecipeDetailPage({
          params: Promise.resolve({ locale: 'vi', id: badId }),
          searchParams: Promise.resolve({}),
        }),
      ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    // Backend 404 (draft / withdrawn / unknown slug) -> notFound()
    await expect(
      RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'withdrawn-recipe' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Unsupported locale -> notFound()
    await expect(
      RecipeDetailPage({
        params: Promise.resolve({ locale: 'de', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');

    // RecipeNotFound boundary renders localized MSG-04 and recovery links
    mockLocaleParam = 'vi';
    const notFoundVi = renderToStaticMarkup(await RecipeNotFound());
    expect(notFoundVi).toContain(getMessages('vi').msg.m04);
    expect(notFoundVi).toContain('href="/vi/results"');
    expect(notFoundVi).toContain('href="/vi"');

    mockLocaleParam = 'en';
    const notFoundEn = renderToStaticMarkup(await RecipeNotFound());
    expect(notFoundEn).toContain(getMessages('en').msg.m04);
    expect(notFoundEn).toContain('href="/en/results"');
  });

  it('propagates 5xx / network errors to Error boundary (MSG-03) while generateMetadata returns safe fallback without throwing, and Retry refreshes RSC', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ status: 503, code: 'UNAVAILABLE' }), { status: 503 })),
    );

    // generateMetadata must NOT throw on 5xx so Next 16 ErrorApp renders HTTP 500 + error.tsx cleanly
    const fallbackMeta = await generateMetadata({
      params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
    });
    expect(fallbackMeta).toEqual({
      title: `${getMessages('vi').msg.m03} · WhatToCook`,
      description: getMessages('vi').msg.m03,
      robots: { index: false, follow: false },
    });

    // RecipeDetailPage throws non-404 error so Next returns HTTP 500 (never 404 or 200 empty)
    await expect(
      RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: 'canh-ca-chua-trung' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toMatchObject({ status: 503 });

    // Error boundaries render MSG-03 and call router.refresh() + reset() on Retry
    const resetSpy = vi.fn();
    mockLocaleParam = 'vi';
    const errHtmlVi = renderToStaticMarkup(
      createElement(RecipeError, { error: new Error('boom'), reset: resetSpy }),
    );
    expect(errHtmlVi).toContain(getMessages('vi').msg.m03);
    expect(errHtmlVi).toContain('role="alert"');
    expect(errHtmlVi).not.toContain(getMessages('vi').msg.m04);

    // Invoke LocaleError retry handler directly to assert router.refresh() + reset()
    const localeErrTree = LocaleError({ error: new Error('boom'), reset: resetSpy });
    localeErrTree.props.onRetry();
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    expect(resetSpy).toHaveBeenCalledTimes(1);
  });

  it('T12: suppresses unconfirmed missing summary when opened from Name-only search while preserving q and k=1 on Back to Results', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith(`/api/public/recipes/${FIXTURE_RECIPE.id}`)) {
          return new Response(JSON.stringify(FIXTURE_RECIPE), { status: 200 });
        }
        if (url.endsWith('/api/public/catalog')) {
          return new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 });
        }
        return new Response('Unexpected', { status: 500 });
      }),
    );

    // 1. Name-only context (?q=canh&i=egg&cuisine=vietnamese without k=1): 0 match POST, no missing summary, Back link preserves q+i+cuisine
    const nameOnlyHtml = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: FIXTURE_RECIPE.id }),
        searchParams: Promise.resolve({ q: 'canh', i: 'egg', cuisine: 'vietnamese' }),
      }),
    );
    expect(calls.some((u) => u.endsWith('/api/public/recipes/match'))).toBe(false);
    expect(nameOnlyHtml).not.toContain('data-missing-summary="true"');
    expect(nameOnlyHtml).not.toContain(getMessages('vi').recipe.kitchenPreserved);
    expect(nameOnlyHtml).toContain(
      'href="/vi/results?i=egg&amp;q=canh&amp;cuisine=vietnamese"',
    );
    expect(nameOnlyHtml).toContain(
      'href="/vi?i=egg&amp;q=canh&amp;k=1&amp;cuisine=vietnamese"',
    );

    // 2. Combined Name+Kitchen context (?q=canh&k=1&i=egg&missing=garlic): shows missing summary and Back/Edit links preserve q+k=1+i+cuisine
    const combinedHtml = renderToStaticMarkup(
      await RecipeDetailPage({
        params: Promise.resolve({ locale: 'vi', id: FIXTURE_RECIPE.id }),
        searchParams: Promise.resolve({
          q: 'canh',
          k: '1',
          i: 'egg',
          cuisine: 'vietnamese',
          missing: 'garlic',
        }),
      }),
    );
    expect(combinedHtml).toContain('data-missing-summary="true"');
    expect(combinedHtml).toContain(getMessages('vi').recipe.kitchenPreserved);
    expect(combinedHtml).toContain(
      'href="/vi/results?i=egg&amp;q=canh&amp;k=1&amp;cuisine=vietnamese"',
    );
    expect(combinedHtml).toContain(
      'href="/vi?i=egg&amp;q=canh&amp;k=1&amp;cuisine=vietnamese"',
    );
  });
});
