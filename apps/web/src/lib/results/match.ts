import { ApiError } from '@/lib/api/client';
import type { Locale } from '@/lib/i18n';
import {
  hasIngredientText,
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
export const MAX_RECIPE_QUERY_LENGTH = 200;
const MAX_RAW_QUERY_SCAN_CHARS = 1024;
const DISALLOWED_QUERY_CHARS = /[\u0000\uFFFD]/gu;

export type SearchMode = 'kitchen' | 'name';

export type MatchRequest = {
  q?: string;
  available?: string[];
  cuisineId?: string;
  limit?: number;
};

export type MatchedRecipe = {
  id: string;
  title: string;
  language: string;
  cuisine: CatalogRef | null;
  group: number | null;
  groupLabel: string | null;
  missingMain: CatalogRef[];
  missingSecondary: CatalogRef[];
  missingTotal: number | null;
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

export type ResultsErrorKind = 'load_failed' | 'limit_exceeded' | 'query_too_long';

export type ResultsUrlContext = {
  mode?: SearchMode;
  query?: string | null;
  useKitchen?: boolean;
  draftQuery?: string | null;
};

export type KitchenHrefContext = {
  cuisineId?: string | null;
  query?: string | null;
  useKitchen?: boolean;
  includeKitchenParams?: boolean;
};

export type RawSearchParams = Record<string, string | string[] | undefined>;

export function sanitizeRecipeQuery(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const bounded = raw.slice(0, MAX_RAW_QUERY_SCAN_CHARS).replace(DISALLOWED_QUERY_CHARS, '');
  return hasIngredientText(bounded) ? bounded : '';
}

export function sanitizeRecipeDraft(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  return raw.slice(0, MAX_RAW_QUERY_SCAN_CHARS).replace(DISALLOWED_QUERY_CHARS, '');
}

export function isRecipeQueryTooLong(raw: string): boolean {
  return [...raw].length > MAX_RECIPE_QUERY_LENGTH;
}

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
  mode: SearchMode;
  query: string;
  draftQuery: string | null;
  useKitchen: boolean;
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
  const query = sanitizeRecipeQuery(params.get('q'));
  const rawDraft = params.has('dq') ? sanitizeRecipeDraft(params.get('dq')) : null;
  const draftQuery = rawDraft !== null && rawDraft !== query ? rawDraft : null;
  const mode: SearchMode = query.length > 0 || params.get('mode') === 'name' ? 'name' : 'kitchen';
  const useKitchen = mode === 'kitchen' ? true : params.get('k') === '1';
  return {
    kitchen,
    rawKitchen,
    cuisineId,
    hasUrlKitchen,
    explicitEmptyKitchen,
    mode,
    query,
    draftQuery,
    useKitchen,
  };
}

export function parseHomeSearchQuery(
  rawSearch: RawSearchParams | URLSearchParams | string,
  catalog?: PublicCatalog | null,
): {
  mode: SearchMode;
  query: string;
  draftQuery: string | null;
  useKitchen: boolean;
  cuisineId: string | null;
} {
  const params = toUrlSearchParams(rawSearch);
  const parsed = parseResultsQuery(params, catalog);
  const mode: SearchMode = params.get('mode') === 'name' ? 'name' : 'kitchen';
  const useKitchen = params.get('k') === '1';
  return {
    mode,
    query: parsed.query,
    draftQuery: parsed.draftQuery,
    useKitchen,
    cuisineId: parsed.cuisineId,
  };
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
  options?: { query?: string | null; useKitchen?: boolean },
): MatchRequest {
  const validCuisine =
    cuisineId && catalog.cuisines.some((cuisine) => cuisine.id === cuisineId) ? cuisineId : undefined;
  const query = sanitizeRecipeQuery(options?.query);
  if (query.length > 0 && options?.useKitchen === false) {
    return validCuisine ? { q: query, cuisineId: validCuisine } : { q: query };
  }
  const available = computeAvailableIngredientIds(kitchen, catalog.ingredients);
  if (query.length > 0) {
    return validCuisine ? { q: query, available, cuisineId: validCuisine } : { q: query, available };
  }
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

export function isQueryTooLongError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 400 &&
    err.code === 'VALIDATION_FAILED' &&
    err.errors.some((item) => item.field === 'q' && item.code === 'TOO_LONG')
  );
}

/** Gom tiêu đề theo `group` theo đúng thứ tự backend trả, tuyệt đối không tự sắp xếp lại. */
export function groupMatchedRecipes(results: readonly MatchedRecipe[]): ResultGroupSection[] {
  const byGroup = new Map<number, ResultGroupSection>();
  for (const item of results) {
    if (item.group === null) continue;
    const existing = byGroup.get(item.group);
    if (existing) {
      existing.items.push(item);
    } else {
      byGroup.set(item.group, {
        group: item.group,
        groupLabel: item.groupLabel ?? String(item.group),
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

function buildSearchContextEntries(
  searchContext?: ResultsUrlContext,
): Array<readonly [string, string | null]> {
  if (!searchContext) return [];
  const cleanQuery = sanitizeRecipeQuery(searchContext.query);
  const cleanDraft =
    searchContext.draftQuery !== undefined && searchContext.draftQuery !== null
      ? sanitizeRecipeDraft(searchContext.draftQuery)
      : null;
  const draftEntry: ReadonlyArray<readonly [string, string | null]> =
    cleanDraft !== null && cleanDraft !== cleanQuery
      ? [['dq', encodeURIComponent(cleanDraft)]]
      : [];
  if (cleanQuery.length > 0) {
    return [
      ['q', encodeURIComponent(cleanQuery)],
      ['k', searchContext.useKitchen ? '1' : null],
      ...draftEntry,
    ];
  }
  if (searchContext.mode === 'name') {
    return [
      ['mode', 'name'],
      ['k', searchContext.useKitchen ? '1' : null],
      ...draftEntry,
    ];
  }
  return [];
}

export function buildHomeSearchHref(
  locale: Locale,
  options?: {
    mode?: SearchMode;
    useKitchen?: boolean;
    cuisineId?: string | null;
    query?: string | null;
    draftQuery?: string | null;
  },
): string {
  const parts: string[] = [];
  const cleanQuery = sanitizeRecipeQuery(options?.query);
  const cleanDraft =
    options?.draftQuery !== undefined && options?.draftQuery !== null
      ? sanitizeRecipeDraft(options.draftQuery)
      : null;
  if (options?.mode === 'name') {
    parts.push('mode=name');
    if (cleanQuery.length > 0) parts.push(`q=${encodeURIComponent(cleanQuery)}`);
    if (options.useKitchen) parts.push('k=1');
    if (cleanDraft !== null && cleanDraft !== cleanQuery) {
      parts.push(`dq=${encodeURIComponent(cleanDraft)}`);
    }
  } else {
    if (cleanQuery.length > 0) parts.push(`q=${encodeURIComponent(cleanQuery)}`);
    if (options?.useKitchen) parts.push('k=1');
    if (
      cleanDraft !== null &&
      cleanDraft !== cleanQuery &&
      (options?.useKitchen || cleanQuery.length > 0)
    ) {
      parts.push(`dq=${encodeURIComponent(cleanDraft)}`);
    }
  }
  const cleanCuisine = sanitizeIngredientId(options?.cuisineId);
  if (cleanCuisine) {
    parts.push(`cuisine=${encodeURIComponent(cleanCuisine)}`);
  }
  return parts.length > 0 ? `/${locale}?${parts.join('&')}` : `/${locale}`;
}

export function buildKitchenHref(
  locale: Locale,
  state: KitchenState,
  preserveExplicitEmpty = false,
  context?: KitchenHrefContext,
): string {
  const includeKitchen = context?.includeKitchenParams ?? true;
  const cleanQuery = sanitizeRecipeQuery(context?.query);
  const cleanCuisine = sanitizeIngredientId(context?.cuisineId);
  const extra: Array<readonly [string, string | null]> = [
    ['q', cleanQuery.length > 0 ? encodeURIComponent(cleanQuery) : null],
    ['k', context?.useKitchen ? '1' : null],
    ['cuisine', cleanCuisine ? encodeURIComponent(cleanCuisine) : null],
  ];
  if (!includeKitchen) {
    const nonKitchen = extra
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => `${key}=${value}`);
    return nonKitchen.length > 0 ? `/${locale}?${nonKitchen.join('&')}` : `/${locale}`;
  }
  return `/${locale}${encodeSearchParts(state, extra, preserveExplicitEmpty)}`;
}

export function buildResultsFilterHref(
  locale: Locale,
  state: KitchenState,
  cuisineId: string | null,
  preserveExplicitEmpty = false,
  searchContext?: ResultsUrlContext,
): string {
  const cleanCuisine = sanitizeIngredientId(cuisineId);
  const query = encodeSearchParts(
    state,
    [
      ...buildSearchContextEntries(searchContext),
      ['cuisine', cleanCuisine ? encodeURIComponent(cleanCuisine) : null],
    ],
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
    query?: string | null;
    useKitchen?: boolean;
  },
): string {
  const cleanCuisine = sanitizeIngredientId(context.cuisineId);
  const cleanQuery = sanitizeRecipeQuery(context.query);
  const isNameOnly = cleanQuery.length > 0 && !context.useKitchen;
  const hasMissingContext = !isNameOnly && context.missingIds !== undefined;
  const cleanMissing = dedupeIds(context.missingIds ?? [], MAX_RESULTS_QUERY_IDS);
  const query = encodeSearchParts(
    context.kitchen,
    [
      ...buildSearchContextEntries(
        cleanQuery.length > 0
          ? { mode: 'name', query: cleanQuery, useKitchen: Boolean(context.useKitchen) }
          : undefined,
      ),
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

export function isValidMatchResponse(
  data: unknown,
  requireKitchenGroups = true,
): data is MatchResponse {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Partial<MatchResponse>;
  if (!Array.isArray(candidate.results)) return false;
  return candidate.results.every((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      typeof item.title !== 'string' ||
      !Array.isArray(item.missingMain) ||
      !Array.isArray(item.missingSecondary)
    ) {
      return false;
    }
    if (requireKitchenGroups) {
      return (
        typeof item.group === 'number' &&
        Number.isFinite(item.group) &&
        typeof item.missingTotal === 'number' &&
        Number.isFinite(item.missingTotal)
      );
    }
    return (
      (item.group === null || (typeof item.group === 'number' && Number.isFinite(item.group))) &&
      (item.missingTotal === null ||
        (typeof item.missingTotal === 'number' && Number.isFinite(item.missingTotal)))
    );
  });
}
