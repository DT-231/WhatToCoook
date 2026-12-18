import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api/client';
import type { CatalogIngredient, PublicCatalog } from '@/lib/kitchen/catalog';
import { MAX_INGREDIENT_ID_LENGTH, MAX_KITCHEN_IDS } from '@/lib/kitchen/store';
import {
  MAX_RECIPE_QUERY_LENGTH,
  buildHomeSearchHref,
  buildKitchenHref,
  buildMatchRequest,
  buildRecipeDetailHref,
  buildResultsFilterHref,
  computeAvailableIngredientIds,
  groupMatchedRecipes,
  isIngredientLimitExceededError,
  isQueryTooLongError,
  isRecipeQueryTooLong,
  isValidMatchResponse,
  parseHomeSearchQuery,
  parseResultsQuery,
  type MatchedRecipe,
} from './match';

const BASE_INGREDIENTS: CatalogIngredient[] = [
  { id: 'egg', name: { vi: 'Trứng', en: 'Egg' }, aliases: [], defaultAvailable: false },
  { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
  { id: 'pork', name: { vi: 'Thịt heo', en: 'Pork' }, aliases: ['heo'], defaultAvailable: false },
  { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' }, aliases: [], defaultAvailable: false },
  { id: 'salt', name: { vi: 'Muối', en: 'Salt' }, aliases: [], defaultAvailable: true },
  { id: 'sugar', name: { vi: 'Đường', en: 'Sugar' }, aliases: [], defaultAvailable: true },
  { id: 'fish-sauce', name: { vi: 'Nước mắm', en: 'Fish sauce' }, aliases: [], defaultAvailable: true },
  { id: 'cooking-oil', name: { vi: 'Dầu ăn', en: 'Cooking oil' }, aliases: [], defaultAvailable: true },
];

const BASE_CATALOG: PublicCatalog = {
  ingredients: BASE_INGREDIENTS,
  units: [{ id: 'g', name: { vi: 'g', en: 'g' } }],
  cuisines: [
    { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
    { id: 'korean', name: { vi: 'Hàn', en: 'Korean' } },
  ],
};

describe('results query parsing, available ingredient computation, and max-selected boundary', () => {
  it('computes available from chosen ingredients plus enabled default spices and reflects fish-sauce toggle', () => {
    const withAllDefaults = computeAvailableIngredientIds(
      { selected: ['egg', 'tomato'], off: [] },
      BASE_INGREDIENTS,
    );
    expect(withAllDefaults).toEqual([
      'egg',
      'tomato',
      'salt',
      'sugar',
      'fish-sauce',
      'cooking-oil',
    ]);

    const withoutFishSauce = computeAvailableIngredientIds(
      { selected: ['egg', 'tomato'], off: ['fish-sauce'] },
      BASE_INGREDIENTS,
    );
    expect(withoutFishSauce).toEqual(['egg', 'tomato', 'salt', 'sugar', 'cooking-oil']);
    expect(withoutFishSauce).not.toContain('fish-sauce');

    expect(
      buildMatchRequest({ selected: ['egg'], off: ['fish-sauce'] }, BASE_CATALOG, 'vietnamese'),
    ).toEqual({
      available: ['egg', 'salt', 'sugar', 'cooking-oil'],
      cuisineId: 'vietnamese',
    });
    expect(buildMatchRequest({ selected: ['egg'], off: [] }, BASE_CATALOG, null)).toEqual({
      available: ['egg', 'salt', 'sugar', 'fish-sauce', 'cooking-oil'],
    });
  });

  it('does not silently drop selected ingredients when selected + enabled defaults exceed MAX_KITCHEN_IDS (100)', () => {
    const manyCustom: CatalogIngredient[] = Array.from({ length: 105 }, (_, idx) => ({
      id: `ing-${idx}`,
      name: { vi: `NL ${idx}`, en: `Ing ${idx}` },
      aliases: [],
      defaultAvailable: false,
    }));
    const largeCatalog: PublicCatalog = {
      ...BASE_CATALOG,
      ingredients: [...manyCustom, ...BASE_INGREDIENTS.filter((i) => i.defaultAvailable)],
    };

    // 98 selected + 4 defaults = 102 total: every single chosen ingredient and enabled default is preserved
    const selected98 = manyCustom.slice(0, 98).map((i) => i.id);
    const query98 = parseResultsQuery({ i: selected98.join(',') }, largeCatalog);
    expect(query98.kitchen.selected).toHaveLength(98);

    const req102 = buildMatchRequest(query98.kitchen, largeCatalog, null);
    expect(req102.available).toHaveLength(102);
    expect(req102.available!.slice(0, 98)).toEqual(selected98);
    expect(req102.available!.slice(98)).toEqual(['salt', 'sugar', 'fish-sauce', 'cooking-oil']);

    // 101 selected + 0 defaults = 101 total: also preserved without silent truncation at MAX_KITCHEN_IDS
    const selected101 = manyCustom.slice(0, MAX_KITCHEN_IDS + 1).map((i) => i.id);
    const query101 = parseResultsQuery(
      { i: selected101.join(','), off: 'salt,sugar,fish-sauce,cooking-oil' },
      largeCatalog,
    );
    expect(query101.kitchen.selected).toHaveLength(101);
    const req101 = buildMatchRequest(query101.kitchen, largeCatalog, null);
    expect(req101.available).toEqual(selected101);

    expect(
      isIngredientLimitExceededError(
        new ApiError(400, 'VALIDATION_FAILED', [
          { field: 'available', code: 'LIMIT_EXCEEDED', message: 'Too many' },
        ]),
      ),
    ).toBe(true);
    expect(
      isIngredientLimitExceededError(
        new ApiError(400, 'VALIDATION_FAILED', [
          { field: 'cuisineId', code: 'UNKNOWN_CUISINE', message: 'Bad cuisine' },
        ]),
      ),
    ).toBe(false);
    expect(isIngredientLimitExceededError(new ApiError(500, 'INTERNAL_ERROR'))).toBe(false);
  });

  it('sanitizes unknown and malformed i, off, and cuisine query boundaries and detects explicit empty kitchen', () => {
    const tooLong = 'x'.repeat(MAX_INGREDIENT_ID_LENGTH + 1);
    const parsed = parseResultsQuery(
      {
        i: [' egg ,unknown-ing,,bad\u0000id,salt', `tomato,${tooLong},egg`],
        off: ['fish-sauce,egg,unknown-spice,bad\nid'],
        cuisine: 'unknown-cuisine',
      },
      BASE_CATALOG,
    );
    expect(parsed).toEqual({
      kitchen: { selected: ['egg', 'tomato'], off: ['fish-sauce'] },
      rawKitchen: {
        selected: ['egg', 'unknown-ing', 'salt', 'tomato'],
        off: ['fish-sauce', 'egg', 'unknown-spice'],
      },
      cuisineId: null,
      hasUrlKitchen: true,
      explicitEmptyKitchen: false,
      mode: 'kitchen',
      query: '',
      draftQuery: null,
      useKitchen: true,
    });

    // Comma-joined or control-char cuisine falls back to null ("All")
    expect(parseResultsQuery('?i=egg&cuisine=vietnamese,korean', BASE_CATALOG).cuisineId).toBeNull();
    expect(parseResultsQuery('?i=egg&cuisine=bad%00id', BASE_CATALOG).cuisineId).toBeNull();
    expect(parseResultsQuery('?i=egg&cuisine=%20%20', BASE_CATALOG).cuisineId).toBeNull();
    expect(parseResultsQuery({ i: 'egg', cuisine: ['korean', 'vietnamese'] }, BASE_CATALOG).cuisineId).toBe(
      'korean',
    );

    // Explicit empty kitchen (?i= or ?i=unknown-only) vs no URL kitchen params
    expect(parseResultsQuery('', BASE_CATALOG)).toMatchObject({
      hasUrlKitchen: false,
      explicitEmptyKitchen: false,
    });
    expect(parseResultsQuery('?cuisine=korean', BASE_CATALOG)).toMatchObject({
      hasUrlKitchen: false,
      explicitEmptyKitchen: false,
      cuisineId: 'korean',
    });
    expect(parseResultsQuery('?i=', BASE_CATALOG)).toMatchObject({
      kitchen: { selected: [], off: [] },
      hasUrlKitchen: true,
      explicitEmptyKitchen: true,
    });
    expect(parseResultsQuery('?i=unknown-ing', BASE_CATALOG)).toMatchObject({
      kitchen: { selected: [], off: [] },
      hasUrlKitchen: true,
      explicitEmptyKitchen: true,
    });
  });
});

describe('backend order preservation and URL builders for filter, edit kitchen, and T11 detail context', () => {
  it('groups recipes by group while strictly preserving backend group and item encounter order', () => {
    const sample = (id: string, group: number, groupLabel: string): MatchedRecipe => ({
      id,
      title: id.toUpperCase(),
      language: 'vi',
      cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
      group,
      groupLabel,
      missingMain: [],
      missingSecondary: [],
      missingTotal: group,
    });

    // Deliberately inverted group and recipe IDs to prove zero frontend sorting
    const inverted = [sample('z-first', 2, '3-5'), sample('b-second', 1, '1-2'), sample('a-third', 1, '1-2')];
    const sections = groupMatchedRecipes(inverted);
    expect(sections.map((s) => ({ group: s.group, ids: s.items.map((i) => i.id) }))).toEqual([
      { group: 2, ids: ['z-first'] },
      { group: 1, ids: ['b-second', 'a-third'] },
    ]);
  });

  it('encodes filter, edit-kitchen, and T11 recipe links with kitchen, cuisine, missing order, and explicit empty flag', () => {
    const kitchen = { selected: ['egg', 'tomato'], off: ['fish-sauce'] };

    expect(buildKitchenHref('vi', kitchen)).toBe('/vi?i=egg,tomato&off=fish-sauce');
    expect(buildKitchenHref('vi', { selected: [], off: [] }, false)).toBe('/vi');
    expect(buildKitchenHref('vi', { selected: [], off: [] }, true)).toBe('/vi?i=');

    expect(buildResultsFilterHref('vi', kitchen, 'korean')).toBe(
      '/vi/results?i=egg,tomato&off=fish-sauce&cuisine=korean',
    );
    expect(buildResultsFilterHref('vi', kitchen, null)).toBe('/vi/results?i=egg,tomato&off=fish-sauce');
    expect(buildResultsFilterHref('vi', { selected: [], off: [] }, 'korean', true)).toBe(
      '/vi/results?i=&cuisine=korean',
    );

    expect(
      buildRecipeDetailHref('en', 'canh-ca-chua-trung', {
        kitchen,
        cuisineId: 'vietnamese',
        missingIds: ['pork', 'scallion', 'fish-sauce'],
      }),
    ).toBe(
      '/en/recipes/canh-ca-chua-trung?i=egg,tomato&off=fish-sauce&cuisine=vietnamese&missing=pork,scallion,fish-sauce',
    );
    expect(
      buildRecipeDetailHref('vi', 'ready-dish', {
        kitchen: { selected: [], off: [] },
        cuisineId: null,
        missingIds: [],
      }),
    ).toBe('/vi/recipes/ready-dish?missing=');
    expect(
      buildRecipeDetailHref('vi', 'ready-dish', {
        kitchen: { selected: [], off: [] },
        cuisineId: null,
      }),
    ).toBe('/vi/recipes/ready-dish');
  });

  it('T12: builds name-only and combined name+kitchen requests, URLs, and 200-codepoint validation boundaries', () => {
    const kitchen = { selected: ['egg', 'tomato'], off: ['fish-sauce'] };

    // 1. Name-only (?q=... without k=1) preserves URL kitchen & cuisine, but omits available in match request
    const nameOnlyParsed = parseResultsQuery(
      { q: '  PHỞ\t\tBÒ  ', i: 'egg,tomato', off: 'fish-sauce', cuisine: 'vietnamese' },
      BASE_CATALOG,
    );
    expect(nameOnlyParsed).toMatchObject({
      mode: 'name',
      query: '  PHỞ\t\tBÒ  ',
      useKitchen: false,
      cuisineId: 'vietnamese',
      kitchen,
    });
    expect(
      buildMatchRequest(nameOnlyParsed.kitchen, BASE_CATALOG, nameOnlyParsed.cuisineId, {
        query: nameOnlyParsed.query,
        useKitchen: nameOnlyParsed.useKitchen,
      }),
    ).toEqual({
      q: '  PHỞ\t\tBÒ  ',
      cuisineId: 'vietnamese',
    });

    // 2. Combined Name + Kitchen (?q=...&k=1) sends both q and available (reflecting fish-sauce OFF)
    const combinedParsed = parseResultsQuery(
      { q: 'phở', k: '1', i: 'egg,tomato', off: 'fish-sauce', cuisine: 'vietnamese' },
      BASE_CATALOG,
    );
    expect(combinedParsed.useKitchen).toBe(true);
    expect(
      buildMatchRequest(combinedParsed.kitchen, BASE_CATALOG, combinedParsed.cuisineId, {
        query: combinedParsed.query,
        useKitchen: combinedParsed.useKitchen,
      }),
    ).toEqual({
      q: 'phở',
      available: ['egg', 'tomato', 'salt', 'sugar', 'cooking-oil'],
      cuisineId: 'vietnamese',
    });

    // 3. Whitespace-only q in mode=name resolves to empty query
    expect(parseResultsQuery('?mode=name&q=%20%09%0A&k=1', BASE_CATALOG)).toMatchObject({
      mode: 'name',
      query: '',
      useKitchen: true,
    });

    // 4. URL builders for home, filter, clear-keyword, and T11 detail
    expect(buildHomeSearchHref('vi', { mode: 'name', useKitchen: true, cuisineId: 'korean' })).toBe(
      '/vi?mode=name&k=1&cuisine=korean',
    );
    expect(buildHomeSearchHref('en', { mode: 'kitchen' })).toBe('/en');
    expect(
      buildResultsFilterHref('vi', kitchen, 'korean', false, {
        mode: 'name',
        query: 'phở bò',
        useKitchen: true,
      }),
    ).toBe('/vi/results?i=egg,tomato&off=fish-sauce&q=ph%E1%BB%9F%20b%C3%B2&k=1&cuisine=korean');
    // Clearing keyword returns to kitchen mode while preserving kitchen + cuisine
    expect(buildResultsFilterHref('vi', kitchen, 'korean', false, { mode: 'kitchen' })).toBe(
      '/vi/results?i=egg,tomato&off=fish-sauce&cuisine=korean',
    );
    // Detail link from Name-only omits missing= (US-29 AC03) while keeping kitchen + q + cuisine
    expect(
      buildRecipeDetailHref('vi', 'pho-bo', {
        kitchen,
        cuisineId: 'vietnamese',
        query: 'phở',
        useKitchen: false,
        missingIds: ['pork'],
      }),
    ).toBe('/vi/recipes/pho-bo?i=egg,tomato&off=fish-sauce&q=ph%E1%BB%9F&cuisine=vietnamese');
    // Detail link from Combined mode includes k=1 and missing=
    expect(
      buildRecipeDetailHref('vi', 'pho-bo', {
        kitchen,
        cuisineId: 'vietnamese',
        query: 'phở',
        useKitchen: true,
        missingIds: ['pork'],
      }),
    ).toBe(
      '/vi/recipes/pho-bo?i=egg,tomato&off=fish-sauce&q=ph%E1%BB%9F&k=1&cuisine=vietnamese&missing=pork',
    );

    // 5. 200 Unicode code points boundary & name-only null group validator
    const emoji200 = '🍜'.repeat(MAX_RECIPE_QUERY_LENGTH);
    const emoji201 = '🍜'.repeat(MAX_RECIPE_QUERY_LENGTH + 1);
    expect(isRecipeQueryTooLong(emoji200)).toBe(false);
    expect(isRecipeQueryTooLong(emoji201)).toBe(true);
    expect(
      isQueryTooLongError(
        new ApiError(400, 'VALIDATION_FAILED', [
          { field: 'q', code: 'TOO_LONG', message: 'Too long' },
        ]),
      ),
    ).toBe(true);
    expect(
      isValidMatchResponse(
        {
          results: [
            {
              id: 'pho-bo',
              title: 'Phở bò',
              language: 'vi',
              cuisine: null,
              group: null,
              groupLabel: null,
              missingMain: [],
              missingSecondary: [],
              missingTotal: null,
            },
          ],
          ignoredIds: [],
          quantityNotice: false,
        },
        false,
      ),
    ).toBe(true);

    // 6. T12 R1 regressions: Edit-kitchen context preservation (q/k=1/cuisine), Home editor vs Name tab, and dq draft sync
    expect(
      buildKitchenHref('vi', kitchen, false, {
        includeKitchenParams: true,
        query: 'phở',
        useKitchen: true,
        cuisineId: 'vietnamese',
      }),
    ).toBe('/vi?i=egg,tomato&off=fish-sauce&q=ph%E1%BB%9F&k=1&cuisine=vietnamese');
    expect(
      buildKitchenHref('vi', kitchen, false, {
        includeKitchenParams: false,
        query: 'phở',
        useKitchen: true,
        cuisineId: 'vietnamese',
      }),
    ).toBe('/vi?q=ph%E1%BB%9F&k=1&cuisine=vietnamese');
    expect(
      buildKitchenHref('vi', { selected: [], off: [] }, false, {
        includeKitchenParams: false,
      }),
    ).toBe('/vi');

    // Landing on /vi?i=egg,tomato&off=fish-sauce&q=phở&k=1&cuisine=vietnamese opens Kitchen Editor (mode='kitchen') while retaining q/k=1/cuisine
    expect(
      parseHomeSearchQuery(
        '?i=egg,tomato&off=fish-sauce&q=ph%E1%BB%9F&k=1&cuisine=vietnamese',
        BASE_CATALOG,
      ),
    ).toEqual({
      mode: 'kitchen',
      query: 'phở',
      draftQuery: null,
      useKitchen: true,
      cuisineId: 'vietnamese',
    });
    // Home Name tab with unsubmitted draft (?mode=name&dq=phở) opens Name tab with draftQuery='phở'
    expect(parseHomeSearchQuery('?mode=name&dq=ph%E1%BB%9F', BASE_CATALOG)).toEqual({
      mode: 'name',
      query: '',
      draftQuery: 'phở',
      useKitchen: false,
      cuisineId: null,
    });
    expect(
      buildHomeSearchHref('en', {
        mode: 'name',
        useKitchen: true,
        draftQuery: 'phở',
        cuisineId: 'vietnamese',
      }),
    ).toBe('/en?mode=name&k=1&dq=ph%E1%BB%9F&cuisine=vietnamese');
    expect(
      parseResultsQuery('?i=egg&q=canh&k=1&dq=ph%E1%BB%9F%20b%C3%B2&cuisine=vietnamese', BASE_CATALOG),
    ).toMatchObject({
      mode: 'name',
      query: 'canh',
      draftQuery: 'phở bò',
      useKitchen: true,
      cuisineId: 'vietnamese',
    });
    expect(parseResultsQuery('?q=canh&dq=', BASE_CATALOG).draftQuery).toBe('');
    expect(parseResultsQuery('?q=canh&dq=canh', BASE_CATALOG).draftQuery).toBeNull();
  });
});
