import { getMessages } from '@/lib/i18n';
import {
  buildRecipeMetaDescription,
  formatServingsLabel,
  pickLocalizedName,
  resolveRecipeContentLocale,
  sanitizeHttpsSourceUrl,
  sortByPosition,
  type PublicRecipeDetail,
} from '@/lib/recipe/detail';

export type RecipeJsonLdStep = {
  '@type': 'HowToStep';
  position: number;
  text: string;
};

export type RecipeJsonLdSource = {
  '@type': 'CreativeWork';
  name?: string;
  url?: string;
};

export type RecipeJsonLd = {
  '@context': 'https://schema.org';
  '@type': 'Recipe';
  name: string;
  inLanguage: string;
  url?: string;
  description: string;
  recipeYield: string;
  recipeCuisine?: string;
  recipeIngredient: string[];
  recipeInstructions: RecipeJsonLdStep[];
  dateModified?: string;
  isBasedOn?: RecipeJsonLdSource;
};

/**
 * Xây dựng JSON-LD Recipe (schema.org) chỉ từ các trường có thật của DTO T08.
 * Quyết định PO 18/12/2026: tuyệt đối không thêm/suy diễn author, creator, publisher hay image giả.
 */
export function buildRecipeJsonLd(
  recipe: PublicRecipeDetail,
  options?: { canonicalPath?: string; canonicalUrl?: string },
): RecipeJsonLd {
  const contentLocale = resolveRecipeContentLocale(recipe.language, 'vi');
  const m = getMessages(contentLocale);
  const cuisineName = pickLocalizedName(recipe.cuisine, contentLocale);

  const recipeIngredient = sortByPosition(recipe.ingredients).map((line) => {
    const ingredientName = pickLocalizedName(line.ingredient, contentLocale) ?? line.ingredient.id;
    const unitName = line.unit ? pickLocalizedName(line.unit, contentLocale) : null;
    return [line.amountText, unitName, ingredientName]
      .filter((part): part is string => Boolean(part && part.length > 0))
      .join(' ');
  });

  const recipeInstructions: RecipeJsonLdStep[] = sortByPosition(recipe.steps).map((step) => ({
    '@type': 'HowToStep',
    position: step.position,
    text: step.content,
  }));

  const sourceTitle = typeof recipe.source?.title === 'string' ? recipe.source.title.trim() : '';
  const safeSourceUrl = sanitizeHttpsSourceUrl(recipe.source?.url);
  const isBasedOn: RecipeJsonLdSource | undefined =
    sourceTitle || safeSourceUrl
      ? {
          '@type': 'CreativeWork',
          ...(sourceTitle ? { name: sourceTitle } : {}),
          ...(safeSourceUrl ? { url: safeSourceUrl } : {}),
        }
      : undefined;

  const updatedAt = typeof recipe.updatedAt === 'string' ? recipe.updatedAt.trim() : '';
  const canonicalUrl =
    options?.canonicalUrl?.trim() || options?.canonicalPath?.trim() || undefined;

  return {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: recipe.title,
    inLanguage: recipe.language,
    ...(canonicalUrl ? { url: canonicalUrl } : {}),
    description: buildRecipeMetaDescription(recipe, contentLocale, m),
    recipeYield: formatServingsLabel(recipe.servings, m),
    ...(cuisineName ? { recipeCuisine: cuisineName } : {}),
    recipeIngredient,
    recipeInstructions,
    ...(updatedAt ? { dateModified: updatedAt } : {}),
    ...(isBasedOn ? { isBasedOn } : {}),
  };
}

/**
 * Serialize JSON-LD an toàn cho <script type="application/ld+json">{...}</script>
 * (không dùng dangerouslySetInnerHTML), chặn payload đóng thẻ </script> / <!-- mà vẫn là JSON hợp lệ.
 */
export function serializeRecipeJsonLd(jsonLd: RecipeJsonLd): string {
  return JSON.stringify(jsonLd)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
