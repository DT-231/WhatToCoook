import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';
import {
  orderDefaultSpices,
  searchCatalogIngredients,
  type CatalogIngredient,
  type PublicCatalog,
} from '@/lib/kitchen/catalog';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import Home from '@/app/[locale]/page';
import type { MatchedRecipe } from '@/lib/results/match';
import { DefaultSpices } from './DefaultSpices';
import { resolveComboboxAddAction } from './IngredientCombobox';
import { SelectedChips, resolveChipRemoveFocus } from './SelectedChips';
import { SuggestedRecipes, filterSuggestedRecipes } from './SuggestedRecipes';

const FIXTURE_INGREDIENTS: CatalogIngredient[] = [
  {
    id: 'pork',
    name: { vi: 'Thịt heo', en: 'Pork' },
    aliases: ['heo', 'lợn'],
    defaultAvailable: false,
  },
  {
    id: 'ground-pork',
    name: { vi: 'Thịt heo băm', en: 'Ground pork' },
    aliases: ['thịt lợn băm', 'minced pork'],
    defaultAvailable: false,
  },
  {
    id: 'tomato',
    name: { vi: 'Cà chua', en: 'Tomato' },
    aliases: [],
    defaultAvailable: false,
  },
  {
    id: 'eggplant',
    name: { vi: 'Cà tím', en: 'Eggplant' },
    aliases: [],
    defaultAvailable: false,
  },
  {
    id: 'carrot',
    name: { vi: 'Cà rốt', en: 'Carrot' },
    aliases: [],
    defaultAvailable: false,
  },
  {
    id: 'cooking-oil',
    name: { vi: 'Dầu ăn', en: 'Cooking oil' },
    aliases: ['dầu thực vật', 'vegetable oil'],
    defaultAvailable: true,
  },
  {
    id: 'fish-sauce',
    name: { vi: 'Nước mắm', en: 'Fish sauce' },
    aliases: [],
    defaultAvailable: true,
  },
  {
    id: 'salt',
    name: { vi: 'Muối', en: 'Salt' },
    aliases: [],
    defaultAvailable: true,
  },
  {
    id: 'sugar',
    name: { vi: 'Đường', en: 'Sugar' },
    aliases: [],
    defaultAvailable: true,
  },
];

const FIXTURE_CATALOG: PublicCatalog = {
  ingredients: FIXTURE_INGREDIENTS,
  units: [{ id: 'g', name: { vi: 'g', en: 'g' } }],
  cuisines: [{ id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } }],
};

const FIXTURE_SUGGESTIONS: MatchedRecipe[] = [
  {
    id: 'canh-trung-ca-chua',
    title: 'Canh trứng cà chua',
    language: 'vi',
    cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    group: 1,
    groupLabel: '1-2',
    missingMain: [],
    missingSecondary: [],
    missingTotal: 2,
  },
  {
    id: 'dau-phu-xot-ca',
    title: 'Đậu phụ xốt cà chua',
    language: 'vi',
    cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    group: 1,
    groupLabel: '1-2',
    missingMain: [],
    missingSecondary: [],
    missingTotal: 2,
  },
  {
    id: 'trung-hap-hanh',
    title: 'Trứng hấp hành',
    language: 'vi',
    cuisine: { id: 'korean', name: { vi: 'Hàn', en: 'Korean' } },
    group: 1,
    groupLabel: '1-2',
    missingMain: [],
    missingSecondary: [],
    missingTotal: 2,
  },
  {
    id: 'rau-muong-xao-toi',
    title: 'Rau muống xào tỏi',
    language: 'vi',
    cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    group: 1,
    groupLabel: '1-2',
    missingMain: [],
    missingSecondary: [],
    missingTotal: 2,
  },
  {
    id: 'thit-bam-rang-chay-canh',
    title: 'Thịt băm rang cháy cạnh',
    language: 'vi',
    cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    group: 2,
    groupLabel: '3-5',
    missingMain: [],
    missingSecondary: [],
    missingTotal: 3,
  },
];

const LOCAL_CATALOG_PATH = resolve(import.meta.dirname, '../../../../../data/catalog.json');
const runLocalCatalogCheck = process.env.WTC_VERIFY_LOCAL_DATA === '1' && existsSync(LOCAL_CATALOG_PATH);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catalog client filtering, aliases, ambiguity, and default spices', () => {
  it('resolves heo, lợn, pork (including NFD and extra whitespace) to the same ingredient', () => {
    for (const query of ['heo', 'lợn', 'pork', '  HEO\t', 'lơ\u0323n']) {
      const hitsVi = searchCatalogIngredients(FIXTURE_INGREDIENTS, query, 'vi');
      expect(hitsVi[0]?.ingredient.id).toBe('pork');
      expect(hitsVi.map((h) => h.ingredient.id)).toContain('ground-pork');
    }

    const aliasHit = searchCatalogIngredients(FIXTURE_INGREDIENTS, 'heo', 'vi')[0];
    expect(aliasHit).toMatchObject({
      matchedBy: 'alias',
      matchedText: 'heo',
      exact: true,
    });
    expect(`${aliasHit.matchedText} → ${aliasHit.ingredient.name.vi}`).toBe('heo → Thịt heo');
  });

  it.runIf(runLocalCatalogCheck)('opt-in: resolves heo, lợn, pork against local data/catalog.json', () => {
    const localCatalog: PublicCatalog = JSON.parse(readFileSync(LOCAL_CATALOG_PATH, 'utf8'));
    for (const query of ['heo', 'lợn', 'pork']) {
      const hits = searchCatalogIngredients(localCatalog.ingredients, query, 'vi');
      expect(hits.map((h) => h.ingredient.id)).toContain('ground-pork');
    }
  });

  it('returns multiple distinct options for ambiguous query "cà" without marking partial match as exact', () => {
    const hits = searchCatalogIngredients(FIXTURE_INGREDIENTS, 'cà', 'vi');
    expect(hits.map((h) => h.ingredient.id)).toEqual(['tomato', 'carrot', 'eggplant']);
    expect(hits.every((h) => !h.exact)).toBe(true);
  });

  it('returns empty list for unknown query and orders 4 default spices in BR-02 sequence', () => {
    expect(searchCatalogIngredients(FIXTURE_INGREDIENTS, 'xà lách', 'vi')).toEqual([]);
    expect(searchCatalogIngredients(FIXTURE_INGREDIENTS, '   ', 'vi')).toEqual([]);

    expect(orderDefaultSpices(FIXTURE_CATALOG.ingredients).map((s) => s.id)).toEqual([
      'salt',
      'sugar',
      'fish-sauce',
      'cooking-oil',
    ]);
  });
});

describe('kitchen UI markup, chip focus target resolution, and Home SSR catalog states', () => {
  it('renders localized chip remove aria-labels and default spice pressed states across VI and EN', () => {
    const vi = getMessages('vi');
    const en = getMessages('en');
    const pork = FIXTURE_INGREDIENTS[0];
    const spices = orderDefaultSpices(FIXTURE_INGREDIENTS);

    const chipsVi = renderToStaticMarkup(
      createElement(SelectedChips, { locale: 'vi', m: vi, items: [pork], onRemove: () => {} }),
    );
    expect(chipsVi).toContain('aria-label="Bỏ Thịt heo"');
    expect(chipsVi).toContain('>Thịt heo<');

    const chipsEn = renderToStaticMarkup(
      createElement(SelectedChips, { locale: 'en', m: en, items: [pork], onRemove: () => {} }),
    );
    expect(chipsEn).toContain('aria-label="Remove Pork"');
    expect(chipsEn).toContain('>Pork<');

    const spicesVi = renderToStaticMarkup(
      createElement(DefaultSpices, {
        locale: 'vi',
        m: vi,
        spices,
        offIds: new Set(['fish-sauce']),
        onToggle: () => {},
      }),
    );
    expect(spicesVi.match(/aria-pressed="true"/g)).toHaveLength(3);
    expect(spicesVi.match(/aria-pressed="false"/g)).toHaveLength(1);
    expect(spicesVi).toContain('Nước mắm');
    expect(spicesVi).not.toContain('rounded-[');

    const spicesEn = renderToStaticMarkup(
      createElement(DefaultSpices, {
        locale: 'en',
        m: en,
        spices,
        offIds: new Set(['fish-sauce']),
        onToggle: () => {},
      }),
    );
    expect(spicesEn.match(/aria-pressed="true"/g)).toHaveLength(3);
    expect(spicesEn.match(/aria-pressed="false"/g)).toHaveLength(1);
    expect(spicesEn).toContain('Fish sauce');
  });

  it('resolves keyboard focus to next chip, previous chip when tail removed, or combobox when last chip removed', () => {
    const three = [{ id: 'pork' }, { id: 'tomato' }, { id: 'carrot' }];
    expect(resolveChipRemoveFocus(three, 0)).toEqual({ kind: 'chip', id: 'tomato' });
    expect(resolveChipRemoveFocus(three, 1)).toEqual({ kind: 'chip', id: 'carrot' });
    expect(resolveChipRemoveFocus(three, 2)).toEqual({ kind: 'chip', id: 'tomato' });
    expect(resolveChipRemoveFocus([{ id: 'pork' }], 0)).toEqual({ kind: 'combobox' });
  });

  it('resolves Add button branches: empty, highlighted option, exact match, ambiguous partial, and unknown query', () => {
    const ambiguous = searchCatalogIngredients(FIXTURE_INGREDIENTS, 'cà', 'vi');
    const exact = searchCatalogIngredients(FIXTURE_INGREDIENTS, 'heo', 'vi');
    const none = searchCatalogIngredients(FIXTURE_INGREDIENTS, 'xà lách', 'vi');

    expect(resolveComboboxAddAction(false, [], false, -1)).toEqual({ kind: 'focus_empty' });
    expect(resolveComboboxAddAction(true, ambiguous, true, 1)).toEqual({
      kind: 'commit',
      ingredient: ambiguous[1].ingredient,
    });
    expect(resolveComboboxAddAction(true, exact, true, -1)).toEqual({
      kind: 'commit',
      ingredient: exact[0].ingredient,
    });
    expect(resolveComboboxAddAction(true, ambiguous, false, -1)).toEqual({ kind: 'open_suggestions' });
    expect(resolveComboboxAddAction(true, none, false, -1)).toEqual({ kind: 'open_suggestions' });
  });

  it('renders KitchenPicker on Home SSR when catalog loads, and MSG-03 + retry when backend fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 })),
    );
    const viMessages = getMessages('vi');
    const enMessages = getMessages('en');
    const okVi = renderToStaticMarkup(await Home({ params: Promise.resolve({ locale: 'vi' }) }));
    expect(okVi).toContain('role="combobox"');
    expect(okVi).toContain('data-add-ingredient-button="true"');
    expect(okVi).toContain('<picture>');
    expect(okVi).toContain('media="(min-width: 768px)"');
    expect(okVi).toContain('type="image/avif"');
    expect(okVi).toContain('type="image/webp"');
    expect(okVi).toContain('/figma/hero-salad-384.avif 384w, /figma/hero-salad-512.avif 512w');
    expect(okVi).toContain('/figma/hero-salad-384.webp 384w, /figma/hero-salad-512.webp 512w');
    expect(okVi).toContain(
      'sizes="(min-width: 1280px) 761px, (min-width: 1024px) calc(68.19vw - 112px), 1229px"',
    );
    expect(okVi).toContain('src="/figma/hero-placeholder.svg"');
    expect(okVi).toContain(`alt="${viMessages.kitchen.heroPhotoAlt}"`);
    expect(okVi).toContain('width="512"');
    expect(okVi).toContain('height="382"');
    expect(okVi).toContain('decoding="async"');
    expect(okVi).toContain('fetchPriority="high"');
    expect(okVi).not.toContain('loading="lazy"');
    expect(okVi).not.toContain('data:image/');
    expect(okVi).not.toContain('hero-salad.png');
    expect(okVi).toContain('/figma/icon-search.svg');
    expect(okVi).toContain('/figma/icon-check.svg');
    expect(okVi).toContain('Tìm theo nguyên liệu');
    expect(okVi).toContain('Muối');
    expect(okVi).toContain('Nước mắm');
    expect(okVi).toContain('data-results-href="/vi/results"');

    const okEn = renderToStaticMarkup(await Home({ params: Promise.resolve({ locale: 'en' }) }));
    expect(okEn).toContain('Your Kitchen');
    expect(okEn).toContain('Find by ingredients');
    expect(okEn).toContain('Fish sauce');
    expect(okEn).toContain(`alt="${enMessages.kitchen.heroPhotoAlt}"`);
    expect(okEn).toContain('data-results-href="/en/results"');

    const publicFigmaDir = resolve(process.cwd(), 'public/figma');
    expect(existsSync(resolve(publicFigmaDir, 'hero-salad.png'))).toBe(false);
    for (const file of [
      'hero-salad-384.avif',
      'hero-salad-512.avif',
      'hero-salad-384.webp',
      'hero-salad-512.webp',
      'hero-placeholder.svg',
    ]) {
      expect(existsSync(resolve(publicFigmaDir, file))).toBe(true);
    }
    expect(readFileSync(resolve(publicFigmaDir, 'hero-placeholder.svg')).byteLength).toBeLessThanOrEqual(
      200,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const errVi = renderToStaticMarkup(await Home({ params: Promise.resolve({ locale: 'vi' }) }));
    expect(errVi).toContain('role="alert"');
    expect(errVi).toContain(getMessages('vi').msg.m03);
    expect(errVi).toContain(getMessages('vi').common.retry);
    expect(errVi).not.toContain('data-suggested-recipes');
  });


});

describe('SuggestedRecipes filtering and Home SSR integration with public match API', () => {
  it('filters suggestions by cuisine and paginates by 4 without inventing cards', () => {
    const initialAll = filterSuggestedRecipes(FIXTURE_SUGGESTIONS, null, 4);
    expect(initialAll.filtered).toHaveLength(5);
    expect(initialAll.visible.map((r) => r.id)).toEqual([
      'canh-trung-ca-chua',
      'dau-phu-xot-ca',
      'trung-hap-hanh',
      'rau-muong-xao-toi',
    ]);
    expect(initialAll.hasMore).toBe(true);

    const expandedAll = filterSuggestedRecipes(FIXTURE_SUGGESTIONS, null, 8);
    expect(expandedAll.visible).toHaveLength(5);
    expect(expandedAll.hasMore).toBe(false);

    const koreanOnly = filterSuggestedRecipes(FIXTURE_SUGGESTIONS, 'korean', 4);
    expect(koreanOnly.visible.map((r) => r.id)).toEqual(['trung-hap-hanh']);
    expect(koreanOnly.hasMore).toBe(false);

    const emptyCuisine = filterSuggestedRecipes(FIXTURE_SUGGESTIONS, 'european', 4);
    expect(emptyCuisine.visible).toEqual([]);
    expect(emptyCuisine.hasMore).toBe(false);
  });

  it('omits SuggestedRecipes completely when empty, and renders honest cards without fake images or missing counts when populated', () => {
    const vi = getMessages('vi');
    const en = getMessages('en');
    const emptyKitchen = { selected: [], off: [] };

    expect(
      renderToStaticMarkup(
        createElement(SuggestedRecipes, {
          locale: 'vi',
          m: vi,
          cuisines: FIXTURE_CATALOG.cuisines,
          suggestions: [],
          kitchen: emptyKitchen,
        }),
      ),
    ).toBe('');

    const twoHtml = renderToStaticMarkup(
      createElement(SuggestedRecipes, {
        locale: 'vi',
        m: vi,
        cuisines: FIXTURE_CATALOG.cuisines,
        suggestions: FIXTURE_SUGGESTIONS.slice(0, 2),
        kitchen: emptyKitchen,
      }),
    );
    expect(twoHtml).toContain('data-suggested-recipes="true"');
    expect(twoHtml).toContain('Canh trứng cà chua');
    expect(twoHtml).toContain('Đậu phụ xốt cà chua');
    expect(twoHtml).not.toContain('data-suggestions-load-more');

    const fiveEnHtml = renderToStaticMarkup(
      createElement(SuggestedRecipes, {
        locale: 'en',
        m: en,
        cuisines: FIXTURE_CATALOG.cuisines,
        suggestions: FIXTURE_SUGGESTIONS,
        kitchen: emptyKitchen,
      }),
    );
    expect(fiveEnHtml).toContain(en.suggestions.title);
    expect(fiveEnHtml).toContain('data-suggestions-load-more="true"');
    expect(fiveEnHtml).toContain('data-missing-shown="false"');
    expect(fiveEnHtml).toContain('href="/en/recipes/canh-trung-ca-chua"');
    expect(fiveEnHtml).not.toContain('<img');
    expect(fiveEnHtml).not.toContain('Thiếu');
    expect(fiveEnHtml).not.toContain('Missing');
  });

  it('loads approved suggestions via POST /api/public/recipes/match {available:[]} on Home SSR and hides block when empty or failing', async () => {
    const matchRequests: Array<{ url: string; method?: string; cache?: RequestCache; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        matchRequests.push({
          url,
          method: init?.method,
          cache: init?.cache,
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        if (url.endsWith('/api/public/catalog')) {
          return new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 });
        }
        if (url.endsWith('/api/public/recipes/match')) {
          return new Response(
            JSON.stringify({ results: FIXTURE_SUGGESTIONS, ignoredIds: [], quantityNotice: true }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      }),
    );

    const withSuggestionsHtml = renderToStaticMarkup(
      await Home({ params: Promise.resolve({ locale: 'vi' }) }),
    );
    expect(withSuggestionsHtml).toContain('data-suggested-recipes="true"');
    expect(withSuggestionsHtml).toContain('Canh trứng cà chua');
    expect(withSuggestionsHtml).toContain('href="/vi/recipes/canh-trung-ca-chua"');
    expect(
      matchRequests.find((req) => req.url.endsWith('/api/public/recipes/match')),
    ).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify({ available: [] }),
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/catalog')) {
          return new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 });
        }
        return new Response('Server error', { status: 500 });
      }),
    );
    const matchFailedHtml = renderToStaticMarkup(
      await Home({ params: Promise.resolve({ locale: 'vi' }) }),
    );
    expect(matchFailedHtml).toContain('role="combobox"');
    expect(matchFailedHtml).not.toContain('data-suggested-recipes');
  });
});
