import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/recipes',
  notFound: vi.fn(),
  redirect: vi.fn(),
}));

const mockGetServerAdminSession = vi.fn();
const mockGetServerAdminRecipe = vi.fn();

vi.mock('@/lib/admin/serverAuth', () => ({
  getServerAdminSession: () => mockGetServerAdminSession(),
}));

vi.mock('@/lib/admin/serverRecipes', () => ({
  getServerAdminRecipe: (id: string) => mockGetServerAdminRecipe(id),
}));

import AdminPreviewRecipePage from '@/app/admin/(protected)/recipes/[id]/preview/page';
import { AdminRecipePreviewClient } from '@/components/admin/AdminRecipePreviewClient';
import { AdminWithdrawModal } from '@/components/admin/AdminWithdrawModal';
import {
  computeRecipeDiff,
  createInitialRecipeFormState,
  recipeFormReducer,
  toRecipeAdminRequest,
} from '@/components/admin/RecipeForm/recipeFormReducer';
import { IngredientCombobox } from '@/components/kitchen/IngredientCombobox';
import type { AdminRecipeDetail } from '@/lib/admin/recipes';
import { slugifyRecipeTitle, toPublicRecipePreview } from '@/lib/admin/recipes';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import type { PublicRecipeDetail } from '@/lib/recipe/detail';

const TEST_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'egg', name: { vi: 'Trứng', en: 'Egg' }, aliases: [], defaultAvailable: false },
    { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
    { id: 'salt', name: { vi: 'Muối', en: 'Salt' }, aliases: [], defaultAvailable: true },
  ],
  units: [
    { id: 'piece', name: { vi: 'quả', en: 'piece' } },
    { id: 'tsp', name: { vi: 'thìa cà phê', en: 'tsp' } },
  ],
  cuisines: [
    { id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } },
    { id: 'korean', name: { vi: 'Hàn Quốc', en: 'Korean' } },
  ],
};

const SERVER_RECIPE_V2: AdminRecipeDetail = {
  id: 'SYN-R01',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 4,
  status: 'draft',
  cuisine: { id: 'vietnamese', name: { vi: 'Việt Nam', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 0,
      ingredient: { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '3  ',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
    {
      position: 1,
      ingredient: { id: 'salt', name: { vi: 'Muối', en: 'Salt' } },
      amountText: '1/2',
      unit: { id: 'tsp', name: { vi: 'thìa cà phê', en: 'tsp' } },
      role: 'secondary',
      optional: true,
    },
  ],
  steps: [
    { position: 0, content: 'Xào cà chua với ít dầu.' },
    { position: 1, content: 'Thêm nước đun sôi rồi đánh trứng.' },
  ],
  source: {
    title: 'Vicky Pham',
    url: 'https://www.vickypham.com/recipe',
    accessedOn: '2026-12-18',
  },
  reviewNotes: ['Kiểm tra lại lượng muối'],
  version: 2,
  updatedAt: '2026-12-18T12:00:00Z',
};

describe('recipeFormReducer', () => {
  it('supports adding, updating, reordering up/down, deleting ingredients and steps while preserving verbatim amountText', () => {
    let state = createInitialRecipeFormState({
      mode: 'create',
      defaultCuisineId: 'vietnamese',
    });
    expect(state.dirty).toBe(false);

    state = recipeFormReducer(state, { type: 'SET_FIELD', field: 'id', value: 'canh-trung' });
    state = recipeFormReducer(state, {
      type: 'SET_FIELD',
      field: 'title',
      value: 'Canh trứng',
    });
    state = recipeFormReducer(state, { type: 'SET_FIELD', field: 'servings', value: '2' });
    state = recipeFormReducer(state, {
      type: 'UPDATE_INGREDIENT',
      index: 0,
      patch: {
        ingredientId: 'salt',
        ingredientName: 'Muối',
        amountText: '1/2  ',
        unitId: 'tsp',
        role: 'secondary',
        optional: true,
      },
    });
    state = recipeFormReducer(state, { type: 'ADD_INGREDIENT', rowKey: 'ing-2' });
    state = recipeFormReducer(state, {
      type: 'UPDATE_INGREDIENT',
      index: 1,
      patch: {
        ingredientId: 'salt', // Duplicate ingredient across lines is valid in recipe authoring
        ingredientName: 'Muối',
        amountText: 'Một nhúm',
        unitId: '',
        role: 'main',
        optional: false,
      },
    });
    // Move row 1 up to index 0
    state = recipeFormReducer(state, {
      type: 'MOVE_INGREDIENT',
      index: 1,
      direction: 'up',
    });
    expect(state.form.ingredients.map((r) => r.amountText)).toEqual(['Một nhúm', '1/2  ']);

    // Boundary move up at index 0 is a no-op
    state = recipeFormReducer(state, { type: 'MOVE_INGREDIENT', index: 0, direction: 'up' });
    expect(state.form.ingredients.map((r) => r.amountText)).toEqual(['Một nhúm', '1/2  ']);

    // Steps add, update, reorder, delete
    state = recipeFormReducer(state, { type: 'UPDATE_STEP', index: 0, content: 'Bước đầu' });
    state = recipeFormReducer(state, { type: 'ADD_STEP', rowKey: 'step-2' });
    state = recipeFormReducer(state, { type: 'UPDATE_STEP', index: 1, content: 'Bước hai' });
    state = recipeFormReducer(state, { type: 'MOVE_STEP', index: 0, direction: 'down' });
    expect(state.form.steps.map((s) => s.content)).toEqual(['Bước hai', 'Bước đầu']);
    state = recipeFormReducer(state, { type: 'REMOVE_STEP', index: 0 });
    expect(state.form.steps.map((s) => s.content)).toEqual(['Bước đầu']);

    const req = toRecipeAdminRequest(state);
    expect(req.id).toBe('canh-trung');
    expect(req.servings).toBe(2);
    expect(req.ingredients).toEqual([
      {
        ingredientId: 'salt',
        amountText: 'Một nhúm',
        unitId: null,
        role: 'main',
        optional: false,
      },
      {
        ingredientId: 'salt',
        amountText: '1/2  ',
        unitId: 'tsp',
        role: 'secondary',
        optional: true,
      },
    ]);
    expect(req.steps).toEqual(['Bước đầu']);
    expect(state.dirty).toBe(true);
  });

  it('maps 400 validation errors to exact field paths without dropping entered data and clears per-field on edit', () => {
    let state = createInitialRecipeFormState({ mode: 'edit', recipe: SERVER_RECIPE_V2 });
    state = recipeFormReducer(state, {
      type: 'SET_FIELD',
      field: 'sourceUrl',
      value: 'http://insecure.example.com',
    });
    state = recipeFormReducer(state, {
      type: 'UPDATE_INGREDIENT',
      index: 0,
      patch: { amountText: '0' },
    });

    state = recipeFormReducer(state, {
      type: 'SUBMIT_VALIDATION_ERROR',
      errors: [
        { field: 'source.url', code: 'INVALID_SOURCE_URL', message: 'Phải dùng https' },
        {
          field: 'ingredients[0].amountText',
          code: 'INVALID_QUANTITY',
          message: 'Phải lớn hơn 0',
        },
        { field: 'reviewNotes[0]', code: 'REQUIRED', message: 'Không để trống' },
      ],
    });

    expect(state.fieldErrors['source.url']).toBe('Phải dùng https');
    expect(state.fieldErrors['ingredients[0].amountText']).toBe('Phải lớn hơn 0');
    expect(state.fieldErrors.reviewNotes).toBe('Không để trống');
    expect(state.form.sourceUrl).toBe('http://insecure.example.com');
    expect(state.form.ingredients[0].amountText).toBe('0');

    // Editing sourceUrl clears only source.url error while keeping other field errors
    state = recipeFormReducer(state, {
      type: 'SET_FIELD',
      field: 'sourceUrl',
      value: 'https://www.vickypham.com/recipe',
    });
    expect(state.fieldErrors['source.url']).toBeUndefined();
    expect(state.fieldErrors['ingredients[0].amountText']).toBe('Phải lớn hơn 0');
  });

  it('preserves edits and baseVersion on 409 conflict and on hydrating older local draft after another tab saved', () => {
    let tab2 = createInitialRecipeFormState({
      mode: 'edit',
      recipe: { ...SERVER_RECIPE_V2, version: 1 },
    });
    tab2 = recipeFormReducer(tab2, {
      type: 'SET_FIELD',
      field: 'title',
      value: 'Canh cà chua bản Tab 2',
    });
    expect(tab2.baseVersion).toBe(1);
    expect(tab2.dirty).toBe(true);

    // 409 STALE_VERSION keeps Tab 2 form and baseVersion=1 intact while exposing serverRecipe v2 for diff
    tab2 = recipeFormReducer(tab2, {
      type: 'SUBMIT_CONFLICT',
      serverRecipe: SERVER_RECIPE_V2,
    });
    expect(tab2.form.title).toBe('Canh cà chua bản Tab 2');
    expect(tab2.baseVersion).toBe(1);
    expect(tab2.conflictServerRecipe?.version).toBe(2);

    const diffs = computeRecipeDiff(tab2.form, SERVER_RECIPE_V2, TEST_CATALOG);
    expect(diffs.some((d) => d.label === 'Tên món')).toBe(true);

    // Simulating reload/reauth when persisted local draft was based on v1 while server is now v2
    const reloaded = createInitialRecipeFormState({ mode: 'edit', recipe: SERVER_RECIPE_V2 });
    const hydrated = recipeFormReducer(reloaded, {
      type: 'HYDRATE_LOCAL_DRAFT',
      draft: {
        form: tab2.form,
        baseVersion: 1,
        baseUpdatedAt: '2026-12-18T11:00:00Z',
      },
      serverRecipe: SERVER_RECIPE_V2,
    });
    expect(hydrated.form.title).toBe('Canh cà chua bản Tab 2');
    expect(hydrated.baseVersion).toBe(1);
    expect(hydrated.dirty).toBe(true);
    expect(hydrated.conflictServerRecipe?.version).toBe(2);

    // Explicit Load New Version resets form, baseVersion, conflict and dirty
    const afterLoadNew = recipeFormReducer(hydrated, {
      type: 'LOAD_SERVER_RECIPE',
      recipe: SERVER_RECIPE_V2,
      toastMessage: 'Đã tải bản mới nhất.',
    });
    expect(afterLoadNew.form.title).toBe('Canh cà chua trứng');
    expect(afterLoadNew.baseVersion).toBe(2);
    expect(afterLoadNew.dirty).toBe(false);
    expect(afterLoadNew.conflictServerRecipe).toBeNull();
  });

  it('preserves unsaved form edits when server status transitions via STATUS_TRANSITION_KEEP_FORM', () => {
    let state = createInitialRecipeFormState({
      mode: 'edit',
      recipe: { ...SERVER_RECIPE_V2, status: 'approved', version: 2 },
    });
    state = recipeFormReducer(state, {
      type: 'SET_FIELD',
      field: 'title',
      value: 'Bản sửa chưa lưu',
    });
    state = recipeFormReducer(state, {
      type: 'STATUS_TRANSITION_KEEP_FORM',
      recipe: { ...SERVER_RECIPE_V2, status: 'withdrawn', version: 3 },
      toastMessage: 'Đã rút công khai.',
    });
    expect(state.status).toBe('withdrawn');
    expect(state.baseVersion).toBe(3);
    expect(state.form.title).toBe('Bản sửa chưa lưu');
    expect(state.dirty).toBe(true);

    // Restoring withdrawn -> draft also retains unsaved edits and advances baseVersion
    state = recipeFormReducer(state, {
      type: 'STATUS_TRANSITION_KEEP_FORM',
      recipe: { ...SERVER_RECIPE_V2, status: 'draft', version: 4 },
      toastMessage: 'Đã khôi phục về Bản nháp.',
    });
    expect(state.status).toBe('draft');
    expect(state.baseVersion).toBe(4);
    expect(state.form.title).toBe('Bản sửa chưa lưu');
    expect(state.dirty).toBe(true);
  });

  it('tracks 409 conflict independently when follow-up GET latest fails and allows retry', () => {
    let state = createInitialRecipeFormState({
      mode: 'edit',
      recipe: { ...SERVER_RECIPE_V2, version: 1 },
    });
    state = recipeFormReducer(state, {
      type: 'SET_FIELD',
      field: 'title',
      value: 'Sửa trước khi 409',
    });

    // Follow-up GET failed (serverRecipe: null) must still keep conflictActive=true, form, and baseVersion
    state = recipeFormReducer(state, {
      type: 'SUBMIT_CONFLICT',
      serverRecipe: null,
    });
    expect(state.conflictActive).toBe(true);
    expect(state.conflictServerRecipe).toBeNull();
    expect(state.submitError).toBeNull();
    expect(state.form.title).toBe('Sửa trước khi 409');
    expect(state.baseVersion).toBe(1);

    // Retrying latest fetch populates conflictServerRecipe without losing edits or baseVersion
    state = recipeFormReducer(state, {
      type: 'SUBMIT_CONFLICT',
      serverRecipe: SERVER_RECIPE_V2,
    });
    expect(state.conflictActive).toBe(true);
    expect(state.conflictServerRecipe?.version).toBe(2);
    expect(state.form.title).toBe('Sửa trước khi 409');
    expect(state.baseVersion).toBe(1);

    state = recipeFormReducer(state, {
      type: 'LOAD_SERVER_RECIPE',
      recipe: SERVER_RECIPE_V2,
    });
    expect(state.conflictActive).toBe(false);
    expect(state.conflictServerRecipe).toBeNull();
  });

  it('slugifies Vietnamese recipe titles for optional create-mode slug suggestion', () => {
    expect(slugifyRecipeTitle('Canh cà chua trứng (Đậu phụ)!')).toBe(
      'canh-ca-chua-trung-dau-phu',
    );
  });
});

describe('T15 IngredientCombobox catalog mode & T11 preview reuse', () => {
  it('renders IngredientCombobox in catalog mode without kitchen staple/selected badges', () => {
    const html = renderToStaticMarkup(
      createElement(IngredientCombobox, {
        locale: 'vi',
        m: getMessages('vi'),
        mode: 'catalog',
        label: 'Chọn nguyên liệu #1 *',
        placeholder: 'Gõ tên…',
        hint: null,
        ingredients: TEST_CATALOG.ingredients,
        onSelect: () => {},
      }),
    );
    expect(html).toContain('Chọn nguyên liệu #1 *');
    expect(html).not.toContain('Gia vị có sẵn');
    expect(html).not.toContain('Dùng ↑ ↓ Enter');
  });

  it('reuses T11 IngredientTable/StepList/SourceNote in AdminRecipePreviewClient without missing-status column', () => {
    const previewRecipe: PublicRecipeDetail = {
      id: SERVER_RECIPE_V2.id,
      title: SERVER_RECIPE_V2.title,
      language: SERVER_RECIPE_V2.language,
      servings: SERVER_RECIPE_V2.servings,
      cuisine: SERVER_RECIPE_V2.cuisine,
      ingredients: SERVER_RECIPE_V2.ingredients,
      steps: SERVER_RECIPE_V2.steps,
      source: SERVER_RECIPE_V2.source,
      updatedAt: SERVER_RECIPE_V2.updatedAt,
    };
    const html = renderToStaticMarkup(
      createElement(AdminRecipePreviewClient, {
        recipe: previewRecipe,
        initialStatus: 'draft',
        initialVersion: 2,
      }),
    );
    expect(html).toContain('Đang xem trước — chưa công khai');
    expect(html).toContain('Gửi duyệt');
    expect(html).not.toContain('>Công bố<');
    expect(html).toContain('Canh cà chua trứng');
    expect(html).toContain('>3  </span>');
    expect(html).toContain('Vicky Pham');
    expect(html).not.toContain('data-ingredient-status=');
    expect(html).not.toContain('Kiểm tra lại lượng muối');

    const pendingHtml = renderToStaticMarkup(
      createElement(AdminRecipePreviewClient, {
        recipe: previewRecipe,
        initialStatus: 'pending_review',
        initialVersion: 3,
      }),
    );
    expect(pendingHtml).toContain('Chờ duyệt');
    expect(pendingHtml).toContain('href="/admin/review/SYN-R01"');

    const rejectedHtml = renderToStaticMarkup(
      createElement(AdminRecipePreviewClient, {
        recipe: previewRecipe,
        initialStatus: 'rejected',
        initialVersion: 4,
      }),
    );
    expect(rejectedHtml).toContain('Bị từ chối');
    expect(rejectedHtml).toContain('Chuyển về nháp');
  });

  it('unmounts withdraw modal content when closed and renders clean textarea per target', () => {
    const closedHtml = renderToStaticMarkup(
      createElement(AdminWithdrawModal, {
        open: false,
        targetKey: 'r1',
        recipeTitle: 'Canh trứng',
        submitting: false,
        errorMessage: null,
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(
      createElement(AdminWithdrawModal, {
        open: true,
        targetKey: 'r2',
        recipeTitle: 'Phở bò',
        submitting: false,
        errorMessage: null,
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    expect(openHtml).toContain('Rút &quot;Phở bò&quot; khỏi công khai?');
    expect(openHtml).toMatch(/<textarea[^>]*id="admin-withdraw-reason"[^>]*><\/textarea>/);
  });

  it('builds preview from a single admin snapshot with allowlisted PublicRecipeDetail props and no reviewNotes (T15-R07)', async () => {
    const adminSnapshot: AdminRecipeDetail = {
      ...SERVER_RECIPE_V2,
      title: 'Canh cà chua bản v7',
      status: 'draft',
      version: 7,
      reviewNotes: ['Ghi chú bí mật nội bộ'],
    };

    const preview = toPublicRecipePreview(adminSnapshot);
    expect(Object.keys(preview).sort()).toEqual(
      ['cuisine', 'id', 'ingredients', 'language', 'servings', 'source', 'steps', 'title', 'updatedAt'],
    );
    expect('reviewNotes' in preview).toBe(false);
    expect('status' in preview).toBe(false);
    expect('version' in preview).toBe(false);

    mockGetServerAdminSession.mockResolvedValueOnce({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });
    mockGetServerAdminRecipe.mockResolvedValueOnce({ status: 'ok', data: adminSnapshot });

    const pageEl = await AdminPreviewRecipePage({
      params: Promise.resolve({ id: adminSnapshot.id }),
    });
    expect(mockGetServerAdminRecipe).toHaveBeenCalledTimes(1);
    expect(pageEl).toBeTruthy();

    const props = (pageEl as { props: Record<string, unknown> }).props;
    expect(props.initialStatus).toBe('draft');
    expect(props.initialVersion).toBe(7);
    expect(props.recipe).toEqual(preview);
    expect('reviewNotes' in (props.recipe as Record<string, unknown>)).toBe(false);

    const html = renderToStaticMarkup(pageEl as React.ReactElement);
    expect(html).toContain('Canh cà chua bản v7');
    expect(html).toContain('v7');
    expect(html).not.toContain('Ghi chú bí mật nội bộ');
  });
});
