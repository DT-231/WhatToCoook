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
import { DefaultSpices } from './DefaultSpices';
import { SelectedChips, resolveChipRemoveFocus } from './SelectedChips';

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

  it('renders KitchenPicker on Home SSR when catalog loads, and MSG-03 + retry when backend fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(FIXTURE_CATALOG), { status: 200 })),
    );
    const okVi = renderToStaticMarkup(await Home({ params: Promise.resolve({ locale: 'vi' }) }));
    expect(okVi).toContain('role="combobox"');
    expect(okVi).toContain('Muối');
    expect(okVi).toContain('Nước mắm');
    expect(okVi).toContain('data-results-href="/vi/results"');

    const okEn = renderToStaticMarkup(await Home({ params: Promise.resolve({ locale: 'en' }) }));
    expect(okEn).toContain('Your Kitchen');
    expect(okEn).toContain('Fish sauce');
    expect(okEn).toContain('data-results-href="/en/results"');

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
  });
});
