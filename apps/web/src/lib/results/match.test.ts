import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api/client';
import type { CatalogIngredient, PublicCatalog } from '@/lib/kitchen/catalog';
import { MAX_INGREDIENT_ID_LENGTH, MAX_KITCHEN_IDS } from '@/lib/kitchen/store';
import {
  buildKitchenHref,
  buildMatchRequest,
  buildRecipeDetailHref,
  buildResultsFilterHref,
  computeAvailableIngredientIds,
  groupMatchedRecipes,
  isIngredientLimitExceededError,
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
    expect(req102.available.slice(0, 98)).toEqual(selected98);
    expect(req102.available.slice(98)).toEqual(['salt', 'sugar', 'fish-sauce', 'cooking-oil']);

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
});
