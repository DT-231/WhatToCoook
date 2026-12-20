import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { redirectMock } = vi.hoisted(() => ({
  redirectMock: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [] }),
}));

import AdminRecipesPage from '@/app/admin/(protected)/recipes/page';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { AdminRecipeListClient } from '@/components/admin/AdminRecipeListClient';
import {
  ADMIN_DASHBOARD_ERROR_MESSAGE,
  fetchAdminDashboard,
  formatDashboardGeneratedAt,
  parseAdminDashboardResponse,
  type AdminDashboardResponse,
} from '@/lib/admin/dashboard';
import {
  buildAdminRecipeListQuery,
  parseAdminRecipeStatusFilter,
  type AdminRecipeStatus,
} from '@/lib/admin/recipes';
import * as serverAuth from '@/lib/admin/serverAuth';
import * as apiClient from '@/lib/api/client';
import type { PublicCatalog } from '@/lib/kitchen/catalog';

const SAMPLE_DASHBOARD: AdminDashboardResponse = {
  generatedAt: '2026-12-20T16:59:59Z',
  timezone: 'Asia/Ho_Chi_Minh',
  recipes: {
    status: 'ok',
    data: {
      draft: 2,
      pendingReview: 3,
      approved: 12,
      rejected: 1,
      withdrawn: 4,
      total: 22,
      pendingCount: 3,
    },
  },
  catalog: {
    status: 'ok',
    data: {
      ingredients: 45,
      units: 12,
      cuisines: 6,
    },
  },
  recentEdits: {
    status: 'ok',
    data: [
      {
        id: 'canh-ca-chua-trung',
        title: 'Canh cà chua trứng',
        status: 'pending_review',
        cuisine: { id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } },
        updatedAt: '2026-12-20T17:00:00Z',
      },
    ],
  },
  views: {
    status: 'unavailable',
    windowDays: 7,
    timezone: 'Asia/Ho_Chi_Minh',
  },
};

describe('T18 admin dashboard helpers', () => {
  it('formats UTC generatedAt in Asia/Ho_Chi_Minh across day boundary', () => {
    expect(formatDashboardGeneratedAt('2026-12-20T16:59:59Z')).toBe('23:59:59 · 20/12/2026');
    expect(formatDashboardGeneratedAt('2026-12-20T17:00:00Z')).toBe('00:00:00 · 21/12/2026');
    expect(formatDashboardGeneratedAt('invalid')).toBe('—');
  });

  it('fetches /api/admin/dashboard with cache: no-store on open and refresh', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.cache).toBe('no-store');
      expect(init?.method).toBe('GET');
      return new Response(JSON.stringify(SAMPLE_DASHBOARD), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const first = await fetchAdminDashboard(fetchMock as unknown as typeof fetch);
    const second = await fetchAdminDashboard(fetchMock as unknown as typeof fetch);
    expect(first).toEqual(SAMPLE_DASHBOARD);
    expect(second).toEqual(SAMPLE_DASHBOARD);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/admin/dashboard');
  });

  it('normalizes a malformed single block to error without losing valid sibling blocks', () => {
    const parsed = parseAdminDashboardResponse({
      generatedAt: '2026-12-20T16:59:59Z',
      timezone: 'Asia/Ho_Chi_Minh',
      recipes: { status: 'ok', data: { draft: -1 } },
      catalog: { status: 'ok', data: { ingredients: 45, units: 12, cuisines: 6 } },
      recentEdits: { status: 'ok', data: [] },
      views: { status: 'unavailable', windowDays: 7, timezone: 'Asia/Ho_Chi_Minh' },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.recipes).toEqual({ status: 'error', data: null });
    expect(parsed?.catalog).toEqual({
      status: 'ok',
      data: { ingredients: 45, units: 12, cuisines: 6 },
    });
    expect(parsed?.recentEdits).toEqual({ status: 'ok', data: [] });
  });
});

describe('T18 AdminOverview rendering states', () => {
  it('renders all 5 recipe statuses, catalog counts, recent edits, Asia/Ho_Chi_Minh time, and Chưa có dữ liệu for views', () => {
    const html = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: SAMPLE_DASHBOARD,
      }),
    );

    expect(html).toContain('23:59:59 · 20/12/2026');
    expect(html).toContain('Asia/Ho_Chi_Minh');
    expect(html).toContain('ĐÃ ĐĂNG');
    expect(html).toContain('>12<');
    expect(html).toContain('CHỜ DUYỆT');
    expect(html).toContain('>3<');
    expect(html).toContain('BẢN NHÁP');
    expect(html).toContain('>2<');
    expect(html).toContain('BỊ TỪ CHỐI');
    expect(html).toContain('>1<');
    expect(html).toContain('ĐÃ RÚT');
    expect(html).toContain('>4<');
    expect(html).toContain('NGUYÊN LIỆU');
    expect(html).toContain('>45<');
    expect(html).toContain('ĐƠN VỊ');
    expect(html).toContain('NHÓM ẨM THỰC');
    expect(html).toContain('>6<');
    expect(html).toContain('Canh cà chua trứng');
    expect(html).toContain('Chưa có dữ liệu');
    expect(html).toContain('/admin/analytics');
    // Unbuilt links/fake analytics stay hidden per UI01/AQ-03
    expect(html).not.toContain('12.480');
    expect(html).not.toContain('LƯỢT TÌM KIẾM');
    expect(html).not.toContain('/admin/members');
    expect(html).not.toContain('/admin/policies');
  });

  it('shows exact A-MSG-05 only on failed block and keeps sibling blocks usable without false 0', () => {
    const partialFailHtml = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: {
          ...SAMPLE_DASHBOARD,
          recipes: { status: 'error', data: null },
        },
      }),
    );

    expect(partialFailHtml).toContain(ADMIN_DASHBOARD_ERROR_MESSAGE);
    expect(partialFailHtml).not.toContain('ĐÃ ĐĂNG');
    expect(partialFailHtml).toContain('NGUYÊN LIỆU');
    expect(partialFailHtml).toContain('>45<');
    expect(partialFailHtml).toContain('Canh cà chua trứng');
    expect(partialFailHtml).toContain('Chưa có dữ liệu');
  });

  it('shows exact A-MSG-05 and zero fake numbers on total dashboard error', () => {
    const errorHtml = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: null,
        initialError: ADMIN_DASHBOARD_ERROR_MESSAGE,
      }),
    );

    expect(errorHtml).toContain(ADMIN_DASHBOARD_ERROR_MESSAGE);
    expect(errorHtml).toContain('Thử lại');
    expect(errorHtml).not.toContain('Chưa có dữ liệu');
    expect(errorHtml).not.toContain('ĐÃ ĐĂNG');
    expect(errorHtml).not.toContain('NGUYÊN LIỆU');
  });

  it('renders live T20 views total and top recipe links when views block is ok, and isolates views error', () => {
    const okViewsHtml = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: {
          ...SAMPLE_DASHBOARD,
          views: {
            status: 'ok',
            windowDays: 7,
            timezone: 'Asia/Ho_Chi_Minh',
            totalViews: 128,
            topRecipes: [
              {
                id: 'pho-bo',
                title: 'Phở bò',
                status: 'approved',
                views: 92,
              },
            ],
          },
        },
      }),
    );
    expect(okViewsHtml).toContain('>128<');
    expect(okViewsHtml).toContain('Phở bò');
    expect(okViewsHtml).toContain('/admin/analytics/pho-bo');
    expect(okViewsHtml).toContain('/admin/analytics');

    const isolatedViewsErrorHtml = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: {
          ...SAMPLE_DASHBOARD,
          views: {
            status: 'error',
            windowDays: 7,
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
      }),
    );
    expect(isolatedViewsErrorHtml).toContain('ĐÃ ĐĂNG');
    expect(isolatedViewsErrorHtml).toContain(ADMIN_DASHBOARD_ERROR_MESSAGE);
    expect(isolatedViewsErrorHtml).not.toContain('Chưa có dữ liệu');
  });
});

const SAMPLE_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
  ],
  units: [{ id: 'piece', name: { vi: 'quả', en: 'piece' } }],
  cuisines: [{ id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } }],
};

describe('T18-QA01 dashboard status links to admin recipes filter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    redirectMock.mockClear();
  });

  it('accepts only allowlisted recipe statuses and rejects invalid or duplicate values', () => {
    const allowed: AdminRecipeStatus[] = [
      'draft',
      'pending_review',
      'approved',
      'rejected',
      'withdrawn',
    ];
    for (const status of allowed) {
      expect(parseAdminRecipeStatusFilter(status)).toBe(status);
      expect(buildAdminRecipeListQuery({ status, page: 0, size: 20 })).toBe(
        `/api/admin/recipes?status=${status}&page=0&size=20`,
      );
    }

    for (const invalid of [
      undefined,
      null,
      '',
      'all',
      'APPROVED',
      'approved ',
      'toString',
      'constructor',
      '<script>',
      ['approved'],
      ['draft', 'approved'],
    ]) {
      expect(parseAdminRecipeStatusFilter(invalid)).toBe('');
    }
  });

  it('wires dashboard status card hrefs through AdminRecipesPage into active list filter and falls back cleanly', async () => {
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValue({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });
    vi.spyOn(apiClient, 'apiGet').mockResolvedValue(SAMPLE_CATALOG);

    const dashboardHtml = renderToStaticMarkup(
      createElement(AdminOverview, {
        username: 'po-owner',
        initialDashboard: SAMPLE_DASHBOARD,
      }),
    );

    const linkedStatuses: Array<{ status: AdminRecipeStatus; label: string }> = [
      { status: 'approved', label: 'Đã đăng' },
      { status: 'draft', label: 'Bản nháp' },
      { status: 'rejected', label: 'Bị từ chối' },
      { status: 'withdrawn', label: 'Đã rút' },
    ];

    for (const { status, label } of linkedStatuses) {
      expect(dashboardHtml).toContain(`href="/admin/recipes?status=${status}"`);

      const pageElement = await AdminRecipesPage({
        searchParams: Promise.resolve({ status }),
      });
      const pageHtml = renderToStaticMarkup(pageElement);
      expect(pageHtml).toContain(`aria-pressed="true"`);
      expect(pageHtml).toMatch(
        new RegExp(`<button[^>]*aria-pressed="true"[^>]*>.*?${label}.*?</button>`),
      );
      expect(pageHtml).toContain('Xóa bộ lọc');
    }

    const fallbackHtml = renderToStaticMarkup(
      await AdminRecipesPage({
        searchParams: Promise.resolve({ status: 'not-a-status' }),
      }),
    );
    expect(fallbackHtml).toMatch(
      /<button[^>]*aria-pressed="true"[^>]*>.*?Tất cả.*?<\/button>/,
    );
    expect(fallbackHtml).not.toContain('Xóa bộ lọc');
  });

  it('preserves allowlisted status and drops invalid status on unauthenticated login redirect', async () => {
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValue({
      status: 'unauthenticated',
      hadSessionCookie: false,
    });

    await expect(
      AdminRecipesPage({ searchParams: Promise.resolve({ status: 'rejected' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/admin/login?next=%2Fadmin%2Frecipes%3Fstatus%3Drejected');

    await expect(
      AdminRecipesPage({ searchParams: Promise.resolve({ status: 'evil' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/admin/login?next=%2Fadmin%2Frecipes');
  });

  it('uses distinct key per allowlisted initialStatus so client navigation resets stale filter state', () => {
    const approvedEl = AdminRecipeListClient({
      catalog: SAMPLE_CATALOG,
      initialStatus: 'approved',
    });
    const allEl = AdminRecipeListClient({
      catalog: SAMPLE_CATALOG,
      initialStatus: '',
    });
    const invalidEl = AdminRecipeListClient({
      catalog: SAMPLE_CATALOG,
      initialStatus: 'bogus' as AdminRecipeStatus,
    });

    expect(approvedEl.key).toBe('approved');
    expect(allEl.key).toBe('all');
    expect(invalidEl.key).toBe('all');
  });
});
