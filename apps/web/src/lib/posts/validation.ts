import type { FieldError } from '@/lib/api/client';
import { formatMessage, getMessages, type Locale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicRecipeDetail, pickLocalizedName, sortByPosition } from '@/lib/recipe/detail';
import type {
  MemberPostDto,
  MemberPostListResponse,
  PostRecipeInput,
  PostStatus,
  PostVisibility,
  PublicPostDto,
} from './types';

export const POST_BODY_MAX_LENGTH = 5000;
export const POST_RECIPE_TITLE_MAX_LENGTH = 200;
export const POST_AMOUNT_MAX_LENGTH = 100;
export const POST_MAX_INGREDIENTS = 50;
export const POST_MAX_STEPS = 30;

export type PostIngredientDraftRow = {
  rowKey: string;
  ingredientId: string;
  ingredientName: string;
  uncommittedText: boolean;
  amountText: string;
  unitId: string;
  role: 'main' | 'secondary';
  optional: boolean;
};

export type PostStepDraftRow = {
  rowKey: string;
  content: string;
};

export type PostEditorFields = {
  body: string;
  visibility: PostVisibility;
  recipeEnabled: boolean;
  recipeTitle: string;
  recipeLanguage: 'vi' | 'en';
  cuisineId: string;
  servings: string;
  ingredients: PostIngredientDraftRow[];
  steps: PostStepDraftRow[];
};

const MAX_LONG = 9_223_372_036_854_775_807n;
const ALLOWED_VISIBILITIES = new Set<PostVisibility>(['public', 'friends', 'private']);
const ALLOWED_POST_STATUSES = new Set<PostStatus>(['published', 'hidden', 'deleted']);

export function isPositivePostId(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,18}$/.test(raw)) return false;
  try {
    return BigInt(raw) <= MAX_LONG;
  } catch {
    return false;
  }
}

export function isPostVisibility(value: unknown): value is PostVisibility {
  return typeof value === 'string' && ALLOWED_VISIBILITIES.has(value as PostVisibility);
}

export function isPostStatus(value: unknown): value is PostStatus {
  return typeof value === 'string' && ALLOWED_POST_STATUSES.has(value as PostStatus);
}

export function isValidPostVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isValidPublicPostDto(raw: unknown): raw is PublicPostDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Partial<PublicPostDto>;
  if (typeof p.id !== 'number' || !Number.isSafeInteger(p.id) || p.id <= 0) return false;
  if (typeof p.body !== 'string') return false;
  if (p.visibility !== 'public') return false;
  if (p.authorDisplayName !== null && typeof p.authorDisplayName !== 'string') return false;
  if (p.recipe !== null && !isValidPublicRecipeDetail(p.recipe)) {
    return false;
  }
  return typeof p.createdAt === 'string' && typeof p.updatedAt === 'string';
}

export function isValidMemberPostDto(raw: unknown): raw is MemberPostDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Partial<MemberPostDto>;
  if (typeof p.id !== 'number' || !Number.isSafeInteger(p.id) || p.id <= 0) return false;
  if (typeof p.isAuthor !== 'boolean') return false;
  if (!isPostVisibility(p.visibility)) return false;
  if (!isPostStatus(p.status)) return false;
  if (p.body !== null && typeof p.body !== 'string') return false;
  if (p.hiddenNotice !== null && typeof p.hiddenNotice !== 'string') return false;
  if (p.authorDisplayName !== null && typeof p.authorDisplayName !== 'string') return false;
  if (p.recipe !== null && !isValidPublicRecipeDetail(p.recipe)) {
    return false;
  }
  if (p.isAuthor) {
    if (!isValidPostVersion(p.version)) return false;
  } else if (p.version !== null && !isValidPostVersion(p.version)) {
    return false;
  }
  return typeof p.createdAt === 'string' && typeof p.updatedAt === 'string';
}

export function isValidMemberPostListResponse(raw: unknown): raw is MemberPostListResponse {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const res = raw as Partial<MemberPostListResponse>;
  if (!Array.isArray(res.items) || typeof res.hasMore !== 'boolean') return false;
  if (res.nextCursor !== null && typeof res.nextCursor !== 'string') return false;
  return res.items.every((item) => isValidMemberPostDto(item));
}

export function countCodePoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    count += 1;
    i += cp > 0xffff ? 2 : 1;
  }
  return count;
}

export function containsDisallowedControlChar(value: string): boolean {
  for (let i = 0; i < value.length; ) {
    const cp = value.codePointAt(i);
    if (cp === undefined) break;
    const allowedFormatting = cp === 0x0a || cp === 0x0d || cp === 0x09;
    if (
      !allowedFormatting &&
      (cp <= 0x1f ||
        (cp >= 0x7f && cp <= 0x9f) ||
        cp === 0x2028 ||
        cp === 0x2029 ||
        (cp >= 0xd800 && cp <= 0xdfff) ||
        cp === 0xfffe ||
        cp === 0xffff)
    ) {
      return true;
    }
    i += cp > 0xffff ? 2 : 1;
  }
  return false;
}

export function hasEnteredRecipeContent(form: PostEditorFields): boolean {
  if (form.recipeTitle.trim().length > 0) return true;
  if (form.servings.trim().length > 0) return true;
  if (form.ingredients.length > 1) return true;
  for (const row of form.ingredients) {
    if (
      row.ingredientId.length > 0 ||
      row.uncommittedText ||
      row.amountText.trim().length > 0 ||
      row.unitId.length > 0
    ) {
      return true;
    }
  }
  if (form.steps.length > 1) return true;
  for (const step of form.steps) {
    if (step.content.trim().length > 0) return true;
  }
  return false;
}

let seq = 1;
export function nextPostRowKey(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

export function createEmptyPostIngredientRow(
  rowKey = nextPostRowKey('post-ing'),
): PostIngredientDraftRow {
  return {
    rowKey,
    ingredientId: '',
    ingredientName: '',
    uncommittedText: false,
    amountText: '',
    unitId: '',
    role: 'main',
    optional: false,
  };
}

export function createEmptyPostStepRow(rowKey = nextPostRowKey('post-step')): PostStepDraftRow {
  return { rowKey, content: '' };
}

export function createEmptyPostEditorFields(
  locale: Locale,
  defaultCuisineId = '',
): PostEditorFields {
  return {
    body: '',
    visibility: 'public',
    recipeEnabled: false,
    recipeTitle: '',
    recipeLanguage: locale,
    cuisineId: defaultCuisineId,
    servings: '',
    ingredients: [createEmptyPostIngredientRow('post-ing-init-0')],
    steps: [createEmptyPostStepRow('post-step-init-0')],
  };
}

export function postEditorFieldsFromMemberPost(
  post: MemberPostDto,
  uiLocale: Locale,
  defaultCuisineId = '',
): PostEditorFields {
  if (!post.recipe) {
    return {
      body: post.body ?? '',
      visibility: post.visibility,
      recipeEnabled: false,
      recipeTitle: '',
      recipeLanguage: uiLocale,
      cuisineId: defaultCuisineId,
      servings: '',
      ingredients: [createEmptyPostIngredientRow('post-ing-init-0')],
      steps: [createEmptyPostStepRow('post-step-init-0')],
    };
  }
  const orderedIng = sortByPosition(post.recipe.ingredients);
  const orderedSteps = sortByPosition(post.recipe.steps);
  return {
    body: post.body ?? '',
    visibility: post.visibility,
    recipeEnabled: true,
    recipeTitle: post.recipe.title,
    recipeLanguage: post.recipe.language === 'en' ? 'en' : 'vi',
    cuisineId: post.recipe.cuisine?.id ?? defaultCuisineId,
    servings: String(post.recipe.servings),
    ingredients:
      orderedIng.length > 0
        ? orderedIng.map((line, idx) => ({
            rowKey: `post-ing-init-${idx}`,
            ingredientId: line.ingredient.id,
            ingredientName: pickLocalizedName(line.ingredient, uiLocale) ?? line.ingredient.id,
            uncommittedText: false,
            amountText: line.amountText,
            unitId: line.unit?.id ?? '',
            role: line.role === 'secondary' ? 'secondary' : 'main',
            optional: Boolean(line.optional),
          }))
        : [createEmptyPostIngredientRow('post-ing-init-0')],
    steps:
      orderedSteps.length > 0
        ? orderedSteps.map((s, idx) => ({
            rowKey: `post-step-init-${idx}`,
            content: s.content,
          }))
        : [createEmptyPostStepRow('post-step-init-0')],
  };
}

export function isPostEditorDirty(a: PostEditorFields, b: PostEditorFields): boolean {
  if (
    a.body !== b.body ||
    a.visibility !== b.visibility ||
    a.recipeEnabled !== b.recipeEnabled
  ) {
    return true;
  }
  if (!a.recipeEnabled && !b.recipeEnabled) {
    return false;
  }
  if (
    a.recipeTitle !== b.recipeTitle ||
    a.recipeLanguage !== b.recipeLanguage ||
    a.cuisineId !== b.cuisineId ||
    a.servings !== b.servings ||
    a.ingredients.length !== b.ingredients.length ||
    a.steps.length !== b.steps.length
  ) {
    return true;
  }
  for (let i = 0; i < a.ingredients.length; i++) {
    const x = a.ingredients[i];
    const y = b.ingredients[i];
    if (
      x.ingredientId !== y.ingredientId ||
      x.uncommittedText !== y.uncommittedText ||
      x.amountText !== y.amountText ||
      x.unitId !== y.unitId ||
      x.role !== y.role ||
      x.optional !== y.optional
    ) {
      return true;
    }
  }
  for (let i = 0; i < a.steps.length; i++) {
    if (a.steps[i].content !== b.steps[i].content) {
      return true;
    }
  }
  return false;
}

export function validatePostEditorFields(
  form: PostEditorFields,
  locale: Locale,
  catalog: PublicCatalog,
): FieldError[] {
  const pv = getMessages(locale).posts.validation;
  const errors: FieldError[] = [];

  if (containsDisallowedControlChar(form.body)) {
    errors.push({ field: 'body', code: 'INVALID_PARAMETER', message: pv.bodyControlChars });
  } else {
    const normalizedBody = form.body.replace(/\r\n/g, '\n').replace(/\r/g, '\n').normalize('NFC').trim();
    if (!normalizedBody) {
      errors.push({ field: 'body', code: 'REQUIRED', message: pv.bodyRequired });
    } else if (countCodePoints(normalizedBody) > POST_BODY_MAX_LENGTH) {
      errors.push({
        field: 'body',
        code: 'TOO_LONG',
        message: formatMessage(pv.bodyTooLong, { max: POST_BODY_MAX_LENGTH }),
      });
    }
  }

  if (!isPostVisibility(form.visibility)) {
    errors.push({ field: 'visibility', code: 'REQUIRED', message: pv.visibilityInvalid });
  }

  if (!form.recipeEnabled) {
    return errors;
  }

  const trimmedTitle = form.recipeTitle.trim();
  if (!trimmedTitle) {
    errors.push({ field: 'recipe.title', code: 'REQUIRED', message: pv.recipeTitleRequired });
  } else if (countCodePoints(form.recipeTitle) > POST_RECIPE_TITLE_MAX_LENGTH) {
    errors.push({
      field: 'recipe.title',
      code: 'TOO_LONG',
      message: formatMessage(pv.recipeTitleTooLong, { max: POST_RECIPE_TITLE_MAX_LENGTH }),
    });
  }

  if (!form.cuisineId || !catalog.cuisines.some((c) => c.id === form.cuisineId)) {
    errors.push({ field: 'recipe.cuisineId', code: 'UNKNOWN_CUISINE', message: pv.cuisineRequired });
  }

  const servingsTrimmed = form.servings.trim();
  if (!/^\d+$/.test(servingsTrimmed) || Number.parseInt(servingsTrimmed, 10) <= 0) {
    errors.push({ field: 'recipe.servings', code: 'INVALID_SERVINGS', message: pv.servingsInvalid });
  }

  if (form.ingredients.length === 0) {
    errors.push({ field: 'recipe.ingredients', code: 'REQUIRED', message: pv.ingredientsRequired });
  } else {
    if (form.ingredients.length > POST_MAX_INGREDIENTS) {
      errors.push({
        field: 'recipe.ingredients',
        code: 'LIMIT_EXCEEDED',
        message: formatMessage(pv.ingredientsTooMany, { max: POST_MAX_INGREDIENTS }),
      });
    }
    const ingredientSet = new Set(catalog.ingredients.map((i) => i.id));
    const unitSet = new Set(catalog.units.map((u) => u.id));
    form.ingredients.forEach((row, idx) => {
      if (row.uncommittedText || !row.ingredientId || !ingredientSet.has(row.ingredientId)) {
        errors.push({
          field: `recipe.ingredients[${idx}].ingredientId`,
          code: 'UNKNOWN_INGREDIENT',
          message: pv.ingredientFromCatalog,
        });
      }
      if (!row.amountText.trim()) {
        errors.push({
          field: `recipe.ingredients[${idx}].amountText`,
          code: 'REQUIRED',
          message: pv.amountRequired,
        });
      } else if (countCodePoints(row.amountText) > POST_AMOUNT_MAX_LENGTH) {
        errors.push({
          field: `recipe.ingredients[${idx}].amountText`,
          code: 'TOO_LONG',
          message: formatMessage(pv.amountTooLong, { max: POST_AMOUNT_MAX_LENGTH }),
        });
      }
      if (row.unitId && !unitSet.has(row.unitId)) {
        errors.push({
          field: `recipe.ingredients[${idx}].unitId`,
          code: 'UNKNOWN_UNIT',
          message: pv.unitInvalid,
        });
      }
    });
  }

  if (form.steps.length === 0) {
    errors.push({ field: 'recipe.steps', code: 'REQUIRED', message: pv.stepsRequired });
  } else {
    if (form.steps.length > POST_MAX_STEPS) {
      errors.push({
        field: 'recipe.steps',
        code: 'LIMIT_EXCEEDED',
        message: formatMessage(pv.stepsTooMany, { max: POST_MAX_STEPS }),
      });
    }
    form.steps.forEach((step, idx) => {
      if (!step.content.trim()) {
        errors.push({
          field: `recipe.steps[${idx}]`,
          code: 'REQUIRED',
          message: pv.stepRequired,
        });
      }
    });
  }

  return errors;
}

export function buildPostRecipeInput(form: PostEditorFields): PostRecipeInput | null {
  if (!form.recipeEnabled) return null;
  const trimmedServings = form.servings.trim();
  const parsed = /^\d+$/.test(trimmedServings) ? Number.parseInt(trimmedServings, 10) : 0;
  return {
    title: form.recipeTitle,
    language: form.recipeLanguage,
    cuisineId: form.cuisineId,
    servings: parsed,
    ingredients: form.ingredients.map((row) => ({
      ingredientId: row.ingredientId,
      amountText: row.amountText,
      unitId: row.unitId ? row.unitId : null,
      role: row.role,
      optional: row.optional,
    })),
    steps: form.steps.map((s) => s.content),
  };
}

export function buildPostMetaDescription(
  post: PublicPostDto,
  locale: Locale,
): string {
  const mp = getMessages(locale).posts;
  const normalized = post.body.replace(/\s+/g, ' ').trim();
  const snippet = normalized.length > 140 ? `${normalized.slice(0, 137)}...` : normalized;
  if (post.recipe) {
    return formatMessage(mp.detail.metaRecipeDescription, {
      title: post.recipe.title,
      snippet: snippet || post.recipe.title,
    });
  }
  return snippet || mp.detail.metaPlainFallback;
}

export function extractPostPlainTitle(post: Pick<PublicPostDto, 'body' | 'recipe'>, fallback: string): string {
  if (post.recipe?.title) return post.recipe.title;
  const firstLine = post.body.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return fallback;
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}
