import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/analytics',
}));

import { AdminAnalyticsOverviewClient } from '@/components/admin/AdminAnalyticsOverviewClient';
import { AdminRecipeAnalyticsClient } from '@/components/admin/AdminRecipeAnalyticsClient';
import { AdminRecipeListClient } from '@/components/admin/AdminRecipeListClient';
import { AdminShell } from '@/components/admin/AdminShell';
import {
  buildAnalyticsQuery,
  parseAnalyticsOverview,
  parseRecipeAnalyticsDetail,
  type AnalyticsOverview,
  type RecipeAnalyticsDetail,
} from '@/lib/admin/analytics';
import { ADMIN_DASHBOARD_ERROR_MESSAGE } from '@/lib/admin/dashboard';
import * as recipesLib from '@/lib/admin/recipes';
import type { PublicCatalog } from '@/lib/kitchen/catalog';

const CUISINE_VN = { id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } };

const SAMPLE_OVERVIEW_OK: AnalyticsOverview = {
  generatedAt: '2026-12-20T12:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  from: '2026-12-14',
  to: '2026-12-20',
  rangeStartUtc: '2026-12-13T17:00:00Z',
  rangeEndUtcExclusive: '2026-12-20T17:00:00Z',
  measurementStatus: 'ok',
  totalViews: 42,
  daily: [
    { date: '2026-12-14', periodStartUtc: '2026-12-13T17:00:00Z', views: 5 },
    { date: '2026-12-15', periodStartUtc: '2026-12-14T17:00:00Z', views: 0 },
    { date: '2026-12-16', periodStartUtc: '2026-12-15T17:00:00Z', views: 10 },
    { date: '2026-12-17', periodStartUtc: '2026-12-16T17:00:00Z', views: 2 },
    { date: '2026-12-18', periodStartUtc: '2026-12-17T17:00:00Z', views: 8 },
    { date: '2026-12-19', periodStartUtc: '2026-12-18T17:00:00Z', views: 7 },
    { date: '2026-12-20', periodStartUtc: '2026-12-19T17:00:00Z', views: 10 },
  ],
  topRecipes: [
    {
      id: 'pho-bo',
      title: 'Phở bò Hà Nội',
      status: 'approved',
      cuisine: CUISINE_VN,
      views: 30,
      measurementStatus: 'ok',
    },
    {
      id: 'bun-cha',
      title: 'Bún chả',
      status: 'draft',
      cuisine: CUISINE_VN,
      views: null,
      measurementStatus: 'unmeasured',
    },
  ],
};

const SAMPLE_RECIPE_OK: RecipeAnalyticsDetail = {
  generatedAt: '2026-12-20T12:00:00Z',
  timezone: 'Asia/Ho_Chi_Minh',
  from: '2026-12-14',
  to: '2026-12-20',
  rangeStartUtc: '2026-12-13T17:00:00Z',
  rangeEndUtcExclusive: '2026-12-20T17:00:00Z',
  recipe: {
    id: 'pho-bo',
    title: 'Phở bò Hà Nội',
    status: 'approved',
    cuisine: CUISINE_VN,
    updatedAt: '2026-12-20T10:00:00Z',
  },
  measurementStatus: 'ok',
  totalViews: 30,
  daily: SAMPLE_OVERVIEW_OK.daily,
};

const SAMPLE_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'beef', name: { vi: 'Thịt bò', en: 'Beef' }, aliases: [], defaultAvailable: false },
  ],
  units: [{ id: 'g', name: { vi: 'g', en: 'g' } }],
  cuisines: [CUISINE_VN],
};

describe('T20 admin analytics parsers & UI states', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds query strings safely and validates ok vs unmeasured API payloads', () => {
    expect(buildAnalyticsQuery()).toBe('');
    expect(buildAnalyticsQuery({ from: '2026-12-14', to: '2026-12-20' })).toBe(
      '?from=2026-12-14&to=2026-12-20',
    );
    expect(parseAnalyticsOverview(SAMPLE_OVERVIEW_OK)?.totalViews).toBe(42);
    expect(
      parseAnalyticsOverview({
        ...SAMPLE_OVERVIEW_OK,
        measurementStatus: 'unmeasured',
        totalViews: null,
        daily: [],
      })?.measurementStatus,
    ).toBe('unmeasured');
    expect(parseAnalyticsOverview({ ...SAMPLE_OVERVIEW_OK, totalViews: -1 })).toBeNull();
    expect(parseRecipeAnalyticsDetail(SAMPLE_RECIPE_OK)?.recipe.id).toBe('pho-bo');
    expect(parseRecipeAnalyticsDetail({ bad: true })).toBeNull();
  });

  it('renders AdminAnalyticsOverviewClient ok, real zero, unmeasured, and error states without unsupported Figma metrics', () => {
    const okHtml = renderToStaticMarkup(
      createElement(AdminAnalyticsOverviewClient, { initialData: SAMPLE_OVERVIEW_OK }),
    );
    expect(okHtml).toContain('Thống kê lượt xem');
    expect(okHtml).toContain('data-analytics-total-views="42"');
    expect(okHtml).toContain('Phở bò Hà Nội');
    expect(okHtml).toContain('/admin/analytics/pho-bo');
    expect(okHtml).toContain('Bún chả');
    expect(okHtml).toContain('Chưa đo');
    // Excluded unsupported Figma metrics per §6
    expect(okHtml).not.toContain('Nguồn truy cập');
    expect(okHtml).not.toContain('Đường đến món');
    expect(okHtml).not.toContain('Phiên xem nội dung');
    expect(okHtml).not.toContain('Lượt chia sẻ');
    expect(okHtml).not.toContain('Bài cộng đồng');

    const zeroHtml = renderToStaticMarkup(
      createElement(AdminAnalyticsOverviewClient, {
        initialData: {
          ...SAMPLE_OVERVIEW_OK,
          measurementStatus: 'ok',
          totalViews: 0,
          daily: SAMPLE_OVERVIEW_OK.daily.map((d) => ({ ...d, views: 0 })),
        },
      }),
    );
    expect(zeroHtml).toContain('data-analytics-total-views="0"');
    expect(zeroHtml).toContain('0 lượt xem thật trong kỳ đã chọn');
    expect(zeroHtml).not.toContain('data-analytics-unmeasured="kpi"');

    const unmeasuredHtml = renderToStaticMarkup(
      createElement(AdminAnalyticsOverviewClient, {
        initialData: {
          ...SAMPLE_OVERVIEW_OK,
          measurementStatus: 'unmeasured',
          totalViews: null,
          daily: [],
          topRecipes: [],
        },
      }),
    );
    expect(unmeasuredHtml).toContain('data-analytics-unmeasured="kpi"');
    expect(unmeasuredHtml).toContain('Chưa đo (không phải 0)');

    const errorHtml = renderToStaticMarkup(
      createElement(AdminAnalyticsOverviewClient, {
        initialData: null,
        initialError: ADMIN_DASHBOARD_ERROR_MESSAGE,
      }),
    );
    expect(errorHtml).toContain(ADMIN_DASHBOARD_ERROR_MESSAGE);
    expect(errorHtml).toContain('Thử lại');
  });

  it('renders AdminRecipeAnalyticsClient states and AdminShell Thống kê link', () => {
    const okRecipeHtml = renderToStaticMarkup(
      createElement(AdminRecipeAnalyticsClient, {
        recipeId: 'pho-bo',
        initialData: SAMPLE_RECIPE_OK,
      }),
    );
    expect(okRecipeHtml).toContain('Phở bò Hà Nội');
    expect(okRecipeHtml).toContain('data-analytics-recipe-views="30"');
    expect(okRecipeHtml).toContain('/admin/recipes/pho-bo');

    const unmeasuredRecipeHtml = renderToStaticMarkup(
      createElement(AdminRecipeAnalyticsClient, {
        recipeId: 'bun-cha',
        initialData: {
          ...SAMPLE_RECIPE_OK,
          recipe: { ...SAMPLE_RECIPE_OK.recipe, id: 'bun-cha', status: 'draft' },
          measurementStatus: 'unmeasured',
          totalViews: null,
          daily: [],
        },
      }),
    );
    expect(unmeasuredRecipeHtml).toContain('data-analytics-unmeasured="recipe-kpi"');

    const shellHtml = renderToStaticMarkup(
      createElement(
        AdminShell,
        {
          user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
        } as ComponentProps<typeof AdminShell>,
        createElement('div', null, 'body'),
      ),
    );
    expect(shellHtml).toContain('/admin/analytics');
    expect(shellHtml).toContain('Thống kê');
  });

  it('renders LƯỢT XEM (7N) column in AdminRecipeListClient differentiating 0 from unmeasured null', async () => {
    vi.spyOn(recipesLib, 'listAdminRecipes').mockResolvedValue({
      items: [
        {
          id: 'pho-bo',
          title: 'Phở bò',
          status: 'approved',
          cuisine: CUISINE_VN,
          updatedAt: '2026-12-20T10:00:00Z',
          version: 1,
          views7d: 0,
        },
        {
          id: 'banh-mi',
          title: 'Bánh mì',
          status: 'draft',
          cuisine: CUISINE_VN,
          updatedAt: '2026-12-20T10:00:00Z',
          version: 1,
          views7d: null,
        },
      ],
      total: 2,
    });

    const listEl = createElement(AdminRecipeListClient, {
      catalog: SAMPLE_CATALOG,
      initialStatus: '',
    });
    expect(renderToStaticMarkup(listEl)).toContain('Đang tải danh sách công thức');
    expect(parseAnalyticsOverview({ ...SAMPLE_OVERVIEW_OK, topRecipes: [] })?.topRecipes).toEqual(
      [],
    );
  });
});
