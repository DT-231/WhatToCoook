import type { CatalogRef } from '@/lib/kitchen/catalog';
import type {
  PublicRecipeDetail,
  RecipeIngredientLine,
  RecipeSource,
  RecipeStep,
} from '@/lib/recipe/detail';
import { adminFetch } from './clientAuth';

export type AdminRecipeStatus = 'draft' | 'approved' | 'withdrawn';

export type AdminRecipeListItem = {
  id: string;
  title: string;
  status: AdminRecipeStatus;
  cuisine: CatalogRef;
  updatedAt: string;
  version: number;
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

export const ADMIN_STATUS_META: Record<
  AdminRecipeStatus,
  { label: string; badgeClass: string }
> = {
  draft: { label: 'Bản nháp', badgeClass: 'bg-white' },
  approved: { label: 'Đã đăng', badgeClass: 'bg-green' },
  withdrawn: { label: 'Đã rút', badgeClass: 'bg-paper' },
};

export function buildAdminRecipeListQuery(filters: AdminListFilters): string {
  const params = new URLSearchParams();
  if (filters.status) params.set('status', filters.status);
  if (filters.cuisineId) params.set('cuisineId', filters.cuisineId);
  if (filters.q && filters.q.trim()) params.set('q', filters.q.trim());
  params.set('page', String(filters.page ?? 0));
  params.set('size', String(filters.size ?? 20));
  return `/api/admin/recipes?${params.toString()}`;
}

export function listAdminRecipes(filters: AdminListFilters): Promise<AdminRecipeListResponse> {
  return adminFetch<AdminRecipeListResponse>(buildAdminRecipeListQuery(filters));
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
