import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const mockRedirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/catalog',
  redirect: (url: string) => mockRedirect(url),
}));

const mockGetServerAdminSession = vi.fn();

vi.mock('@/lib/admin/serverAuth', () => ({
  getServerAdminSession: () => mockGetServerAdminSession(),
}));

import AdminCatalogPage from '@/app/admin/(protected)/catalog/page';
import { AdminCatalogClient } from '@/components/admin/AdminCatalogClient';
import {
  addAliasTag,
  buildCatalogDraftKey,
  commitPendingAliasDraft,
  createClosedFormState,
  createEditItemFormState,
  createNewItemFormState,
  isCatalogFormDirty,
  isValidPersistedCatalogDraft,
  mapServerCatalogFieldErrors,
  restoreCatalogFormWithDraft,
  updateFormNameField,
  validateCatalogFormClient,
} from '@/components/admin/catalogFormState';
import {
  buildAdminCatalogListQuery,
  createAdminIngredient,
  deleteAdminCuisine,
  deleteAdminIngredient,
  deleteAdminUnit,
  formatCatalogInUseMessage,
  getAdminCuisine,
  getAdminIngredient,
  getAdminUnit,
  updateAdminIngredient,
} from '@/lib/admin/catalog';
import { AdminApiError, adminFetch } from '@/lib/admin/clientAuth';

describe('catalogFormState helpers', () => {
  it('auto-slugifies create ID until manually edited and tracks dirty state', () => {
    let state = createNewItemFormState('ingredients');
    expect(isCatalogFormDirty(state)).toBe(false);

    state = updateFormNameField(state, 'nameVi', 'Thịt heo');
    expect(state.values.id).toBe('thit-heo');
    expect(isCatalogFormDirty(state)).toBe(true);

    state = updateFormNameField(state, 'nameEn', 'Pork belly');
    expect(state.values.id).toBe('pork-belly');

    state = {
      ...state,
      idManuallyEdited: true,
      values: { ...state.values, id: 'pork' },
    };
    state = updateFormNameField(state, 'nameEn', 'Fresh Pork');
    expect(state.values.id).toBe('pork');

    const closed = createClosedFormState('ingredients');
    expect(isCatalogFormDirty(closed)).toBe(false);
  });

  it('validates tags, prevents duplicates/empty tags, and commits pending alias draft on submit', () => {
    const empty = addAliasTag([], '   ');
    expect(empty.error).toContain('Nhập từ đồng nghĩa');

    const added = addAliasTag([], '  heo\u00A0rừng  ');
    expect(added.error).toBeUndefined();
    expect(added.nextAliases).toEqual(['heo rừng']);

    const dup = addAliasTag(added.nextAliases, 'HEO RỪNG');
    expect(dup.error).toContain('đã có');

    const tooLong = addAliasTag([], 'a'.repeat(151));
    expect(tooLong.error).toContain('150');

    const editState = createEditItemFormState('ingredients', {
      id: 'pork',
      name: { vi: 'Thịt heo', en: 'Pork' },
      aliases: ['thịt lợn'],
      defaultAvailable: false,
      recipeCount: 2,
      version: 1,
    });
    expect(isCatalogFormDirty(editState)).toBe(false);

    const committed = commitPendingAliasDraft({
      ...editState.values,
      aliasDraft: '  heo  ',
    });
    expect(committed.aliases).toEqual(['thịt lợn', 'heo']);
    expect(committed.aliasDraftError).toBeUndefined();
  });

  it('validates 1-char unit slugs, field length limits, and maps server errors', () => {
    let unitState = createNewItemFormState('units');
    unitState = {
      ...unitState,
      values: { ...unitState.values, id: 'g', nameVi: 'g', nameEn: 'g' },
    };
    expect(validateCatalogFormClient(unitState)).toEqual({});

    let invalidUnit = createNewItemFormState('units');
    invalidUnit = {
      ...invalidUnit,
      values: {
        ...invalidUnit.values,
        id: 'Bad Slug',
        nameVi: '',
        nameEn: 'x'.repeat(101),
      },
    };
    const clientErrors = validateCatalogFormClient(invalidUnit);
    expect(clientErrors.id).toBeTruthy();
    expect(clientErrors.nameVi).toBeTruthy();
    expect(clientErrors.nameEn).toContain('100');

    const mapped = mapServerCatalogFieldErrors([
      { field: 'aliases[0]', code: 'AMBIGUOUS_ALIAS', message: 'đã thuộc về: Cà chua (tomato)' },
      { field: 'name.vi', code: 'REQUIRED', message: 'Thiếu tên VI' },
    ]);
    expect(mapped.aliases).toContain('đã thuộc về: Cà chua (tomato)');
    expect(mapped.nameVi).toBe('Thiếu tên VI');

    const key = buildCatalogDraftKey('ingredients', 'edit', 'pork');
    expect(key).toBe('catalog:ingredients:edit:pork');
    expect(
      isValidPersistedCatalogDraft({
        mode: 'edit',
        tab: 'ingredients',
        targetId: 'pork',
        baseVersion: 1,
        values: unitState.values,
      }),
    ).toBe(true);
    expect(isValidPersistedCatalogDraft({ mode: 'bad' })).toBe(false);
    expect(
      isValidPersistedCatalogDraft({
        mode: 'edit',
        tab: 'ingredients',
        targetId: 'pork',
        baseVersion: -1,
        values: unitState.values,
      }),
    ).toBe(false);
  });

  it('QA-02: retains stored baseVersion and flags explicit conflict instead of rebasing across ingredients, units, and cuisines', () => {
    const serverIng = {
      id: 'pork',
      name: { vi: 'OTHER TAB SAVED', en: 'Pork' },
      aliases: ['heo'],
      defaultAvailable: false,
      recipeCount: 0,
      version: 1,
    };
    const ingBase = createEditItemFormState('ingredients', serverIng);
    const restoredIng = restoreCatalogFormWithDraft(ingBase, {
      mode: 'edit',
      tab: 'ingredients',
      targetId: 'pork',
      baseVersion: 0,
      values: {
        id: 'pork',
        nameVi: 'LOCAL OLD DRAFT',
        nameEn: 'Pork',
        aliases: ['heo'],
        aliasDraft: '',
        defaultAvailable: false,
      },
    });
    expect(restoredIng.restoredFromDraft).toBe(true);
    expect(restoredIng.staleVersionConflict).toBe(true);
    expect(restoredIng.conflictMessage).toContain('v0');
    expect(restoredIng.conflictMessage).toContain('v1');
    expect(restoredIng.formState.baseVersion).toBe(0);
    expect(restoredIng.formState.values.nameVi).toBe('LOCAL OLD DRAFT');
    expect(isCatalogFormDirty(restoredIng.formState)).toBe(true);

    // Same shared behavior for units and cuisines
    for (const tab of ['units', 'cuisines'] as const) {
      const serverRef = {
        id: tab === 'units' ? 'tbsp' : 'korean',
        name: { vi: 'SERVER V2', en: 'Server' },
        recipeCount: 1,
        version: 2,
      };
      const baseRef = createEditItemFormState(tab, serverRef);
      const restoredRef = restoreCatalogFormWithDraft(baseRef, {
        mode: 'edit',
        tab,
        targetId: serverRef.id,
        baseVersion: 0,
        values: {
          id: serverRef.id,
          nameVi: 'LOCAL DRAFT',
          nameEn: 'Server',
          aliases: [],
          aliasDraft: '',
          defaultAvailable: false,
        },
      });
      expect(restoredRef.staleVersionConflict).toBe(true);
      expect(restoredRef.formState.baseVersion).toBe(0);
      expect(restoredRef.formState.values.nameVi).toBe('LOCAL DRAFT');
    }

    // Same version on server -> restores cleanly without stale conflict
    const matchingIng = restoreCatalogFormWithDraft(ingBase, {
      mode: 'edit',
      tab: 'ingredients',
      targetId: 'pork',
      baseVersion: 1,
      values: {
        id: 'pork',
        nameVi: 'EDITED SAME VERSION',
        nameEn: 'Pork',
        aliases: ['heo'],
        aliasDraft: '',
        defaultAvailable: false,
      },
    });
    expect(matchingIng.restoredFromDraft).toBe(true);
    expect(matchingIng.staleVersionConflict).toBe(false);
    expect(matchingIng.conflictMessage).toBeNull();
    expect(matchingIng.formState.baseVersion).toBe(1);
  });

  it('QA-03: resets form values, baseline, and version together from fresh server snapshot', () => {
    const freshServer = {
      id: 'pork',
      name: { vi: 'SERVER NEWEST', en: 'Pork Latest' },
      aliases: ['heo', 'thịt lợn'],
      defaultAvailable: true,
      recipeCount: 2,
      version: 3,
    };
    const reloaded = createEditItemFormState('ingredients', freshServer);
    expect(reloaded.baseVersion).toBe(3);
    expect(reloaded.values.nameVi).toBe('SERVER NEWEST');
    expect(reloaded.values.nameEn).toBe('Pork Latest');
    expect(reloaded.values.aliases).toEqual(['heo', 'thịt lợn']);
    expect(reloaded.values.defaultAvailable).toBe(true);
    expect(isCatalogFormDirty(reloaded)).toBe(false);
  });
});

describe('admin catalog client API & 409 IN_USE parsing', () => {
  it('builds list queries and parses 409 IN_USE recipeCount for all catalog types', async () => {
    expect(buildAdminCatalogListQuery('ingredients', { q: 'heo', page: 1, size: 20 })).toBe(
      '/api/admin/ingredients?q=heo&page=1&size=20',
    );
    expect(buildAdminCatalogListQuery('cuisines')).toBe('/api/admin/cuisines?page=0&size=20');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'tok-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/admin/')) {
        return new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            detail: 'Không thể xóa vì đang được 3 công thức tham chiếu.',
            code: 'IN_USE',
            recipeCount: 3,
          }),
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    try {
      for (const fn of [
        () => deleteAdminIngredient('tomato'),
        () => deleteAdminUnit('piece'),
        () => deleteAdminCuisine('vietnamese'),
      ]) {
        await expect(fn()).rejects.toMatchObject({
          status: 409,
          code: 'IN_USE',
          recipeCount: 3,
        });
      }

      expect(formatCatalogInUseMessage('Cà chua', 3)).toContain('3 công thức');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves AdminApiError recipeCount in adminFetch and supports ingredient create/update helpers', async () => {
    const calls: string[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/api/auth/csrf') {
        return new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'tok-2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/admin/ingredients/tomato' && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({ code: 'IN_USE', detail: 'Đang dùng', recipeCount: 2 }),
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'pork',
          name: { vi: 'Thịt heo', en: 'Pork' },
          aliases: ['heo'],
          defaultAvailable: true,
          recipeCount: 0,
          version: 1,
          warnings: ['Cảnh báo defaultAvailable'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    await expect(
      adminFetch('/api/admin/ingredients/tomato', { method: 'DELETE', fetchImpl: fakeFetch }),
    ).rejects.toSatisfy((err: unknown) => err instanceof AdminApiError && err.recipeCount === 2);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fakeFetch;
    try {
      const created = await createAdminIngredient({
        id: 'pork',
        name: { vi: 'Thịt heo', en: 'Pork' },
        aliases: ['heo'],
        defaultAvailable: false,
      });
      expect(created.id).toBe('pork');

      const updated = await updateAdminIngredient('pork', {
        name: { vi: 'Thịt heo', en: 'Pork' },
        aliases: ['heo'],
        defaultAvailable: true,
        version: 0,
      });
      expect(updated.warnings).toEqual(['Cảnh báo defaultAvailable']);
      expect(calls).toContain('POST /api/admin/ingredients');
      expect(calls).toContain('PUT /api/admin/ingredients/pork');

      const fetchedIng = await getAdminIngredient('pork');
      const fetchedUnit = await getAdminUnit('g');
      const fetchedCuisine = await getAdminCuisine('vietnamese');
      expect(fetchedIng.version).toBe(1);
      expect(fetchedUnit.id).toBe('pork');
      expect(fetchedCuisine.id).toBe('pork');
      expect(calls).toContain('GET /api/admin/ingredients/pork');
      expect(calls).toContain('GET /api/admin/units/g');
      expect(calls).toContain('GET /api/admin/cuisines/vietnamese');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('AdminCatalogPage & AdminCatalogClient rendering', () => {
  it('redirects unauthenticated users to login and renders catalog tabs without hidden lifecycle controls', async () => {
    mockRedirect.mockClear();
    mockGetServerAdminSession.mockResolvedValueOnce({
      status: 'unauthenticated',
      hadSessionCookie: false,
    });
    await expect(AdminCatalogPage()).rejects.toThrow('REDIRECT:/admin/login?next=%2Fadmin%2Fcatalog');

    mockGetServerAdminSession.mockResolvedValueOnce({ status: 'forbidden', username: 'user' });
    expect(await AdminCatalogPage()).toBeNull();

    mockGetServerAdminSession.mockResolvedValueOnce({
      status: 'authenticated',
      user: { username: 'po', roles: ['ROLE_ADMIN'] },
    });
    const el = await AdminCatalogPage();
    expect(el).not.toBeNull();

    const html = renderToStaticMarkup(createElement(AdminCatalogClient));
    expect(html).toContain('Nguyên liệu');
    expect(html).toContain('Đơn vị');
    expect(html).toContain('Nhóm ẩm thực');
    expect(html).toContain('+ Thêm nguyên liệu');
    expect(html).not.toContain('Ngừng dùng');
    expect(html).not.toContain('Dùng lại');
    expect(html).not.toContain('Đề xuất chờ duyệt');
    expect(html).not.toContain('Đơn vị mặc định');
    expect(html).not.toContain('Thứ tự hiển thị');
  });
});
