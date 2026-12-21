import { formatMessage, getAdminMessages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import type {
  PublicRecipeDetail,
  RecipeIngredientLine,
  RecipeSource,
  RecipeStep,
} from '@/lib/recipe/detail';
import { adminFetch } from './clientAuth';

export type AdminRecipeStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'withdrawn';

export type AdminRecipeListItem = {
  id: string;
  title: string;
  status: AdminRecipeStatus;
  cuisine: CatalogRef;
  updatedAt: string;
  version: number;
  views7d?: number | null;
};

export type AdminRecipeListResponse = {
  items: AdminRecipeListItem[];
  total: number;
};

export type AdminRecipeDetail = {
  id: string;
  title: string;
  language: string;
  servings: number;
  status: AdminRecipeStatus;
  cuisine: CatalogRef;
  ingredients: RecipeIngredientLine[];
  steps: RecipeStep[];
  source: RecipeSource | null;
  reviewNotes: string[];
  version: number;
  updatedAt: string;
};

export type AdminIngredientLineInput = {
  ingredientId: string;
  amountText: string;
  unitId: string | null;
  role: 'main' | 'secondary';
  optional: boolean;
};

export type AdminRecipeRequest = {
  id?: string;
  title: string;
  language: string;
  cuisineId: string;
  servings: number | null;
  source: {
    title: string;
    url: string;
    accessedOn: string | null;
  };
  reviewNotes: string[];
  ingredients: AdminIngredientLineInput[];
  steps: string[];
  version?: number;
};

export type AdminListFilters = {
  status?: AdminRecipeStatus | '';
  cuisineId?: string;
  q?: string;
  page?: number;
  size?: number;
};

const adm = getAdminMessages();

export const ADMIN_STATUS_META: Record<
  AdminRecipeStatus,
  { label: string; badgeClass: string }
> = {
  draft: { label: adm.status.draft, badgeClass: 'bg-white' },
  pending_review: { label: adm.status.pending_review, badgeClass: 'bg-yellow' },
  approved: { label: adm.status.approved, badgeClass: 'bg-green' },
  rejected: { label: adm.status.rejected, badgeClass: 'bg-red-tint border-red' },
  withdrawn: { label: adm.status.withdrawn, badgeClass: 'bg-paper' },
};

export function parseAdminRecipeStatusFilter(
  raw: string | string[] | null | undefined,
): AdminRecipeStatus | '' {
  if (typeof raw !== 'string') return '';
  return Object.prototype.hasOwnProperty.call(ADMIN_STATUS_META, raw)
    ? (raw as AdminRecipeStatus)
    : '';
}

function buildAdminRecipeQuery(path: string, filters: AdminListFilters, includeStatus: boolean): string {
  const params = new URLSearchParams();
  if (includeStatus && filters.status) params.set('status', filters.status);
  if (filters.cuisineId) params.set('cuisineId', filters.cuisineId);
  if (filters.q && filters.q.trim()) params.set('q', filters.q.trim());
  params.set('page', String(filters.page ?? 0));
  params.set('size', String(filters.size ?? 20));
  return `${path}?${params.toString()}`;
}

export function buildAdminRecipeListQuery(filters: AdminListFilters): string {
  return buildAdminRecipeQuery('/api/admin/recipes', filters, true);
}

export function buildReviewQueueQuery(filters: Omit<AdminListFilters, 'status'>): string {
  return buildAdminRecipeQuery('/api/admin/review-queue', filters, false);
}

export function listAdminRecipes(filters: AdminListFilters): Promise<AdminRecipeListResponse> {
  return adminFetch<AdminRecipeListResponse>(buildAdminRecipeListQuery(filters));
}

export function listReviewQueue(
  filters: Omit<AdminListFilters, 'status'>,
): Promise<AdminRecipeListResponse> {
  return adminFetch<AdminRecipeListResponse>(buildReviewQueueQuery(filters));
}

export function getAdminRecipe(id: string): Promise<AdminRecipeDetail> {
  return adminFetch<AdminRecipeDetail>(`/api/admin/recipes/${encodeURIComponent(id)}`);
}

export function createAdminRecipe(payload: AdminRecipeRequest): Promise<AdminRecipeDetail> {
  return adminFetch<AdminRecipeDetail>('/api/admin/recipes', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminRecipe(
  id: string,
  payload: AdminRecipeRequest,
): Promise<AdminRecipeDetail> {
  return adminFetch<AdminRecipeDetail>(`/api/admin/recipes/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
  });
}

export function transitionAdminRecipeStatus(
  id: string,
  body: { to: AdminRecipeStatus; version: number; reason?: string },
): Promise<AdminRecipeDetail> {
  return adminFetch<AdminRecipeDetail>(
    `/api/admin/recipes/${encodeURIComponent(id)}/status`,
    {
      method: 'POST',
      body,
    },
  );
}

export function decideAdminRecipe(
  id: string,
  body: { decision: 'approve' | 'reject'; reason?: string | null; version: number },
): Promise<AdminRecipeDetail> {
  return adminFetch<AdminRecipeDetail>(
    `/api/admin/recipes/${encodeURIComponent(id)}/decision`,
    {
      method: 'POST',
      body,
    },
  );
}

export type ReviewChecklistItem = {
  key: string;
  tone: 'ok' | 'warn' | 'error';
  text: string;
  notes?: string[];
};

/** Kiểm tra điều kiện duyệt thực tế từ dữ liệu công thức trên máy chủ (không bịa dữ liệu giả). */
export function evaluateRecipeReviewChecks(recipe: AdminRecipeDetail): ReviewChecklistItem[] {
  const admChecks = getAdminMessages().recipes;
  const cuisineName = recipe.cuisine?.name?.vi || recipe.cuisine?.name?.en || recipe.cuisine?.id;
  const mainCount = recipe.ingredients.filter((i) => i.role === 'main').length;
  const hasSource = Boolean(recipe.source?.title?.trim() && recipe.source?.url?.trim());

  const items: ReviewChecklistItem[] = [
    {
      key: 'cuisine',
      tone: cuisineName ? 'ok' : 'warn',
      text: cuisineName
        ? formatMessage(admChecks.checkCuisineOk, { name: cuisineName })
        : admChecks.checkCuisineMissing,
    },
    {
      key: 'source',
      tone: hasSource ? 'ok' : 'error',
      text: hasSource
        ? formatMessage(admChecks.checkSourceOk, { title: recipe.source!.title ?? '' })
        : admChecks.checkSourceMissing,
    },
    {
      key: 'servings',
      tone: recipe.servings > 0 ? 'ok' : 'error',
      text: formatMessage(admChecks.checkServings, {
        servings: recipe.servings,
        language: recipe.language === 'en' ? 'EN' : 'VI',
      }),
    },
    {
      key: 'content',
      tone: recipe.ingredients.length > 0 && recipe.steps.length > 0 ? 'ok' : 'error',
      text: formatMessage(admChecks.checkContent, {
        ingredients: recipe.ingredients.length,
        main: mainCount,
        steps: recipe.steps.length,
      }),
    },
    recipe.reviewNotes.length > 0
      ? {
          key: 'reviewNotes',
          tone: 'error',
          text: formatMessage(admChecks.checkReviewNotesError, {
            count: recipe.reviewNotes.length,
          }),
          notes: recipe.reviewNotes,
        }
      : {
          key: 'reviewNotes',
          tone: 'ok',
          text: admChecks.checkReviewNotesOk,
        },
  ];

  return items;
}

const vnDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatAdminDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return vnDateTimeFormatter.format(date);
}

export function slugifyRecipeTitle(rawTitle: string): string {
  const normalized = rawTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return normalized;
}

/** Chỉ ánh xạ đúng allowlist trường công khai từ một bản admin duy nhất để tránh lộ reviewNotes. */
export function toPublicRecipePreview(recipe: AdminRecipeDetail): PublicRecipeDetail {
  return {
    id: recipe.id,
    title: recipe.title,
    language: recipe.language,
    servings: recipe.servings,
    cuisine: recipe.cuisine,
    ingredients: recipe.ingredients,
    steps: recipe.steps,
    source: recipe.source,
    updatedAt: recipe.updatedAt,
  };
}
