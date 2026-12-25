import type { FieldError } from '@/lib/api/client';
import { formatMessage, getMessages, type Locale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicRecipeDetail, pickLocalizedName, sortByPosition } from '@/lib/recipe/detail';
import type {
  MemberPostDto,
  MemberPostListResponse,
  PostRecipeInput,
  PostStatus,
  PostVideoDto,
  PostVideoProvider,
  PostVisibility,
  PublicPostDto,
} from './types';

export const POST_BODY_MAX_LENGTH = 5000;
export const POST_RECIPE_TITLE_MAX_LENGTH = 200;
export const POST_AMOUNT_MAX_LENGTH = 100;
export const POST_MAX_INGREDIENTS = 50;
export const POST_MAX_STEPS = 30;
export const POST_VIDEO_URL_MAX_LENGTH = 500;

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
  videoUrl: string;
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
const YOUTUBE_STANDARD_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const TIKTOK_STANDARD_HOSTS = new Set(['tiktok.com', 'www.tiktok.com']);
// Các regex sau chỉ kiểm toàn chuỗi ngắn đã giới hạn độ dài (ID, username, query key/value, fragment);
// không dùng để lọc/thay thế HTML hay khớp host/URL.
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const TIKTOK_ID_RE = /^[0-9]{1,25}$/;
const TIKTOK_USER_RE = /^@[A-Za-z0-9_.]{1,64}$/;
const TIKTOK_SHORT_CODE_RE = /^[A-Za-z0-9_-]{4,32}$/;
const VIDEO_QUERY_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VIDEO_QUERY_VALUE_RE = /^[A-Za-z0-9_.~-]{0,500}$/;
const VIDEO_FRAGMENT_RE = /^[A-Za-z0-9_=&.-]{0,128}$/;

export type ParsedPostVideoPreview =
  | {
      ok: true;
      provider: PostVideoProvider;
      videoId: string | null;
      sourceUrl: string;
      embeddable: boolean;
    }
  | { ok: false; code: 'TOO_LONG' | 'INVALID_PARAMETER' };

function hasUnsafeVideoChars(raw: string): boolean {
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i);
    if (cp === undefined) break;
    if (cp <= 0x20 || cp >= 0x7f || cp === 0x5c) {
      return true;
    }
    i += cp > 0xffff ? 2 : 1;
  }
  return false;
}

export function parsePostVideoUrlPreview(rawInput: string): ParsedPostVideoPreview {
  const rawUrl = rawInput.trim();
  if (!rawUrl || hasUnsafeVideoChars(rawUrl)) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }
  if (countCodePoints(rawUrl) > POST_VIDEO_URL_MAX_LENGTH) {
    return { ok: false, code: 'TOO_LONG' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host.split('.').some((label) => label.startsWith('xn--'))) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  // Từ chối authority có userinfo hoặc dạng cổng lạ như ":" trống
  const schemePrefix = 'https://';
  if (!rawUrl.toLowerCase().startsWith(schemePrefix)) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }
  const rest = rawUrl.slice(schemePrefix.length);
  const authEnd = rest.search(/[/?#]/);
  const rawAuth = authEnd === -1 ? rest : rest.slice(0, authEnd);
  if (rawAuth.toLowerCase() !== host && rawAuth.toLowerCase() !== `${host}:443`) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (rawUrl.includes('#')) {
    const rawFrag = rawUrl.slice(rawUrl.indexOf('#') + 1);
    if (!VIDEO_FRAGMENT_RE.test(rawFrag)) {
      return { ok: false, code: 'INVALID_PARAMETER' };
    }
  }

  const rawPath = parsed.pathname;
  if (!rawPath.startsWith('/') || rawPath.includes('%') || rawPath.includes('//')) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  const qStart = rawUrl.indexOf('?');
  const fragStart = rawUrl.indexOf('#');
  if (qStart >= 0 && (fragStart < 0 || qStart < fragStart)) {
    const rawQuery = rawUrl.slice(qStart + 1, fragStart >= 0 ? fragStart : rawUrl.length);
    if (!rawQuery) return { ok: false, code: 'INVALID_PARAMETER' };
    for (const pair of rawQuery.split('&')) {
      if (!pair) return { ok: false, code: 'INVALID_PARAMETER' };
      const eq = pair.indexOf('=');
      const key = eq < 0 ? pair : pair.slice(0, eq);
      const val = eq < 0 ? '' : pair.slice(eq + 1);
      if (!VIDEO_QUERY_KEY_RE.test(key) || !VIDEO_QUERY_VALUE_RE.test(val)) {
        return { ok: false, code: 'INVALID_PARAMETER' };
      }
    }
  }

  const trimmedPath =
    rawPath.endsWith('/') && rawPath.length > 1 ? rawPath.slice(1, -1) : rawPath.slice(1);
  const segments = trimmedPath ? trimmedPath.split('/') : [];
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (YOUTUBE_STANDARD_HOSTS.has(host)) {
    if (segments.length === 1 && segments[0] === 'watch') {
      const vParams = parsed.searchParams.getAll('v');
      if (vParams.length !== 1 || !YOUTUBE_ID_RE.test(vParams[0]!)) {
        return { ok: false, code: 'INVALID_PARAMETER' };
      }
      const id = vParams[0]!;
      return {
        ok: true,
        provider: 'youtube',
        videoId: id,
        sourceUrl: `https://www.youtube.com/watch?v=${id}`,
        embeddable: true,
      };
    }
    if (
      segments.length === 2 &&
      (segments[0] === 'shorts' || segments[0] === 'embed') &&
      YOUTUBE_ID_RE.test(segments[1]!)
    ) {
      const id = segments[1]!;
      return {
        ok: true,
        provider: 'youtube',
        videoId: id,
        sourceUrl: `https://www.youtube.com/watch?v=${id}`,
        embeddable: true,
      };
    }
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (host === 'youtu.be') {
    if (segments.length === 1 && YOUTUBE_ID_RE.test(segments[0]!)) {
      const id = segments[0]!;
      return {
        ok: true,
        provider: 'youtube',
        videoId: id,
        sourceUrl: `https://www.youtube.com/watch?v=${id}`,
        embeddable: true,
      };
    }
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (TIKTOK_STANDARD_HOSTS.has(host)) {
    if (
      segments.length === 3 &&
      segments[1] === 'video' &&
      !segments[0]!.includes('..') &&
      TIKTOK_USER_RE.test(segments[0]!) &&
      TIKTOK_ID_RE.test(segments[2]!)
    ) {
      const user = segments[0]!;
      const id = segments[2]!;
      return {
        ok: true,
        provider: 'tiktok',
        videoId: id,
        sourceUrl: `https://www.tiktok.com/${user}/video/${id}`,
        embeddable: true,
      };
    }
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  if (host === 'vm.tiktok.com') {
    if (segments.length === 1 && TIKTOK_SHORT_CODE_RE.test(segments[0]!)) {
      const code = segments[0]!;
      return {
        ok: true,
        provider: 'tiktok',
        videoId: null,
        sourceUrl: `https://vm.tiktok.com/${code}`,
        embeddable: false,
      };
    }
    return { ok: false, code: 'INVALID_PARAMETER' };
  }

  return { ok: false, code: 'INVALID_PARAMETER' };
}

export function buildPostVideoEmbedUrl(
  video: Pick<PostVideoDto, 'provider' | 'videoId' | 'embeddable'> | null | undefined,
): string | null {
  if (!video || !video.embeddable || !video.videoId) return null;
  if (video.provider === 'youtube' && YOUTUBE_ID_RE.test(video.videoId)) {
    return `https://www.youtube-nocookie.com/embed/${video.videoId}`;
  }
  if (video.provider === 'tiktok' && TIKTOK_ID_RE.test(video.videoId)) {
    return `https://www.tiktok.com/embed/v2/${video.videoId}`;
  }
  return null;
}

export function isValidPostVideoDto(raw: unknown): raw is PostVideoDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const v = raw as Partial<PostVideoDto>;
  if (v.provider !== 'youtube' && v.provider !== 'tiktok') return false;
  if (typeof v.embeddable !== 'boolean') return false;
  if (typeof v.sourceUrl !== 'string') return false;
  const parsedSource = parsePostVideoUrlPreview(v.sourceUrl);
  if (!parsedSource.ok || parsedSource.provider !== v.provider) return false;
  if (v.embeddable) {
    if (typeof v.videoId !== 'string') return false;
    return v.provider === 'youtube' ? YOUTUBE_ID_RE.test(v.videoId) : TIKTOK_ID_RE.test(v.videoId);
  }
  return v.videoId === null;
}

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
  if (typeof p.authorId !== 'number' || !Number.isSafeInteger(p.authorId) || p.authorId <= 0) return false;
  if (typeof p.body !== 'string') return false;
  if (p.visibility !== 'public') return false;
  if (p.authorDisplayName !== null && typeof p.authorDisplayName !== 'string') return false;
  if (p.recipe !== null && !isValidPublicRecipeDetail(p.recipe)) {
    return false;
  }
  if (p.video !== null && !isValidPostVideoDto(p.video)) {
    return false;
  }
  return typeof p.createdAt === 'string' && typeof p.updatedAt === 'string';
}

export function isValidMemberPostDto(raw: unknown): raw is MemberPostDto {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const p = raw as Partial<MemberPostDto>;
  if (typeof p.id !== 'number' || !Number.isSafeInteger(p.id) || p.id <= 0) return false;
  if (typeof p.isAuthor !== 'boolean') return false;
  if (typeof p.authorId !== 'number' || !Number.isSafeInteger(p.authorId) || p.authorId <= 0) return false;
  if (!isPostVisibility(p.visibility)) return false;
  if (!isPostStatus(p.status)) return false;
  if (p.body !== null && typeof p.body !== 'string') return false;
  if (p.hiddenNotice !== null && typeof p.hiddenNotice !== 'string') return false;
  if (p.authorDisplayName !== null && typeof p.authorDisplayName !== 'string') return false;
  if (p.recipe !== null && !isValidPublicRecipeDetail(p.recipe)) {
    return false;
  }
  if (p.video !== null && !isValidPostVideoDto(p.video)) {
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
    videoUrl: '',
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
  const videoUrl = post.video?.sourceUrl ?? '';
  if (!post.recipe) {
    return {
      body: post.body ?? '',
      visibility: post.visibility,
      videoUrl,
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
    videoUrl,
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
    a.videoUrl !== b.videoUrl ||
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

  const trimmedVideoUrl = form.videoUrl.trim();
  if (trimmedVideoUrl.length > 0) {
    const parsedVideo = parsePostVideoUrlPreview(trimmedVideoUrl);
    if (!parsedVideo.ok) {
      errors.push({
        field: 'video.url',
        code: parsedVideo.code,
        message:
          parsedVideo.code === 'TOO_LONG'
            ? formatMessage(pv.videoUrlTooLong, { max: POST_VIDEO_URL_MAX_LENGTH })
            : pv.videoUrlInvalid,
      });
    }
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
