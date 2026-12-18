import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';
import type { CatalogIngredient, PublicCatalog } from '@/lib/kitchen/catalog';
import {
  EMPTY_KITCHEN_STATE,
  KITCHEN_STORAGE_KEY,
  resetKitchenStoreForTests,
} from '@/lib/kitchen/store';
import type { MatchResponse, MatchedRecipe } from '@/lib/results/match';

let mockLocaleParam = 'vi';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useParams: () => ({ locale: mockLocaleParam }),
}));

import ResultsLoading from '@/app/[locale]/results/loading';
import ResultsPage, { generateMetadata } from '@/app/[locale]/results/page';
import { EditKitchenLink, ResultsErrorCard } from './ResultsInteractive';

const FIXTURE_INGREDIENTS: CatalogIngredient[] = [
  { id: 'egg', name: { vi: 'Trứng', en: 'Egg' }, aliases: [], defaultAvailable: false },
  { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
  { id: 'pork', name: { vi: 'Thịt heo', en: 'Pork' }, aliases: ['heo'], defaultAvailable: false },
  { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' }, aliases: [], defaultAvailable: false },
  { id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' }, aliases: [], defaultAvailable: false },
  { id: 'pepper', name: { vi: 'Tiêu', en: 'Black pepper' }, aliases: [], defaultAvailable: false },
  { id: 'salt', name: { vi: 'Muối', en: 'Salt' }, aliases: [], defaultAvailable: true },
  { id: 'sugar', name: { vi: 'Đường', en: 'Sugar' }, aliases: [], defaultAvailable: true },
  { id: 'fish-sauce', name: { vi: 'Nước mắm', en: 'Fish sauce' }, aliases: [], defaultAvailable: true },
  { id: 'cooking-oil', name: { vi: 'Dầu ăn', en: 'Cooking oil' }, aliases: [], defaultAvailable: true },
];

const FIXTURE_CATALOG: PublicCatalog = {
  ingredients: FIXTURE_INGREDIENTS,
  units: [{ id: 'g', name: { vi: 'g', en: 'g' } }],
  cuisines: [
    { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    { id: 'korean', name: { vi: 'Hàn', en: 'Korean' } },
    { id: 'chinese', name: { vi: 'Trung', en: 'Chinese' } },
    { id: 'western', name: { vi: 'Âu', en: 'Western' } },
  ],
};

// FEATURE-SPEC §7 fixture A/B/C: A thiếu hành lá (phụ), B thiếu thịt heo (chính), C thiếu 3 thứ phụ
const RECIPE_A: MatchedRecipe = {
  id: 'recipe-a',
  title: 'Món A canh trứng cà chua',
  language: 'vi',
  cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
  group: 1,
  groupLabel: '1-2',
  missingMain: [],
  missingSecondary: [{ id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' } }],
  missingTotal: 1,
};

const RECIPE_B: MatchedRecipe = {
  id: 'recipe-b',
  title: 'Món B cà chua nhồi thịt',
  language: 'vi',
  cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
  group: 1,
  groupLabel: '1-2',
  missingMain: [{ id: 'pork', name: { vi: 'Thịt heo', en: 'Pork' } }],
  missingSecondary: [],
  missingTotal: 1,
};

const RECIPE_C: MatchedRecipe = {
  id: 'recipe-c',
  title: 'Món C trứng xốt tỏi hành tiêu',
  language: 'vi',
  cuisine: null,
  group: 2,
  groupLabel: '3-5',
  missingMain: [],
  missingSecondary: [
    { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' } },
    { id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' } },
    { id: 'pepper', name: { vi: 'Tiêu', en: 'Black pepper' } },
  ],
  missingTotal: 3,
};

function stubCatalogAndMatch(
  matchResponder: (body: unknown, init: RequestInit | undefined) => Response | Promise<Response>,
) {
  const calls: Array<{ url: string; method: string; cache?: RequestCache; body?: unknown }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, cache: init?.cache, body: parsedBody });
      if (url.endsWith('/api/public/catalog')) {
        return new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 });
      }
      if (url.endsWith('/api/public/recipes/match')) {
        return matchResponder(parsedBody, init);
      }
      return new Response('Not found', { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  mockLocaleParam = 'vi';
  resetKitchenStoreForTests();
  vi.unstubAllGlobals();
});

describe('Results SSR metadata, loading skeleton, and invalid locale guard', () => {
  it('sets noindex metadata and rejects unsupported locale via notFound()', async () => {
    const metaVi = await generateMetadata({ params: Promise.resolve({ locale: 'vi' }) });
    expect(metaVi.robots).toEqual({ index: false, follow: true });
    expect(metaVi.title).toContain(getMessages('vi').results.title);

    const metaEn = await generateMetadata({ params: Promise.resolve({ locale: 'en' }) });
    expect(metaEn.robots).toEqual({ index: false, follow: true });
    expect(metaEn.title).toContain(getMessages('en').results.title);

    await expect(
      ResultsPage({ params: Promise.resolve({ locale: 'fr' }), searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('renders localized loading skeleton across VI and EN using design tokens', () => {
    mockLocaleParam = 'vi';
    const htmlVi = renderToStaticMarkup(createElement(ResultsLoading));
    expect(htmlVi).toContain('role="status"');
    expect(htmlVi).toContain(getMessages('vi').results.loadingTitle);
    expect(htmlVi).not.toContain('rounded-[');

    mockLocaleParam = 'en';
    const htmlEn = renderToStaticMarkup(createElement(ResultsLoading));
    expect(htmlEn).toContain(getMessages('en').results.loadingTitle);
  });
});

describe('Results SSR matching contract, backend order, fish-sauce toggle, and i18n', () => {
  it('posts available = selected + enabled defaults, renders A -> B in 1-2 and C in 3-5, shows MSG-10 once, and encodes T11/edit links', async () => {
    const response: MatchResponse = {
      results: [RECIPE_A, RECIPE_B, RECIPE_C],
      ignoredIds: [],
      quantityNotice: true,
    };
    const calls = stubCatalogAndMatch(() => new Response(JSON.stringify(response), { status: 200 }));

    const html = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato' }),
      }),
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ method: 'GET', cache: 'no-store' });
    expect(calls[1]).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      body: {
        available: ['egg', 'tomato', 'salt', 'sugar', 'fish-sauce', 'cooking-oil'],
      },
    });

    const vi = getMessages('vi');
    const idxGroup1 = html.indexOf(vi.results.group1Title);
    const idxA = html.indexOf(RECIPE_A.title);
    const idxB = html.indexOf(RECIPE_B.title);
    const idxGroup2 = html.indexOf(vi.results.group2Title);
    const idxC = html.indexOf(RECIPE_C.title);
    expect(idxGroup1).toBeGreaterThan(-1);
    expect(idxGroup1).toBeLessThan(idxA);
    expect(idxA).toBeLessThan(idxB);
    expect(idxB).toBeLessThan(idxGroup2);
    expect(idxGroup2).toBeLessThan(idxC);

    // MSG-10 appears exactly once
    const msg10Occurrences = html.split(vi.msg.m10).length - 1;
    expect(msg10Occurrences).toBe(1);

    // Unclassified label (US-25 AC02), missing roles, Edit Kitchen URL, and T11 contextual recipe links
    expect(html).toContain('Chưa phân loại');
    expect(html).toContain('Chính');
    expect(html).toContain('Phụ');
    expect(html).toContain('href="/vi?i=egg,tomato"');
    expect(html).toContain('href="/vi/recipes/recipe-a?i=egg,tomato&amp;missing=scallion"');
    expect(html).toContain('href="/vi/recipes/recipe-b?i=egg,tomato&amp;missing=pork"');
    expect(html).toContain(
      'href="/vi/recipes/recipe-c?i=egg,tomato&amp;missing=scallion,garlic,pepper"',
    );
    expect(html).not.toContain('rounded-[');
  });

  it('never re-ranks on FE: preserves group 0 (no missing list), group 3 (>=6), and deliberately inverted backend order', async () => {
    const readyRecipe: MatchedRecipe = {
      id: 'ready-0',
      title: 'Trứng luộc',
      language: 'vi',
      cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
      group: 0,
      groupLabel: '0',
      missingMain: [],
      missingSecondary: [],
      missingTotal: 0,
    };
    const group3Recipe: MatchedRecipe = {
      id: 'heavy-6',
      title: 'Lẩu thập cẩm',
      language: 'vi',
      cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
      group: 3,
      groupLabel: '>=6',
      missingMain: [{ id: 'pork', name: { vi: 'Thịt heo', en: 'Pork' } }],
      missingSecondary: [{ id: 'garlic', name: { vi: 'Tỏi', en: 'Garlic' } }],
      missingTotal: 6,
    };

    // Backend returns B before A — FE must preserve B -> A verbatim
    stubCatalogAndMatch(
      () =>
        new Response(
          JSON.stringify({
            results: [readyRecipe, RECIPE_B, RECIPE_A, group3Recipe],
            ignoredIds: [],
            quantityNotice: true,
          }),
          { status: 200 },
        ),
    );

    const html = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({ i: 'egg', cuisine: 'vietnamese' }),
      }),
    );

    const en = getMessages('en');
    expect(html).toContain(en.results.group0Title);
    expect(html).toContain(en.results.group3Title);
    expect(html.indexOf(RECIPE_B.title)).toBeLessThan(html.indexOf(RECIPE_A.title));

    // Ready-to-cook card has no missing list, while recipe titles remain untranslated Vietnamese (BR-09)
    const readyStart = html.indexOf('data-recipe-id="ready-0"');
    const readyEnd = html.indexOf('</article>', readyStart);
    const readyCardSlice = html.slice(readyStart, readyEnd);
    expect(readyCardSlice).toContain(en.results.readyBadge);
    expect(readyCardSlice).not.toContain(en.results.missingListLabel);
    expect(readyCardSlice).not.toContain('data-missing-role=');
    expect(readyCardSlice).toContain('lang="vi"');
    expect(readyCardSlice).toContain('Trứng luộc');
  });

  it('excludes fish-sauce from available when off=fish-sauce and surfaces Nước mắm / Fish sauce in missing list', async () => {
    const recipeMissingFishSauce: MatchedRecipe = {
      ...RECIPE_A,
      missingSecondary: [
        { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' } },
        { id: 'fish-sauce', name: { vi: 'Nước mắm', en: 'Fish sauce' } },
      ],
      missingTotal: 2,
    };
    const calls = stubCatalogAndMatch(
      () =>
        new Response(
          JSON.stringify({
            results: [recipeMissingFishSauce, RECIPE_C],
            ignoredIds: [],
            quantityNotice: true,
          }),
          { status: 200 },
        ),
    );

    const htmlVi = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato', off: 'fish-sauce' }),
      }),
    );

    expect(calls[1]?.body).toEqual({
      available: ['egg', 'tomato', 'salt', 'sugar', 'cooking-oil'],
    });
    expect(htmlVi).toContain('2 nguyên liệu + 3 gia vị');
    expect(htmlVi).toContain('Nước mắm');
    expect(htmlVi).toContain('Thiếu 2');
    expect(htmlVi).toContain('href="/vi?i=egg,tomato&amp;off=fish-sauce"');
    expect(htmlVi).toContain(
      'href="/vi/recipes/recipe-a?i=egg,tomato&amp;off=fish-sauce&amp;missing=scallion,fish-sauce"',
    );

    // EN locale renders Unclassified for RECIPE_C (cuisine: null) and localizes missing names
    const htmlEn = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({ i: 'egg,tomato', off: 'fish-sauce' }),
      }),
    );
    expect(htmlEn).toContain('Fish sauce');
    expect(htmlEn).toContain('Unclassified');
  });
});

describe('Results SSR empty states, error states, limit-exceeded validation, and explicit empty kitchen', () => {
  it('distinguishes empty cuisine filter (with clear-filter keeping kitchen) from empty overall results', async () => {
    const calls = stubCatalogAndMatch(
      () =>
        new Response(JSON.stringify({ results: [], ignoredIds: [], quantityNotice: true }), {
          status: 200,
        }),
    );

    // 1. Filtered by Korean when no Korean recipes exist
    const filteredHtml = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato', off: 'fish-sauce', cuisine: 'korean' }),
      }),
    );

    expect(calls[1]?.body).toEqual({
      available: ['egg', 'tomato', 'salt', 'sugar', 'cooking-oil'],
      cuisineId: 'korean',
    });
    const vi = getMessages('vi');
    expect(filteredHtml).toContain(vi.msg.m02);
    expect(filteredHtml).toContain('data-empty-kind="filtered"');
    expect(filteredHtml).toContain('Nhóm ẩm thực &quot;Hàn&quot;');
    expect(filteredHtml).toContain('data-clear-filter-href="/vi/results?i=egg,tomato&amp;off=fish-sauce"');
    expect(filteredHtml).toContain('href="/vi?i=egg,tomato&amp;off=fish-sauce"');

    // 2. Unfiltered ("Tất cả") with zero approved recipes in DB
    const unfilteredHtml = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato' }),
      }),
    );
    expect(unfilteredHtml).toContain(vi.msg.m02);
    expect(unfilteredHtml).toContain('data-empty-kind="all"');
    expect(unfilteredHtml).toContain(vi.results.emptyAllHint);
    expect(unfilteredHtml).not.toContain('data-clear-filter-href');
  });

  it('renders MSG-03 (never MSG-02) when backend fails, and shows actionable error when max-selected limit is exceeded', async () => {
    const viMsg = getMessages('vi');

    // 1. Match endpoint 500 error -> MSG-03 + retry, never MSG-02
    stubCatalogAndMatch(
      () =>
        new Response(JSON.stringify({ code: 'INTERNAL_ERROR', detail: 'DB down' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const err500Html = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato', off: 'fish-sauce' }),
      }),
    );
    expect(err500Html).toContain('role="alert"');
    expect(err500Html).toContain('data-error-kind="load_failed"');
    expect(err500Html).toContain(viMsg.msg.m03);
    expect(err500Html).toContain(viMsg.common.retry);
    expect(err500Html).toContain('href="/vi?i=egg,tomato&amp;off=fish-sauce"');
    expect(err500Html).not.toContain(viMsg.msg.m02);

    // 2. Catalog network failure -> MSG-03 + retry, never MSG-02
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const netErrHtml = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg' }),
      }),
    );
    expect(netErrHtml).toContain(viMsg.msg.m03);
    expect(netErrHtml).not.toContain(viMsg.msg.m02);

    // 3. Backend 400 VALIDATION_FAILED (available LIMIT_EXCEEDED) -> actionable limit error + Edit Kitchen
    stubCatalogAndMatch(
      () =>
        new Response(
          JSON.stringify({
            code: 'VALIDATION_FAILED',
            detail: 'Dữ liệu không hợp lệ',
            errors: [{ field: 'available', code: 'LIMIT_EXCEEDED', message: 'Over limit' }],
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const limitHtml = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: 'egg,tomato' }),
      }),
    );
    expect(limitHtml).toContain('role="alert"');
    expect(limitHtml).toContain('data-error-kind="limit_exceeded"');
    expect(limitHtml).toContain(viMsg.results.limitExceededError);
    expect(limitHtml).toContain('href="/vi?i=egg,tomato"');
    expect(limitHtml).not.toContain(viMsg.msg.m02);
  });

  it('preserves explicit empty kitchen marker (?i=) across filter and edit-kitchen links', async () => {
    stubCatalogAndMatch(
      () =>
        new Response(JSON.stringify({ results: [RECIPE_A], ignoredIds: [], quantityNotice: true }), {
          status: 200,
        }),
    );
    const html = renderToStaticMarkup(
      await ResultsPage({
        params: Promise.resolve({ locale: 'vi' }),
        searchParams: Promise.resolve({ i: '' }),
      }),
    );
    expect(html).toContain('href="/vi?i="');
    expect(html).toContain('data-filter-href="/vi/results?i=&amp;cuisine=korean"');
    expect(html).toContain('href="/vi/recipes/recipe-a?i=&amp;missing=scallion"');
  });

  it('DEF-T10-01 regression: absent URL kitchen + catalog outage never overwrites saved client storage from summary or error EditKitchenLink', async () => {
    const map = new Map<string, string>([
      [KITCHEN_STORAGE_KEY, JSON.stringify({ selected: ['pork'], off: ['fish-sauce'] })],
    ]);
    const storage: Storage = {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (k) => map.get(k) ?? null,
      key: (idx) => [...map.keys()][idx] ?? null,
      removeItem: (k) => {
        map.delete(k);
      },
      setItem: (k, v) => {
        map.set(k, v);
      },
    };
    vi.stubGlobal('window', { sessionStorage: storage, location: { search: '' } });

    // 1. Inspect actual ResultsPage React tree & SSR HTML on /vi/results (no URL kitchen params) during catalog outage
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Catalog down', { status: 500 })),
    );
    const outageTree = (await ResultsPage({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({}),
    })) as ReactElement<{ children: ReactElement[] }>;
    const outageHtml = renderToStaticMarkup(outageTree);
    expect(outageHtml.match(/href="\/vi"/g)).toHaveLength(2);
    expect(outageHtml).not.toContain('href="/vi?i="');

    // Extract actual props passed by ResultsPage to BOTH Summary EditKitchenLink and ResultsErrorCard
    const summaryCard = outageTree.props.children[2] as ReactElement<{ children: ReactElement[] }>;
    const summaryEditEl = summaryCard.props.children[1] as ReactElement<
      Parameters<typeof EditKitchenLink>[0]
    >;
    const errorCardEl = outageTree.props.children[3] as ReactElement<
      Parameters<typeof ResultsErrorCard>[0]
    >;
    expect(summaryEditEl.type).toBe(EditKitchenLink);
    expect(summaryEditEl.props.hasUrlKitchen).toBe(false);
    expect(errorCardEl.type).toBe(ResultsErrorCard);
    expect(errorCardEl.props.hasUrlKitchen).toBe(false);

    // 2. Clicking Summary EditKitchenLink with actual ResultsPage props must NOT touch saved sessionStorage
    vi.stubGlobal('window', { sessionStorage: storage, location: { search: '' } });
    const summaryRendered = EditKitchenLink(summaryEditEl.props) as ReactElement<{
      href: string;
      onClick: () => void;
    }>;
    expect(summaryRendered.props.href).toBe('/vi');
    summaryRendered.props.onClick();
    expect(storage.getItem(KITCHEN_STORAGE_KEY)).toBe('{"selected":["pork"],"off":["fish-sauce"]}');

    // 3. Clicking Error card EditKitchenLink with actual ResultsErrorCard props must also preserve saved sessionStorage
    const errorRenderedLink = EditKitchenLink({
      locale: errorCardEl.props.locale,
      kitchen: errorCardEl.props.kitchen,
      hasUrlKitchen: errorCardEl.props.hasUrlKitchen,
      label: errorCardEl.props.m.results.editKitchen,
      preserveExplicitEmpty: errorCardEl.props.preserveExplicitEmpty,
    }) as ReactElement<{ href: string; onClick: () => void }>;
    expect(errorRenderedLink.props.href).toBe('/vi');
    errorRenderedLink.props.onClick();
    expect(storage.getItem(KITCHEN_STORAGE_KEY)).toBe('{"selected":["pork"],"off":["fish-sauce"]}');

    // 4. Conversely, explicit empty URL (?i=) sets hasUrlKitchen=true and DOES clear stale storage on click
    const viMsg = getMessages('vi');
    const explicitEmptyLink = EditKitchenLink({
      locale: 'vi',
      kitchen: EMPTY_KITCHEN_STATE,
      hasUrlKitchen: true,
      preserveExplicitEmpty: true,
      label: viMsg.results.editKitchen,
    }) as ReactElement<{ href: string; onClick: () => void }>;
    expect(explicitEmptyLink.props.href).toBe('/vi?i=');
    explicitEmptyLink.props.onClick();
    expect(storage.getItem(KITCHEN_STORAGE_KEY)).toBe('{"selected":[],"off":[]}');
  });
});
