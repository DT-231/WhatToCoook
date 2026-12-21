import { formatMessage, getAdminMessages } from '@/lib/i18n';
import type { LocalizedName } from '@/lib/kitchen/catalog';
import { adminFetch } from './clientAuth';
import { slugifyRecipeTitle } from './recipes';

export type CatalogTab = 'ingredients' | 'units' | 'cuisines';

export type AdminCatalogIngredient = {
  id: string;
  name: LocalizedName;
  aliases: string[];
  defaultAvailable: boolean;
  recipeCount: number;
  version: number;
  warnings?: string[];
};

export type AdminCatalogRef = {
  id: string;
  name: LocalizedName;
  recipeCount: number;
  version: number;
};

export type AdminCatalogListResponse<T> = {
  items: T[];
  total: number;
};

export type AdminIngredientPayload = {
  id?: string;
  name: LocalizedName;
  aliases: string[];
  defaultAvailable: boolean;
  version?: number;
};

export type AdminRefPayload = {
  id?: string;
  name: LocalizedName;
  version?: number;
};

export type CatalogListParams = {
  q?: string;
  page?: number;
  size?: number;
};

export function buildAdminCatalogListQuery(
  tab: CatalogTab,
  params: CatalogListParams = {},
): string {
  const qs = new URLSearchParams();
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  qs.set('page', String(params.page ?? 0));
  qs.set('size', String(params.size ?? 20));
  return `/api/admin/${tab}?${qs.toString()}`;
}

export function listAdminIngredients(
  params?: CatalogListParams,
): Promise<AdminCatalogListResponse<AdminCatalogIngredient>> {
  return adminFetch<AdminCatalogListResponse<AdminCatalogIngredient>>(
    buildAdminCatalogListQuery('ingredients', params),
  );
}

export function getAdminIngredient(id: string): Promise<AdminCatalogIngredient> {
  return adminFetch<AdminCatalogIngredient>(`/api/admin/ingredients/${encodeURIComponent(id)}`);
}

export function createAdminIngredient(
  payload: AdminIngredientPayload,
): Promise<AdminCatalogIngredient> {
  return adminFetch<AdminCatalogIngredient>('/api/admin/ingredients', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminIngredient(
  id: string,
  payload: AdminIngredientPayload,
): Promise<AdminCatalogIngredient> {
  return adminFetch<AdminCatalogIngredient>(`/api/admin/ingredients/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
  });
}

export function deleteAdminIngredient(id: string): Promise<void> {
  return adminFetch<void>(`/api/admin/ingredients/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listAdminUnits(
  params?: CatalogListParams,
): Promise<AdminCatalogListResponse<AdminCatalogRef>> {
  return adminFetch<AdminCatalogListResponse<AdminCatalogRef>>(
    buildAdminCatalogListQuery('units', params),
  );
}

export function getAdminUnit(id: string): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>(`/api/admin/units/${encodeURIComponent(id)}`);
}

export function createAdminUnit(payload: AdminRefPayload): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>('/api/admin/units', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminUnit(id: string, payload: AdminRefPayload): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>(`/api/admin/units/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
  });
}

export function deleteAdminUnit(id: string): Promise<void> {
  return adminFetch<void>(`/api/admin/units/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function listAdminCuisines(
  params?: CatalogListParams,
): Promise<AdminCatalogListResponse<AdminCatalogRef>> {
  return adminFetch<AdminCatalogListResponse<AdminCatalogRef>>(
    buildAdminCatalogListQuery('cuisines', params),
  );
}

export function getAdminCuisine(id: string): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>(`/api/admin/cuisines/${encodeURIComponent(id)}`);
}

export function createAdminCuisine(payload: AdminRefPayload): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>('/api/admin/cuisines', {
    method: 'POST',
    body: payload,
  });
}

export function updateAdminCuisine(id: string, payload: AdminRefPayload): Promise<AdminCatalogRef> {
  return adminFetch<AdminCatalogRef>(`/api/admin/cuisines/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
  });
}

export function deleteAdminCuisine(id: string): Promise<void> {
  return adminFetch<void>(`/api/admin/cuisines/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function slugifyCatalogId(raw: string): string {
  return slugifyRecipeTitle(raw);
}

export function formatCatalogInUseMessage(
  itemLabel: string,
  recipeCount?: number,
  fallbackDetail?: string,
): string {
  const adm = getAdminMessages();
  if (typeof recipeCount === 'number' && Number.isFinite(recipeCount) && recipeCount > 0) {
    return formatMessage(adm.catalog.inUseWithCount, {
      name: itemLabel,
      count: recipeCount,
    });
  }
  return fallbackDetail || formatMessage(adm.catalog.inUseGeneric, { name: itemLabel });
}
