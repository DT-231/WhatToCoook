import type { Locale } from '@/lib/i18n';

export type LocalizedName = { vi: string; en: string };

export type CatalogIngredient = {
  id: string;
  name: LocalizedName;
  aliases: string[];
  defaultAvailable: boolean;
};

export type CatalogRef = { id: string; name: LocalizedName };

export type PublicCatalog = {
  ingredients: CatalogIngredient[];
  units: CatalogRef[];
  cuisines: CatalogRef[];
};

export type IngredientMatchSource = 'vi' | 'en' | 'alias';

export type IngredientSuggestion = {
  ingredient: CatalogIngredient;
  matchedBy: IngredientMatchSource;
  matchedText: string;
  exact: boolean;
};

export const DEFAULT_INGREDIENT_SEARCH_LIMIT = 10;

const PREFERRED_SPICE_ORDER = ['salt', 'sugar', 'fish-sauce', 'cooking-oil'] as const;
const viCollator = new Intl.Collator('vi', { usage: 'sort' });

// Q19 đã chốt (PO 18/12/2026): khớp NameNormalizer backend — NFC + trim/gộp khoảng trắng ECMAScript thành 1 dấu cách + lowercase, giữ dấu tiếng Việt và khoảng cách giữa từ
export const normalizeIngredientText = (value: string): string =>
  value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();

export const hasIngredientText = (value: string): boolean => normalizeIngredientText(value).length > 0;

type FieldMatch = {
  tier: 0 | 1 | 2;
  sourceRank: number;
  matchedBy: IngredientMatchSource;
  matchedText: string;
  normalizedText: string;
};

function evaluateField(
  matchedBy: IngredientMatchSource,
  sourceRank: number,
  rawValue: string | undefined,
  needle: string,
  currentBest: FieldMatch | null,
): FieldMatch | null {
  if (typeof rawValue !== 'string') return currentBest;
  const normalizedText = normalizeIngredientText(rawValue);
  if (!normalizedText) return currentBest;

  let tier: 0 | 1 | 2;
  if (normalizedText === needle) tier = 0;
  else if (normalizedText.startsWith(needle)) tier = 1;
  else if (normalizedText.includes(needle)) tier = 2;
  else return currentBest;

  const candidate: FieldMatch = { tier, sourceRank, matchedBy, matchedText: rawValue, normalizedText };
  if (!currentBest) return candidate;
  if (candidate.tier !== currentBest.tier) return candidate.tier < currentBest.tier ? candidate : currentBest;
  if (candidate.sourceRank !== currentBest.sourceRank) {
    return candidate.sourceRank < currentBest.sourceRank ? candidate : currentBest;
  }
  const cmp = viCollator.compare(candidate.normalizedText, currentBest.normalizedText);
  if (cmp !== 0) return cmp < 0 ? candidate : currentBest;
  return candidate.matchedText < currentBest.matchedText ? candidate : currentBest;
}

// shortcut: lọc trong bộ nhớ trên snapshot catalog đã SSR, chuyển sang GET /api/public/ingredients/search khi danh mục > 2.000 mục hoặc > 200 KB gzip (SEC-42)
export function searchCatalogIngredients(
  ingredients: readonly CatalogIngredient[],
  rawQuery: string,
  locale: Locale,
  limit = DEFAULT_INGREDIENT_SEARCH_LIMIT,
): IngredientSuggestion[] {
  if (limit <= 0) return [];
  const needle = normalizeIngredientText(rawQuery);
  if (!needle) return [];

  const otherLocale: Locale = locale === 'vi' ? 'en' : 'vi';
  const seenIds = new Set<string>();
  const hits: Array<{ tier: 0 | 1 | 2; normVi: string; suggestion: IngredientSuggestion }> = [];

  for (const item of ingredients) {
    if (!item?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);

    let best = evaluateField(locale, 0, item.name?.[locale], needle, null);
    best = evaluateField(otherLocale, 1, item.name?.[otherLocale], needle, best);
    for (const alias of item.aliases ?? []) {
      best = evaluateField('alias', 2, alias, needle, best);
    }
    if (!best) continue;

    hits.push({
      tier: best.tier,
      normVi: normalizeIngredientText(item.name?.vi ?? ''),
      suggestion: {
        ingredient: item,
        matchedBy: best.matchedBy,
        matchedText: best.matchedText,
        exact: best.tier === 0,
      },
    });
  }

  hits.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const viCmp = viCollator.compare(a.normVi, b.normVi);
    if (viCmp !== 0) return viCmp;
    return a.suggestion.ingredient.id < b.suggestion.ingredient.id ? -1 : 1;
  });

  return hits.slice(0, limit).map((h) => h.suggestion);
}

export function orderDefaultSpices(ingredients: readonly CatalogIngredient[]): CatalogIngredient[] {
  const rank = new Map<string, number>(PREFERRED_SPICE_ORDER.map((id, idx) => [id, idx]));
  return ingredients
    .filter((item) => item.defaultAvailable)
    .sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}
