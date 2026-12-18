import { ApiError } from '@/lib/api/client';
import type { Locale } from '@/lib/i18n';
import {
  orderDefaultSpices,
  type CatalogIngredient,
  type CatalogRef,
  type PublicCatalog,
} from '@/lib/kitchen/catalog';
import {
  EMPTY_KITCHEN_STATE,
  dedupeIds,
  hasKitchenUrlParams,
  sanitizeIngredientId,
  type KitchenState,
} from '@/lib/kitchen/store';

// Trần chống DoS khi tách query URL, lớn hơn giới hạn mặc định 100 của backend để không âm thầm cắt bớt lựa chọn trước khi backend kiểm VALIDATION_FAILED / LIMIT_EXCEEDED.
export const MAX_RESULTS_QUERY_IDS = 512;

export type MatchRequest = {
  available: string[];
  cuisineId?: string;
  limit?: number;
};

export type MatchedRecipe = {
  id: string;
  title: string;
  language: string;
  cuisine: CatalogRef | null;
  group: number;
  groupLabel: string;
  missingMain: CatalogRef[];
  missingSecondary: CatalogRef[];
  missingTotal: number;
};

export type MatchResponse = {
  results: MatchedRecipe[];
  ignoredIds: string[];
  quantityNotice: boolean;
};

export type ResultGroupSection = {
  group: number;
  groupLabel: string;
  items: MatchedRecipe[];
};

export type ResultsErrorKind = 'load_failed' | 'limit_exceeded';

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function toUrlSearchParams(raw: RawSearchParams | URLSearchParams | string): URLSearchParams {
  if (raw instanceof URLSearchParams) return raw;
  if (typeof raw === 'string') return new URLSearchParams(raw);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (typeof value === 'string') {
      params.append(key, value);
    } else if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string') params.append(key, entry);
      }
    }
  }
  return params;
}

function decodeUnboundedKitchen(params: URLSearchParams): KitchenState {
  const selected = dedupeIds(
    params.getAll('i').flatMap((entry) => entry.split(',')),
    MAX_RESULTS_QUERY_IDS,
  );
  const off = dedupeIds(
    params.getAll('off').flatMap((entry) => entry.split(',')),
    MAX_RESULTS_QUERY_IDS,
  );
  if (selected.length === 0 && off.length === 0) return EMPTY_KITCHEN_STATE;
  return { selected, off };
}

function reconcileResultsKitchen(
  state: KitchenState,
  ingredients: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[],
): KitchenState {
  const byId = new Map(ingredients.map((item) => [item.id, item]));
  const selected = dedupeIds(state.selected, MAX_RESULTS_QUERY_IDS).filter(
    (id) => byId.get(id)?.defaultAvailable === false,
  );
  const off = dedupeIds(state.off, MAX_RESULTS_QUERY_IDS).filter(
    (id) => byId.get(id)?.defaultAvailable === true,
  );
  if (selected.length === 0 && off.length === 0) return EMPTY_KITCHEN_STATE;
  return { selected, off };
}

// OPEN: Q17 — bộ lọc nhóm ẩm thực hiện chỉ nhận một nhóm hợp lệ trong catalog hoặc "Tất cả" (null)
export function parseResultsQuery(
  rawSearch: RawSearchParams | URLSearchParams | string,
  catalog?: PublicCatalog | null,
): {
  kitchen: KitchenState;
  rawKitchen: KitchenState;
  cuisineId: string | null;
  hasUrlKitchen: boolean;
  explicitEmptyKitchen: boolean;
} {
  const params = toUrlSearchParams(rawSearch);
  const hasUrlKitchen = hasKitchenUrlParams(params);
  const rawKitchen = decodeUnboundedKitchen(params);
  const kitchen = catalog ? reconcileResultsKitchen(rawKitchen, catalog.ingredients) : rawKitchen;
  const explicitEmptyKitchen =
    hasUrlKitchen && kitchen.selected.length === 0 && kitchen.off.length === 0;
  const rawCuisine = sanitizeIngredientId(params.get('cuisine'));
  const cuisineId =
    rawCuisine && (!catalog || catalog.cuisines.some((c) => c.id === rawCuisine)) ? rawCuisine : null;
  return { kitchen, rawKitchen, cuisineId, hasUrlKitchen, explicitEmptyKitchen };
}

export function computeAvailableIngredientIds(
  kitchen: KitchenState,
  ingredients: readonly CatalogIngredient[],
): string[] {
  const reconciled = reconcileResultsKitchen(kitchen, ingredients);
  const offSet = new Set(reconciled.off);
  const enabledDefaults = orderDefaultSpices(ingredients)
    .filter((spice) => !offSet.has(spice.id))
    .map((spice) => spice.id);
  return [...reconciled.selected, ...enabledDefaults];
}

export function buildMatchRequest(
  kitchen: KitchenState,
  catalog: PublicCatalog,
  cuisineId: string | null,
): MatchRequest {
  const available = computeAvailableIngredientIds(kitchen, catalog.ingredients);
  const validCuisine =
    cuisineId && catalog.cuisines.some((cuisine) => cuisine.id === cuisineId) ? cuisineId : undefined;
  return validCuisine ? { available, cuisineId: validCuisine } : { available };
}

export function isIngredientLimitExceededError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 400 &&
    err.code === 'VALIDATION_FAILED' &&
    err.errors.some((item) => item.field === 'available' && item.code === 'LIMIT_EXCEEDED')
  );
}

/** Gom tiêu đề theo `group` theo đúng thứ tự backend trả, tuyệt đối không tự sắp xếp lại. */
export function groupMatchedRecipes(results: readonly MatchedRecipe[]): ResultGroupSection[] {
  const byGroup = new Map<number, ResultGroupSection>();
  for (const item of results) {
    const existing = byGroup.get(item.group);
    if (existing) {
      existing.items.push(item);
    } else {
      byGroup.set(item.group, {
        group: item.group,
        groupLabel: item.groupLabel,
        items: [item],
      });
    }
  }
  return [...byGroup.values()];
}

function encodeSearchParts(
  state: KitchenState,
  extra: ReadonlyArray<readonly [string, string | null | undefined]>,
  preserveExplicitEmpty = false,
): string {
  const selected = dedupeIds(state.selected, MAX_RESULTS_QUERY_IDS);
  const off = dedupeIds(state.off, MAX_RESULTS_QUERY_IDS);
  const parts: string[] = [];
  if (selected.length > 0) {
    parts.push(`i=${selected.map(encodeURIComponent).join(',')}`);
  } else if (preserveExplicitEmpty && off.length === 0) {
    parts.push('i=');
  }
  if (off.length > 0) {
    parts.push(`off=${off.map(encodeURIComponent).join(',')}`);
  }
  for (const [key, value] of extra) {
    if (value !== null && value !== undefined) parts.push(`${key}=${value}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export function buildKitchenHref(
  locale: Locale,
  state: KitchenState,
  preserveExplicitEmpty = false,
): string {
  return `/${locale}${encodeSearchParts(state, [], preserveExplicitEmpty)}`;
}

export function buildResultsFilterHref(
  locale: Locale,
  state: KitchenState,
  cuisineId: string | null,
  preserveExplicitEmpty = false,
): string {
  const cleanCuisine = sanitizeIngredientId(cuisineId);
  const query = encodeSearchParts(
    state,
    [['cuisine', cleanCuisine ? encodeURIComponent(cleanCuisine) : null]],
    preserveExplicitEmpty,
  );
  return `/${locale}/results${query}`;
}

export function buildRecipeDetailHref(
  locale: Locale,
  recipeId: string,
  context: {
    kitchen: KitchenState;
    cuisineId?: string | null;
    missingIds?: readonly string[];
    preserveExplicitEmpty?: boolean;
  },
): string {
  const cleanCuisine = sanitizeIngredientId(context.cuisineId);
  const hasMissingContext = context.missingIds !== undefined;
  const cleanMissing = dedupeIds(context.missingIds ?? [], MAX_RESULTS_QUERY_IDS);
  const query = encodeSearchParts(
    context.kitchen,
    [
      ['cuisine', cleanCuisine ? encodeURIComponent(cleanCuisine) : null],
      ['missing', hasMissingContext ? cleanMissing.map(encodeURIComponent).join(',') : null],
    ],
    context.preserveExplicitEmpty,
  );
  return `/${locale}/recipes/${encodeURIComponent(recipeId)}${query}`;
}

export function isValidPublicCatalog(data: unknown): data is PublicCatalog {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<PublicCatalog>;
  return Array.isArray(candidate.ingredients) && Array.isArray(candidate.cuisines);
}

export function isValidMatchResponse(data: unknown): data is MatchResponse {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<MatchResponse>;
  if (!Array.isArray(candidate.results)) return false;
  return candidate.results.every(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.group === 'number' &&
      Number.isFinite(item.group) &&
      typeof item.missingTotal === 'number' &&
      Number.isFinite(item.missingTotal) &&
      Array.isArray(item.missingMain) &&
      Array.isArray(item.missingSecondary),
  );
}
