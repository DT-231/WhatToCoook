import { getMessages, isLocale, type Locale, type Messages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import { MAX_INGREDIENT_ID_LENGTH, dedupeIds, type KitchenState } from '@/lib/kitchen/store';
import {
  MAX_RESULTS_QUERY_IDS,
  parseResultsQuery,
  toUrlSearchParams,
  type RawSearchParams,
} from '@/lib/results/match';

export type RecipeIngredientLine = {
  position: number;
  ingredient: CatalogRef;
  amountText: string;
  unit: CatalogRef | null;
  role: 'main' | 'secondary' | string;
  optional: boolean;
};

export type RecipeStep = {
  position: number;
  content: string;
};

export type RecipeSource = {
  title: string | null;
  url: string | null;
  accessedOn: string | null;
};

export type PublicRecipeDetail = {
  id: string;
  title: string;
  language: string;
  servings: number;
  cuisine: CatalogRef | null;
  ingredients: RecipeIngredientLine[];
  steps: RecipeStep[];
  source: RecipeSource | null;
  updatedAt: string;
};

export type RecipeMissingItem = {
  id: string;
  name: string;
  role: 'main' | 'secondary';
};

export type RecipeAvailableItem = {
  id: string;
  name: string;
};

export type RecipeMissingSummary = {
  missingIdSet: ReadonlySet<string>;
  missingItems: RecipeMissingItem[];
  availableItems: RecipeAvailableItem[];
};

// Dành riêng trên backend (/api/public/recipes/ids và /api/public/recipes/match — T08 §7).
const RESERVED_RECIPE_SEGMENTS = new Set(['ids', 'match']);
const DISALLOWED_RECIPE_ID_CHARS = /[\u0000-\u001F\u007F/\\\uFFFD]/u;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/u;

export function isRecipeIdCandidate(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || DISALLOWED_RECIPE_ID_CHARS.test(raw)) return false;
  if ([...raw].length > MAX_INGREDIENT_ID_LENGTH) return false;
  if (RESERVED_RECIPE_SEGMENTS.has(raw) || RESERVED_RECIPE_SEGMENTS.has(trimmed)) return false;
  return true;
}

export function isValidPublicRecipeDetail(data: unknown): data is PublicRecipeDetail {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const r = data as Partial<PublicRecipeDetail>;
  if (typeof r.id !== 'string' || !r.id.trim()) return false;
  if (typeof r.title !== 'string' || !r.title.trim()) return false;
  if (typeof r.language !== 'string' || !r.language.trim()) return false;
  if (typeof r.servings !== 'number' || !Number.isFinite(r.servings) || r.servings <= 0) {
    return false;
  }
  if (!Array.isArray(r.ingredients) || !Array.isArray(r.steps)) return false;

  const validIngredients = r.ingredients.every(
    (line) =>
      Boolean(line) &&
      typeof line === 'object' &&
      typeof line.position === 'number' &&
      Number.isFinite(line.position) &&
      Boolean(line.ingredient) &&
      typeof line.ingredient === 'object' &&
      typeof line.ingredient.id === 'string' &&
      line.ingredient.id.length > 0 &&
      typeof line.amountText === 'string' &&
      typeof line.role === 'string' &&
      typeof line.optional === 'boolean',
  );
  if (!validIngredients) return false;

  return r.steps.every(
    (step) =>
      Boolean(step) &&
      typeof step === 'object' &&
      typeof step.position === 'number' &&
      Number.isFinite(step.position) &&
      typeof step.content === 'string',
  );
}

// US-18 AC02: ưu tiên ngôn ngữ đang chọn, thiếu bản dịch thì dùng tên còn lại thay vì để trống.
export function pickLocalizedName(
  ref: CatalogRef | null | undefined,
  locale: Locale,
): string | null {
  if (!ref?.name || typeof ref.name !== 'object') return null;
  const primary = typeof ref.name[locale] === 'string' ? ref.name[locale].trim() : '';
  if (primary) return primary;
  const otherLocale: Locale = locale === 'vi' ? 'en' : 'vi';
  const fallback = typeof ref.name[otherLocale] === 'string' ? ref.name[otherLocale].trim() : '';
  return fallback || null;
}

// SEC-45: chỉ chấp nhận https: hợp lệ, không userinfo, không javascript:/data:/http:.
export function sanitizeHttpsSourceUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sortByPosition<T extends { position: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.position - b.position);
}

export function formatServingsLabel(servings: number, m: Messages): string {
  return servings === 1
    ? m.recipe.servingsOne
    : m.recipe.servings.replace('{count}', String(servings));
}

export function resolveRecipeContentLocale(recipeLanguage: string, fallback: Locale = 'vi'): Locale {
  return isLocale(recipeLanguage) ? recipeLanguage : fallback;
}

export function buildCanonicalRecipePath(
  recipe: Pick<PublicRecipeDetail, 'id' | 'language'>,
  fallbackLocale: Locale = 'vi',
): string {
  const canonicalLocale = resolveRecipeContentLocale(recipe.language, fallbackLocale);
  return `/${canonicalLocale}/recipes/${encodeURIComponent(recipe.id)}`;
}

export function buildRecipeMetaDescription(
  recipe: PublicRecipeDetail,
  locale: Locale,
  m: Messages = getMessages(locale),
): string {
  const servingsLabel = formatServingsLabel(recipe.servings, m);
  const seen = new Set<string>();
  const mainNames: string[] = [];
  for (const line of sortByPosition(recipe.ingredients)) {
    if (line.role !== 'main') continue;
    if (seen.has(line.ingredient.id)) continue;
    seen.add(line.ingredient.id);
    const label = pickLocalizedName(line.ingredient, locale) ?? line.ingredient.id;
    if (label) mainNames.push(label);
  }
  if (mainNames.length > 0) {
    return m.recipe.metaDescriptionMain
      .replace('{title}', recipe.title)
      .replace('{servings}', servingsLabel)
      .replace('{ingredients}', mainNames.join(', '));
  }
  return m.recipe.metaDescriptionFallback
    .replace('{title}', recipe.title)
    .replace('{servings}', servingsLabel);
}

export function parseRecipeDetailSearch(rawSearch: RawSearchParams | URLSearchParams | string): {
  rawKitchen: KitchenState;
  cuisineId: string | null;
  hasUrlKitchen: boolean;
  explicitEmptyKitchen: boolean;
  hasMissingParam: boolean;
  urlMissingIds: string[];
  query: string;
  useKitchen: boolean;
  isNameOnlyContext: boolean;
} {
  const params = toUrlSearchParams(rawSearch);
  const { rawKitchen, cuisineId, hasUrlKitchen, explicitEmptyKitchen, query, useKitchen } =
    parseResultsQuery(params);
  const isNameOnlyContext = query.length > 0 && !useKitchen;
  const hasMissingParam = !isNameOnlyContext && params.has('missing');
  const urlMissingIds = hasMissingParam
    ? dedupeIds(
        params.getAll('missing').flatMap((entry) => entry.split(',')),
        MAX_RESULTS_QUERY_IDS,
      )
    : [];
  return {
    rawKitchen,
    cuisineId,
    hasUrlKitchen,
    explicitEmptyKitchen,
    hasMissingParam,
    urlMissingIds,
    query,
    useKitchen,
    isNameOnlyContext,
  };
}

/**
 * Ánh xạ danh sách ID thiếu do backend matching trả về sang các dòng nguyên liệu của bài.
 * Không tự tính quy tắc matching (gia vị mặc định, nước, optional...) trên frontend.
 */
export function resolveRecipeMissingSummary(
  recipe: PublicRecipeDetail,
  backendMissingIds: readonly string[],
  locale: Locale,
): RecipeMissingSummary {
  const byIngredientId = new Map<
    string,
    { id: string; name: string; hasMain: boolean; allOptional: boolean }
  >();

  for (const line of sortByPosition(recipe.ingredients)) {
    const id = line.ingredient.id;
    const name = pickLocalizedName(line.ingredient, locale) ?? id;
    const existing = byIngredientId.get(id);
    if (existing) {
      existing.hasMain = existing.hasMain || line.role === 'main';
      existing.allOptional = existing.allOptional && line.optional;
    } else {
      byIngredientId.set(id, {
        id,
        name,
        hasMain: line.role === 'main',
        allOptional: line.optional,
      });
    }
  }

  const validMissingIds = dedupeIds(backendMissingIds, MAX_RESULTS_QUERY_IDS).filter((id) =>
    byIngredientId.has(id),
  );
  const missingIdSet = new Set(validMissingIds);

  const missingItems: RecipeMissingItem[] = validMissingIds.map((id) => {
    const entry = byIngredientId.get(id)!;
    return {
      id,
      name: entry.name,
      role: entry.hasMain ? 'main' : 'secondary',
    };
  });

  const availableItems: RecipeAvailableItem[] = [];
  for (const entry of byIngredientId.values()) {
    if (!missingIdSet.has(entry.id) && !entry.allOptional) {
      availableItems.push({ id: entry.id, name: entry.name });
    }
  }

  return { missingIdSet, missingItems, availableItems };
}
