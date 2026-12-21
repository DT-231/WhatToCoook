import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/review',
}));

import { AdminAuditDetailModal } from '@/components/admin/AdminAuditDetailModal';
import { AdminHistoryClient } from '@/components/admin/AdminHistoryClient';
import { AdminRecipeListClient } from '@/components/admin/AdminRecipeListClient';
import { AdminReviewDetailClient } from '@/components/admin/AdminReviewDetailClient';
import { AdminReviewQueueClient } from '@/components/admin/AdminReviewQueueClient';
import {
  AUDIT_ACTION_FILTER_OPTIONS,
  buildAdminAuditQuery,
  formatAuditAction,
  formatAuditSnapshotLines,
  formatAuditTargetType,
  listAdminAuditLogs,
  type AuditLogEntry,
} from '@/lib/admin/audit';
import {
  ADMIN_STATUS_META,
  buildReviewQueueQuery,
  decideAdminRecipe,
  evaluateRecipeReviewChecks,
  listReviewQueue,
  type AdminRecipeDetail,
} from '@/lib/admin/recipes';
import type { PublicCatalog } from '@/lib/kitchen/catalog';

const TEST_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
  ],
  units: [{ id: 'piece', name: { vi: 'quả', en: 'piece' } }],
  cuisines: [{ id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } }],
};

const PENDING_RECIPE: AdminRecipeDetail = {
  id: 'canh-ca-chua-trung',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 4,
  status: 'pending_review',
  cuisine: { id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 0,
      ingredient: { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '3',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
  ],
  steps: [{ position: 0, content: 'Xào cà chua cho mềm rồi thêm nước.' }],
  source: {
    title: 'Vicky Pham',
    url: 'https://www.vickypham.com/recipe',
    accessedOn: '2026-12-20',
  },
  reviewNotes: [],
  version: 2,
  updatedAt: '2026-12-20T14:10:00Z',
};

describe('T17 review queue & decision helpers', () => {
  it('exposes all 5 workflow statuses in ADMIN_STATUS_META and builds review-queue query', () => {
    expect(Object.keys(ADMIN_STATUS_META).sort()).toEqual([
      'approved',
      'draft',
      'pending_review',
      'rejected',
      'withdrawn',
    ]);
    expect(
      buildReviewQueueQuery({ cuisineId: 'vietnamese', q: '  canh ', page: 1, size: 10 }),
    ).toBe('/api/admin/review-queue?cuisineId=vietnamese&q=canh&page=1&size=10');
  });

  it('calls GET /api/admin/review-queue and POST /api/admin/recipes/{id}/decision with CSRF header', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'csrf-123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/admin/review-queue')) {
        return new Response(JSON.stringify({ items: [], total: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/admin/recipes/canh-ca-chua-trung/decision') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body).toEqual({
          decision: 'reject',
          reason: 'Thiếu đơn vị chuẩn',
          version: 2,
        });
        return new Response(
          JSON.stringify({ ...PENDING_RECIPE, status: 'rejected', version: 3 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(null, { status: 404 });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const queue = await listReviewQueue({ page: 0, size: 20 });
      expect(queue).toEqual({ items: [], total: 0 });

      const decided = await decideAdminRecipe('canh-ca-chua-trung', {
        decision: 'reject',
        reason: 'Thiếu đơn vị chuẩn',
        version: 2,
      });
      expect(decided.status).toBe('rejected');
      expect(decided.version).toBe(3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('evaluates real review checks including unresolved reviewNotes', () => {
    const cleanChecks = evaluateRecipeReviewChecks(PENDING_RECIPE);
    expect(cleanChecks.every((c) => c.tone === 'ok')).toBe(true);

    const flaggedChecks = evaluateRecipeReviewChecks({
      ...PENDING_RECIPE,
      reviewNotes: ['Cần kiểm lại khẩu phần'],
    });
    const noteCheck = flaggedChecks.find((c) => c.key === 'reviewNotes');
    expect(noteCheck?.tone).toBe('error');
    expect(noteCheck?.notes).toEqual(['Cần kiểm lại khẩu phần']);
  });
});

describe('T17 audit query & formatting helpers', () => {
  it('builds /api/admin/audit query with all supported filters', () => {
    expect(
      buildAdminAuditQuery({
        actor: 'admin',
        action: 'RECIPE_REJECT',
        targetType: 'recipe',
        from: '2026-12-19',
        to: '2026-12-20',
        page: 2,
        size: 20,
      }),
    ).toBe(
      '/api/admin/audit?actor=admin&action=RECIPE_REJECT&targetType=recipe&from=2026-12-19&to=2026-12-20&page=2&size=20',
    );
  });

  it('formats audit labels and before/after snapshot lines cleanly', () => {
    expect(formatAuditTargetType('recipe')).toBe('Công thức');
    expect(formatAuditTargetType('ingredient')).toBe('Nguyên liệu');
    expect(formatAuditTargetType('policy_page')).toBe('Chính sách');
    expect(formatAuditAction('RECIPE_APPROVE')).toBe('Chấp nhận');
    expect(formatAuditAction('RECIPE_REJECT')).toBe('Từ chối');
    expect(formatAuditAction('IMPORT_CREATE')).toBe('Import JSON');
    expect(formatAuditAction('PASSWORD_RESET')).toBe('Đặt lại mật khẩu');
    expect(formatAuditAction('POLICY_DRAFT_CREATE')).toBe('Tạo nháp chính sách');
    expect(formatAuditAction('POLICY_DRAFT_UPDATE')).toBe('Cập nhật nháp chính sách');
    expect(formatAuditAction('POLICY_PUBLISH')).toBe('Công bố chính sách');

    expect(
      formatAuditSnapshotLines({
        status: 'pending_review',
        servings: 4,
        optional: false,
        note: null,
      }),
    ).toEqual([
      'status: "pending_review"',
      'servings: 4',
      'optional: false',
      'note: null',
    ]);
    expect(formatAuditSnapshotLines(null)).toEqual([]);
  });

  it('matches all backend producer audit actions in filter options and labels (T17-QA-01)', () => {
    // Khớp hằng số producer BE: RecipeAdminService, CatalogAdminTxService,
    // JsonImportService.AUDIT_ACTION ("IMPORT_CREATE"), AdminAccountService.RESET_AUDIT_ACTION ("PASSWORD_RESET").
    const expectedProducerActions = [
      'RECIPE_CREATE',
      'RECIPE_UPDATE',
      'RECIPE_STATUS_CHANGE',
      'RECIPE_APPROVE',
      'RECIPE_REJECT',
      'INGREDIENT_CREATE',
      'INGREDIENT_UPDATE',
      'INGREDIENT_DELETE',
      'UNIT_CREATE',
      'UNIT_UPDATE',
      'UNIT_DELETE',
      'CUISINE_CREATE',
      'CUISINE_UPDATE',
      'CUISINE_DELETE',
      'IMPORT_CREATE',
      'PASSWORD_RESET',
      'POLICY_DRAFT_CREATE',
      'POLICY_DRAFT_UPDATE',
      'POLICY_PUBLISH',
    ];
    const optionValues = AUDIT_ACTION_FILTER_OPTIONS.map((opt) => opt.value).filter(Boolean);
    expect(optionValues).toEqual(expectedProducerActions);
    expect(optionValues).not.toContain('JSON_IMPORT');
    expect(optionValues).not.toContain('ADMIN_PASSWORD_RESET');

    for (const action of expectedProducerActions) {
      expect(formatAuditAction(action)).not.toBe(action);
    }

    expect(buildAdminAuditQuery({ action: 'IMPORT_CREATE' })).toBe(
      '/api/admin/audit?action=IMPORT_CREATE&page=0&size=20',
    );
    expect(buildAdminAuditQuery({ action: 'PASSWORD_RESET' })).toBe(
      '/api/admin/audit?action=PASSWORD_RESET&page=0&size=20',
    );
  });

  it('fetches audit page via GET /api/admin/audit', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('/api/admin/audit?targetType=recipe&page=0&size=20');
      return new Response(JSON.stringify({ items: [], total: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const res = await listAdminAuditLogs({ targetType: 'recipe' });
      expect(res).toEqual({ items: [], total: 0 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('T17 UI components SSR rendering & UI01 scope compliance', () => {
  it('renders AdminReviewDetailClient with checks, preview, decision form and no fake fixture strings', () => {
    const html = renderToStaticMarkup(
      createElement(AdminReviewDetailClient, { initialRecipe: PENDING_RECIPE }),
    );
    expect(html).toContain('Canh cà chua trứng');
    expect(html).toContain('Kiểm tra trước khi duyệt');
    expect(html).toContain('Xem trước nội dung');
    expect(html).toContain('Chấp nhận và xuất bản');
    expect(html).toContain('Từ chối (cần lý do)');
    expect(html).toContain('Xác nhận quyết định');
    expect(html).toContain('href="/admin/review"');
    expect(html).toContain('href="/admin/recipes/canh-ca-chua-trung/preview"');
    expect(html).not.toContain('Tác giả: Linh');
    expect(html).not.toContain('ảnh minh họa AI');
  });

  it('disables decision form when recipe is no longer pending_review', () => {
    const html = renderToStaticMarkup(
      createElement(AdminReviewDetailClient, {
        initialRecipe: { ...PENDING_RECIPE, status: 'rejected' },
      }),
    );
    expect(html).toContain('Bị từ chối');
    expect(html).toContain('không còn trong hàng chờ duyệt');
    expect(html).not.toContain('Xác nhận quyết định');
  });

  it('renders AdminAuditDetailModal with Before/After diff and no delete button', () => {
    const entry: AuditLogEntry = {
      id: 1042,
      actor: 'admin',
      action: 'RECIPE_REJECT',
      targetType: 'recipe',
      targetId: 'canh-ca-chua-trung',
      reason: 'Thiếu nguồn https hợp lệ',
      before: { status: 'pending_review', version: 2 },
      after: { status: 'rejected', version: 3 },
      changedFields: ['status', 'version'],
      summary: null,
      createdAt: '2026-12-20T14:10:00Z',
    };

    const html = renderToStaticMarkup(
      createElement(AdminAuditDetailModal, { entry, onClose: () => {} }),
    );
    expect(html).toContain('Chi tiết bản ghi lịch sử #LOG-1042');
    expect(html).toContain('TRƯỚC THAY ĐỔI');
    expect(html).toContain('SAU THAY ĐỔI');
    expect(html).toContain('status: &quot;pending_review&quot;');
    expect(html).toContain('status: &quot;rejected&quot;');
    expect(html).toContain('Lý do ghi nhận: Thiếu nguồn https hợp lệ');
    expect(html).toContain('Mở công thức liên quan');
    expect(html).toContain('href="/admin/recipes/canh-ca-chua-trung"');
    expect(html).not.toContain('Xóa');
  });

  it('renders AdminHistoryClient with T19 policy filter pills and without unbuilt report filter or delete actions', () => {
    const html = renderToStaticMarkup(createElement(AdminHistoryClient));
    expect(html).toContain('Lịch sử thao tác');
    expect(html).toContain('Công thức');
    expect(html).toContain('Nguyên liệu');
    expect(html).toContain('Đơn vị');
    expect(html).toContain('Nhóm ẩm thực');
    expect(html).toContain('Chính sách');
    expect(html).toContain('value="POLICY_PUBLISH"');
    expect(html).not.toContain('Báo cáo');
    expect(html).not.toContain('Xóa lịch sử');
    expect(html).toContain('value="IMPORT_CREATE"');
    expect(html).toContain('value="PASSWORD_RESET"');
    expect(html).not.toContain('JSON_IMPORT');
    expect(html).not.toContain('ADMIN_PASSWORD_RESET');

    const policyAuditHtml = renderToStaticMarkup(
      createElement(AdminAuditDetailModal, {
        entry: {
          id: 2026,
          actor: 'admin',
          action: 'POLICY_PUBLISH',
          targetType: 'policy_page',
          targetId: 'terms',
          reason: null,
          before: null,
          after: { versionNumber: 1, title: 'Điều khoản test' },
          changedFields: [],
          summary: null,
          createdAt: '2026-12-21T05:00:00Z',
        },
        onClose: () => {},
      }),
    );
    expect(policyAuditHtml).toContain('Công bố chính sách');
    expect(policyAuditHtml).toContain('href="/admin/policies/terms"');
    expect(policyAuditHtml).toContain('Mở trang quản lý chính sách');
  });

  it('renders AdminReviewQueueClient and AdminRecipeListClient with 5 statuses', () => {
    const queueHtml = renderToStaticMarkup(
      createElement(AdminReviewQueueClient, { catalog: TEST_CATALOG }),
    );
    expect(queueHtml).toContain('Hàng chờ duyệt');

    const listHtml = renderToStaticMarkup(
      createElement(AdminRecipeListClient, { catalog: TEST_CATALOG }),
    );
    expect(listHtml).toContain('Chờ duyệt');
    expect(listHtml).toContain('Bị từ chối');
  });
});
