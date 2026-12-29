import type { FieldError } from '@/lib/api/client';
import { formatMessage, getMessages, type Locale, type Messages } from '@/lib/i18n';
import { ensureCsrfHeader, MemberApiError, parseMemberApiError } from '@/lib/member/client';
import {
  SUGGESTION_STATUSES,
  codePointLength,
  collapseWhitespaceNfc,
  hasDisallowedNameChars,
  parseRetryAfterSecondsHeader,
  type SuggestionStatus,
} from './client';

// Khớp RecipeValidator.MAX_AMOUNT_TEXT_LENGTH = 100 ở backend.
export const MAX_QUANTITY_AMOUNT_LENGTH = 100;
export const MAX_QUANTITY_DECISION_NOTE_LENGTH = 500;

export type QuantityCatalogRef = {
  id: string;
  nameVi: string;
  nameEn: string;
};

export type QuantitySubmitBody = {
  position: number;
  ingredientId: string;
  baseAmountText: string;
  baseUnitId: string | null;
  servings: number;
  amountText: string;
  unitId: string | null;
};

export type QuantityReceipt = {
  id: number;
  status: 'open';
};

export type QuantityCurrentTarget = {
  position: number;
  ingredient: QuantityCatalogRef;
  amountText: string;
  unit: QuantityCatalogRef | null;
  servings: number;
};

export type QuantityOpenSuggestion = {
  id: number;
  amountText: string;
  unit: QuantityCatalogRef | null;
  status: 'open';
};

export type QuantityBaseTarget = {
  amountText: string;
  unit: QuantityCatalogRef | null;
  servings: number;
};

export type QuantityProposedTarget = {
  amountText: string;
  unit: QuantityCatalogRef | null;
};

export type MyQuantitySuggestionItem = {
  id: number;
  postId: number;
  recipeTitle: string | null;
  ingredient: QuantityCatalogRef;
  base: QuantityBaseTarget;
  proposed: QuantityProposedTarget;
  status: SuggestionStatus;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  postAvailable: boolean;
};

export type MyQuantitySuggestionPage = {
  items: MyQuantitySuggestionItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type QuantitySubmitterInfo = {
  id: number | null;
  displayName: string | null;
};

export type IncomingQuantitySuggestionItem = {
  id: number;
  postId: number;
  postHidden: boolean;
  recipeTitle: string | null;
  linePosition: number;
  ingredient: QuantityCatalogRef;
  base: QuantityBaseTarget;
  proposed: QuantityProposedTarget;
  status: SuggestionStatus;
  decisionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  submitter: QuantitySubmitterInfo;
};

export type IncomingQuantitySuggestionPage = {
  items: IncomingQuantitySuggestionItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type IncomingQuantitySuggestionDetail = IncomingQuantitySuggestionItem & {
  current: QuantityCurrentTarget | null;
  applicable: boolean;
};

export type QuantityDecisionResult = {
  id: number;
  status: 'accepted' | 'rejected';
  decisionNote: string | null;
  resolvedAt: string;
};

export type QuantityCurrentDecision = {
  status: SuggestionStatus | string;
  decisionNote: string | null;
  resolvedAt: string | null;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isPositiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const isNonNegInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isIsoDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isNullableIsoDate = (v: unknown): v is string | null => v === null || isIsoDate(v);
const isStatus = (v: unknown): v is SuggestionStatus => SUGGESTION_STATUSES.some((s) => s === v);

export function isQuantityCatalogRef(v: unknown): v is QuantityCatalogRef {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    typeof v.nameVi === 'string' &&
    typeof v.nameEn === 'string'
  );
}

export function isQuantityCurrentTarget(v: unknown): v is QuantityCurrentTarget {
  return (
    isRecord(v) &&
    isNonNegInt(v.position) &&
    isQuantityCatalogRef(v.ingredient) &&
    typeof v.amountText === 'string' &&
    (v.unit === null || isQuantityCatalogRef(v.unit)) &&
    isPositiveInt(v.servings)
  );
}

export function isQuantityOpenSuggestion(v: unknown): v is QuantityOpenSuggestion {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    typeof v.amountText === 'string' &&
    (v.unit === null || isQuantityCatalogRef(v.unit)) &&
    v.status === 'open'
  );
}

function isBaseTarget(v: unknown): v is QuantityBaseTarget {
  return (
    isRecord(v) &&
    typeof v.amountText === 'string' &&
    (v.unit === null || isQuantityCatalogRef(v.unit)) &&
    isPositiveInt(v.servings)
  );
}

function isProposedTarget(v: unknown): v is QuantityProposedTarget {
  return (
    isRecord(v) &&
    typeof v.amountText === 'string' &&
    (v.unit === null || isQuantityCatalogRef(v.unit))
  );
}

function isSubmitterInfo(v: unknown): v is QuantitySubmitterInfo {
  return (
    isRecord(v) &&
    (v.id === null || isPositiveInt(v.id)) &&
    isNullableString(v.displayName)
  );
}

export function isQuantityReceipt(v: unknown): v is QuantityReceipt {
  return isRecord(v) && isPositiveInt(v.id) && v.status === 'open';
}

export function isMyQuantitySuggestionItem(v: unknown): v is MyQuantitySuggestionItem {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    isPositiveInt(v.postId) &&
    isNullableString(v.recipeTitle) &&
    isQuantityCatalogRef(v.ingredient) &&
    isBaseTarget(v.base) &&
    isProposedTarget(v.proposed) &&
    isStatus(v.status) &&
    isNullableString(v.decisionNote) &&
    isIsoDate(v.createdAt) &&
    isNullableIsoDate(v.resolvedAt) &&
    typeof v.postAvailable === 'boolean'
  );
}

export function isMyQuantitySuggestionPage(v: unknown): v is MyQuantitySuggestionPage {
  return (
    isRecord(v) &&
    Array.isArray(v.items) &&
    v.items.every(isMyQuantitySuggestionItem) &&
    isNullableString(v.nextCursor) &&
    typeof v.hasMore === 'boolean' &&
    (!v.hasMore || (typeof v.nextCursor === 'string' && v.nextCursor.length > 0))
  );
}

export function isIncomingQuantitySuggestionItem(v: unknown): v is IncomingQuantitySuggestionItem {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    isPositiveInt(v.postId) &&
    typeof v.postHidden === 'boolean' &&
    isNullableString(v.recipeTitle) &&
    isNonNegInt(v.linePosition) &&
    isQuantityCatalogRef(v.ingredient) &&
    isBaseTarget(v.base) &&
    isProposedTarget(v.proposed) &&
    isStatus(v.status) &&
    isNullableString(v.decisionNote) &&
    isIsoDate(v.createdAt) &&
    isNullableIsoDate(v.resolvedAt) &&
    isSubmitterInfo(v.submitter)
  );
}

export function isIncomingQuantitySuggestionPage(v: unknown): v is IncomingQuantitySuggestionPage {
  return (
    isRecord(v) &&
    Array.isArray(v.items) &&
    v.items.every(isIncomingQuantitySuggestionItem) &&
    isNullableString(v.nextCursor) &&
    typeof v.hasMore === 'boolean' &&
    (!v.hasMore || (typeof v.nextCursor === 'string' && v.nextCursor.length > 0))
  );
}

export function isIncomingQuantitySuggestionDetail(
  v: unknown,
): v is IncomingQuantitySuggestionDetail {
  if (!isIncomingQuantitySuggestionItem(v) || !isRecord(v)) return false;
  const raw = v as Record<string, unknown>;
  return (
    (raw.current === null || isQuantityCurrentTarget(raw.current)) &&
    typeof raw.applicable === 'boolean'
  );
}

export function isQuantityDecisionResult(v: unknown): v is QuantityDecisionResult {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    (v.status === 'accepted' || v.status === 'rejected') &&
    isNullableString(v.decisionNote) &&
    isIsoDate(v.resolvedAt)
  );
}

export function extractCurrentDecision(
  payload: Record<string, unknown> | null | undefined,
): QuantityCurrentDecision | null {
  const raw = payload?.currentDecision;
  if (!isRecord(raw) || typeof raw.status !== 'string') return null;
  return {
    status: raw.status,
    decisionNote: isNullableString(raw.decisionNote) ? raw.decisionNote : null,
    resolvedAt: isNullableIsoDate(raw.resolvedAt) ? raw.resolvedAt : null,
  };
}

export function pickQuantityRefName(
  ref: QuantityCatalogRef | null | undefined,
  locale: Locale,
): string | null {
  if (!ref) return null;
  const primary = locale === 'vi' ? ref.nameVi.trim() : ref.nameEn.trim();
  if (primary) return primary;
  const fallback = locale === 'vi' ? ref.nameEn.trim() : ref.nameVi.trim();
  return fallback || ref.id;
}

export function formatQuantityValue(
  amountText: string,
  unit: QuantityCatalogRef | null | undefined,
  locale: Locale,
  noUnitLabel?: string,
): string {
  const unitName = pickQuantityRefName(unit, locale);
  if (unitName) return `${amountText} ${unitName}`;
  return noUnitLabel ? `${amountText} (${noUnitLabel})` : amountText;
}

export function validateQuantityAmountInput(
  rawAmountText: string,
  baseAmountText: string,
  unitId: string | null,
  baseUnitId: string | null,
):
  | { ok: true; collapsedAmountText: string }
  | { ok: false; reason: 'empty' | 'too_long' | 'invalid_chars' | 'no_change' } {
  if (hasDisallowedNameChars(rawAmountText)) {
    return { ok: false, reason: 'invalid_chars' };
  }
  const collapsed = collapseWhitespaceNfc(rawAmountText);
  const len = codePointLength(collapsed);
  if (len === 0) return { ok: false, reason: 'empty' };
  if (len > MAX_QUANTITY_AMOUNT_LENGTH) return { ok: false, reason: 'too_long' };
  const normalizedBase = collapseWhitespaceNfc(baseAmountText);
  if ((collapsed === baseAmountText || collapsed === normalizedBase) && unitId === baseUnitId) {
    return { ok: false, reason: 'no_change' };
  }
  return { ok: true, collapsedAmountText: collapsed };
}

/** Ánh xạ FieldError từ RecipeValidator / QuantitySuggestionService sang chuỗi đã dịch theo FieldError.code. */
export function mapQuantityFieldError(fe: FieldError | undefined, m: Messages): string {
  const qs = m.quantitySuggestions;
  if (!fe) return qs.errors.invalidRequest;
  if (fe.field === 'note') {
    return fe.code === 'TOO_LONG' ? qs.detail.rejectNoteTooLong : qs.detail.rejectNoteInvalid;
  }
  if (fe.field === 'amountText') {
    switch (fe.code) {
      case 'REQUIRED':
        return qs.errors.emptyAmount;
      case 'TOO_LONG':
        return formatMessage(qs.errors.tooLongAmount, { max: MAX_QUANTITY_AMOUNT_LENGTH });
      case 'INVALID_QUANTITY':
        return qs.errors.invalidQuantity;
      case 'INVALID_PARAMETER':
      default:
        return qs.errors.invalidAmount;
    }
  }
  if (fe.field === 'unitId') {
    switch (fe.code) {
      case 'UNKNOWN_UNIT':
        return qs.errors.unknownUnit;
      case 'INVALID_PARAMETER':
      default:
        return qs.errors.invalidUnit;
    }
  }
  switch (fe.code) {
    case 'REQUIRED':
      return m.msg.m06;
    case 'INVALID_QUANTITY':
      return qs.errors.invalidQuantity;
    case 'UNKNOWN_UNIT':
      return qs.errors.unknownUnit;
    case 'TOO_LONG':
    case 'LIMIT_EXCEEDED':
    case 'DUPLICATE_ID':
    case 'UNKNOWN_CUISINE':
    case 'UNKNOWN_INGREDIENT':
    case 'INVALID_ID':
    case 'INVALID_LANGUAGE':
    case 'INVALID_SERVINGS':
    case 'INVALID_STATUS':
    case 'INVALID_SOURCE_URL':
    case 'UNRESOLVED_REVIEW':
    case 'INVALID_ROLE':
    case 'INVALID_PARAMETER':
    default:
      return qs.errors.invalidRequest;
  }
}

async function parseAndThrowMemberError(
  res: Response,
  locale: Locale,
): Promise<never> {
  const err = await parseMemberApiError(res, locale);
  const retryAfterSeconds =
    err.retryAfterSeconds ?? parseRetryAfterSecondsHeader(res.headers.get('retry-after'));
  throw new MemberApiError(
    err.status,
    err.code,
    err.detail,
    retryAfterSeconds,
    err.errors,
    err.rawPayload,
  );
}

export async function submitQuantitySuggestion(
  postId: number | string,
  body: QuantitySubmitBody,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<{ created: boolean; receipt: QuantityReceipt }> {
  const csrf = await ensureCsrfHeader(locale, fetchImpl);
  const payload: QuantitySubmitBody = {
    position: body.position,
    ingredientId: body.ingredientId,
    baseAmountText: body.baseAmountText,
    baseUnitId: body.baseUnitId,
    servings: body.servings,
    amountText: body.amountText,
    unitId: body.unitId,
  };
  const res = await fetchImpl(
    `/api/member/posts/${encodeURIComponent(String(postId))}/quantity-suggestions`,
    {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json, application/problem+json',
        'Content-Type': 'application/json',
        [csrf.headerName]: csrf.token,
      },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    await parseAndThrowMemberError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if ((res.status !== 200 && res.status !== 201) || !isQuantityReceipt(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return { created: res.status === 201, receipt: data };
}

export async function listMyQuantitySuggestions(
  options: { cursor?: string | null; size?: number; signal?: AbortSignal } = {},
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<MyQuantitySuggestionPage> {
  const params = new URLSearchParams({ size: String(options.size ?? 20) });
  if (options.cursor) params.set('cursor', options.cursor);
  const res = await fetchImpl(`/api/member/quantity-suggestions?${params.toString()}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
    signal: options.signal,
  });
  if (!res.ok) {
    await parseAndThrowMemberError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!isMyQuantitySuggestionPage(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function listIncomingQuantitySuggestions(
  options: {
    status: SuggestionStatus;
    cursor?: string | null;
    size?: number;
    signal?: AbortSignal;
  },
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<IncomingQuantitySuggestionPage> {
  const params = new URLSearchParams({
    status: options.status,
    size: String(options.size ?? 20),
  });
  if (options.cursor) params.set('cursor', options.cursor);
  const res = await fetchImpl(`/api/member/quantity-suggestions/incoming?${params.toString()}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
    signal: options.signal,
  });
  if (!res.ok) {
    await parseAndThrowMemberError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!isIncomingQuantitySuggestionPage(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function getIncomingQuantitySuggestionDetail(
  id: number | string,
  locale: Locale = 'vi',
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<IncomingQuantitySuggestionDetail> {
  const res = await fetchImpl(
    `/api/member/quantity-suggestions/incoming/${encodeURIComponent(String(id))}`,
    {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json, application/problem+json' },
      signal,
    },
  );
  if (!res.ok) {
    await parseAndThrowMemberError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!isIncomingQuantitySuggestionDetail(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return data;
}

export async function decideIncomingQuantitySuggestion(
  id: number | string,
  input: { decision: 'accept' } | { decision: 'reject'; note?: string },
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<QuantityDecisionResult> {
  const csrf = await ensureCsrfHeader(locale, fetchImpl);
  // Quy tắc §3C: accept không bao giờ gửi note; reject trống không gửi note.
  const body =
    input.decision === 'accept'
      ? { decision: 'accept' as const }
      : input.note && input.note.trim().length > 0
        ? { decision: 'reject' as const, note: input.note.trim() }
        : { decision: 'reject' as const };

  const res = await fetchImpl(
    `/api/member/quantity-suggestions/incoming/${encodeURIComponent(String(id))}/decision`,
    {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json, application/problem+json',
        'Content-Type': 'application/json',
        [csrf.headerName]: csrf.token,
      },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    await parseAndThrowMemberError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!isQuantityDecisionResult(data)) {
    throw new MemberApiError(
      502,
      'INVALID_RESPONSE',
      getMessages(locale).member.common.requestFailed,
    );
  }
  return data;
}
