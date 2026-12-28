import type { FieldError } from '@/lib/api/client';
import {
  AdminApiError,
  fetchFreshCsrfToken,
  notifyAdminSessionExpired,
  readCsrfCookie,
} from '@/lib/admin/clientAuth';
import { getAdminMessages, type Locale } from '@/lib/i18n';
import { ensureCsrfHeader, MemberApiError, parseMemberApiError } from '@/lib/member/client';

// Khớp CatalogSuggestionService + CatalogValidator (MAX_INGREDIENT_NAME_LENGTH=150, MAX_REF_NAME_LENGTH=100) và V1__init_schema.sql (ingredient VARCHAR(150), unit VARCHAR(100)).
export const MAX_INGREDIENT_SUGGESTION_LENGTH = 150;
export const MAX_UNIT_SUGGESTION_LENGTH = 100;
export const MAX_SUGGESTION_NAME_LENGTH = MAX_INGREDIENT_SUGGESTION_LENGTH;
export const MAX_SUGGESTION_NOTE_LENGTH = 500;

export const SUGGESTION_KINDS = ['new_ingredient', 'rename_ingredient', 'rename_unit'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

export function maxSuggestionLengthForKind(kind: SuggestionKind): number {
  return kind === 'rename_unit' ? MAX_UNIT_SUGGESTION_LENGTH : MAX_INGREDIENT_SUGGESTION_LENGTH;
}

export const SUGGESTION_STATUSES = ['open', 'accepted', 'rejected', 'obsolete'] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export const SUGGESTION_LANGS = ['vi', 'en'] as const;
export type SuggestionLang = (typeof SUGGESTION_LANGS)[number];

export type SuggestionReceipt = {
  id: number;
  status: 'open';
  kind: SuggestionKind;
};

export type MemberSuggestionItem = {
  id: number;
  kind: SuggestionKind;
  targetId: string | null;
  lang: SuggestionLang | null;
  proposedValue: string;
  proposedValueEn: string | null;
  status: SuggestionStatus;
  decisionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  approvedValue: string | null;
};

export type MemberSuggestionPage = {
  items: MemberSuggestionItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type SubmitterInfo = {
  id: number | null;
  displayName: string | null;
};

export type TargetSnapshot = {
  id: string;
  nameVi: string;
  nameEn: string;
  version: number;
};

export type AdminSuggestionItem = {
  id: number;
  kind: SuggestionKind;
  targetId: string | null;
  lang: SuggestionLang | null;
  proposedValue: string;
  proposedValueEn: string | null;
  baseValue: string | null;
  baseVersion: number | null;
  status: SuggestionStatus;
  decisionNote: string | null;
  approvedValue: string | null;
  resolvedAt: string | null;
  createdAt: string;
  duplicateOpenCount: number;
  submitter: SubmitterInfo | null;
};

export type AdminSuggestionPage = {
  items: AdminSuggestionItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type AdminSuggestionDetail = AdminSuggestionItem & {
  target: TargetSnapshot | null;
  stale: boolean;
};

export type DecisionResult = {
  id: number;
  status: SuggestionStatus;
  approvedValue: string | null;
  createdTargetId: string | null;
  resolvedAt: string;
};

export type CurrentDecisionInfo = {
  status: string;
  decisionNote: string | null;
  approvedValue: string | null;
  resolvedAt: string | null;
};

export class SuggestionAdminError extends AdminApiError {
  constructor(
    status: number,
    code: string,
    detail: string,
    readonly current: TargetSnapshot | null = null,
    readonly currentDecision: CurrentDecisionInfo | null = null,
    readonly errors: FieldError[] = [],
  ) {
    super(status, code, detail);
  }
}

export const codePointLength = (value: string): number => Array.from(value).length;

export function collapseWhitespaceNfc(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

function isDisallowedNameChar(ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return true;
  return (
    cp <= 0x1f ||
    (cp >= 0x7f && cp <= 0x9f) ||
    (cp >= 0xd800 && cp <= 0xdfff) ||
    /\p{Cf}/u.test(ch)
  );
}

export function hasDisallowedNameChars(value: string): boolean {
  return Array.from(value).some(isDisallowedNameChar);
}

export function validSuggestionName(
  value: string,
  maxCodePoints = MAX_SUGGESTION_NAME_LENGTH,
): { ok: true; collapsed: string } | { ok: false; reason: 'empty' | 'too_long' | 'invalid_chars' } {
  if (hasDisallowedNameChars(value)) {
    return { ok: false, reason: 'invalid_chars' };
  }
  const collapsed = collapseWhitespaceNfc(value);
  const len = codePointLength(collapsed);
  if (len === 0) return { ok: false, reason: 'empty' };
  if (len > maxCodePoints) return { ok: false, reason: 'too_long' };
  return { ok: true, collapsed };
}

export function validDecisionNote(value: string, required = false): boolean {
  const trimmed = value.trim();
  if (required && !trimmed) return false;
  if (codePointLength(trimmed) > MAX_SUGGESTION_NOTE_LENGTH) return false;
  return !Array.from(value).some((ch) => {
    const cp = ch.codePointAt(0);
    if (cp === undefined) return true;
    return (
      ch === '<' ||
      ch === '>' ||
      (cp < 32 && cp !== 9 && cp !== 10 && cp !== 13) ||
      (cp >= 127 && cp <= 159) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      /\p{Cf}/u.test(ch)
    );
  });
}

/** Đọc Retry-After dạng số giây hoặc HTTP-date tương thích lib/reports/client.ts. */
export function parseRetryAfterSecondsHeader(
  headerValue: string | null,
  nowMs = Date.now(),
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - nowMs) / 1000));
  }
  return undefined;
}

export function sanitizeIngredientPrefill(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = Array.from(raw)
    .filter((ch) => !isDisallowedNameChar(ch))
    .join('');
  const collapsed = collapseWhitespaceNfc(cleaned);
  return Array.from(collapsed).slice(0, MAX_SUGGESTION_NAME_LENGTH).join('');
}

export function buildSuggestIngredientHref(locale: Locale, rawQuery: string): string {
  const clean = sanitizeIngredientPrefill(rawQuery);
  return clean
    ? `/${locale}/suggestions?ingredient=${encodeURIComponent(clean)}`
    : `/${locale}/suggestions`;
}

export function formatSuggestionRelativeTime(
  iso: string,
  locale: Locale,
  nowMs: number | null,
): string {
  if (nowMs === null) return iso;
  const targetMs = Date.parse(iso);
  if (!Number.isFinite(targetMs)) return iso;
  const diffSeconds = Math.round((targetMs - nowMs) / 1000);
  const absSeconds = Math.abs(diffSeconds);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (absSeconds < 60) return rtf.format(0, 'minute');
  const diffMinutes = Math.round(diffSeconds / 60);
  if (Math.abs(diffMinutes) < 60) return rtf.format(diffMinutes, 'minute');
  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) return rtf.format(diffHours, 'hour');
  const diffDays = Math.round(diffHours / 24);
  return rtf.format(diffDays, 'day');
}

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isPositiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const isNonNegInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isIsoDate = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isNullableIsoDate = (v: unknown): v is string | null => v === null || isIsoDate(v);
const isKind = (v: unknown): v is SuggestionKind => SUGGESTION_KINDS.some((k) => k === v);
const isStatus = (v: unknown): v is SuggestionStatus => SUGGESTION_STATUSES.some((s) => s === v);
const isLang = (v: unknown): v is SuggestionLang => SUGGESTION_LANGS.some((l) => l === v);

export function isSuggestionReceipt(v: unknown): v is SuggestionReceipt {
  return isRecord(v) && isPositiveInt(v.id) && v.status === 'open' && isKind(v.kind);
}

export function isMemberSuggestionItem(v: unknown): v is MemberSuggestionItem {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    isKind(v.kind) &&
    isNullableString(v.targetId) &&
    (v.lang === null || isLang(v.lang)) &&
    typeof v.proposedValue === 'string' &&
    isNullableString(v.proposedValueEn) &&
    isStatus(v.status) &&
    isNullableString(v.decisionNote) &&
    isNullableIsoDate(v.resolvedAt) &&
    isIsoDate(v.createdAt) &&
    isNullableString(v.approvedValue)
  );
}

export function isMemberSuggestionPage(v: unknown): v is MemberSuggestionPage {
  return (
    isRecord(v) &&
    Array.isArray(v.items) &&
    v.items.every(isMemberSuggestionItem) &&
    isNullableString(v.nextCursor) &&
    typeof v.hasMore === 'boolean' &&
    (!v.hasMore || (typeof v.nextCursor === 'string' && v.nextCursor.length > 0))
  );
}

export function isTargetSnapshot(v: unknown): v is TargetSnapshot {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    v.id.length > 0 &&
    typeof v.nameVi === 'string' &&
    typeof v.nameEn === 'string' &&
    isNonNegInt(v.version)
  );
}

function isSubmitterInfo(v: unknown): v is SubmitterInfo {
  return (
    isRecord(v) &&
    (v.id === null || isPositiveInt(v.id)) &&
    isNullableString(v.displayName)
  );
}

export function isAdminSuggestionItem(v: unknown): v is AdminSuggestionItem {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    isKind(v.kind) &&
    isNullableString(v.targetId) &&
    (v.lang === null || isLang(v.lang)) &&
    typeof v.proposedValue === 'string' &&
    isNullableString(v.proposedValueEn) &&
    isNullableString(v.baseValue) &&
    (v.baseVersion === null || isNonNegInt(v.baseVersion)) &&
    isStatus(v.status) &&
    isNullableString(v.decisionNote) &&
    isNullableString(v.approvedValue) &&
    isNullableIsoDate(v.resolvedAt) &&
    isIsoDate(v.createdAt) &&
    isNonNegInt(v.duplicateOpenCount) &&
    (v.submitter === null || isSubmitterInfo(v.submitter))
  );
}

export function isAdminSuggestionPage(v: unknown): v is AdminSuggestionPage {
  return (
    isRecord(v) &&
    Array.isArray(v.items) &&
    v.items.every(isAdminSuggestionItem) &&
    isNullableString(v.nextCursor) &&
    typeof v.hasMore === 'boolean' &&
    (!v.hasMore || (typeof v.nextCursor === 'string' && v.nextCursor.length > 0))
  );
}

export function isAdminSuggestionDetail(v: unknown): v is AdminSuggestionDetail {
  if (!isRecord(v) || !isAdminSuggestionItem(v)) return false;
  const raw = v as Record<string, unknown>;
  return (raw.target === null || isTargetSnapshot(raw.target)) && typeof raw.stale === 'boolean';
}

export function isDecisionResult(v: unknown): v is DecisionResult {
  return (
    isRecord(v) &&
    isPositiveInt(v.id) &&
    isStatus(v.status) &&
    isNullableString(v.approvedValue) &&
    isNullableString(v.createdTargetId) &&
    isIsoDate(v.resolvedAt)
  );
}

async function memberSuggestionPost(
  path: string,
  body: unknown,
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<{ created: boolean; receipt: SuggestionReceipt }> {
  const csrf = await ensureCsrfHeader(locale, fetchImpl);
  const res = await fetchImpl(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json, application/problem+json',
      'Content-Type': 'application/json',
      [csrf.headerName]: csrf.token,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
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
  const receipt: unknown = await res.json().catch(() => null);
  if ((res.status !== 200 && res.status !== 201) || !isSuggestionReceipt(receipt)) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', 'INVALID_RESPONSE');
  }
  return { created: res.status === 201, receipt };
}

export async function submitNewIngredientSuggestion(
  input: { nameVi: string; nameEn: string },
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<{ created: boolean; receipt: SuggestionReceipt }> {
  return memberSuggestionPost(
    '/api/member/suggestions/ingredients',
    { nameVi: input.nameVi, nameEn: input.nameEn },
    locale,
    fetchImpl,
  );
}

export async function submitRenameSuggestion(
  input: {
    kind: 'rename_ingredient' | 'rename_unit';
    targetId: string;
    lang: SuggestionLang;
    value: string;
  },
  locale: Locale,
  fetchImpl: typeof fetch = fetch,
): Promise<{ created: boolean; receipt: SuggestionReceipt }> {
  const segment = input.kind === 'rename_ingredient' ? 'ingredients' : 'units';
  return memberSuggestionPost(
    `/api/member/suggestions/${segment}/${encodeURIComponent(input.targetId)}/rename`,
    { lang: input.lang, value: input.value },
    locale,
    fetchImpl,
  );
}

export async function listMySuggestions(
  options: { cursor?: string | null; size?: number; signal?: AbortSignal } = {},
  locale: Locale = 'vi',
  fetchImpl: typeof fetch = fetch,
): Promise<MemberSuggestionPage> {
  const params = new URLSearchParams({ size: String(options.size ?? 20) });
  if (options.cursor) params.set('cursor', options.cursor);
  const res = await fetchImpl(`/api/member/suggestions?${params.toString()}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { Accept: 'application/json, application/problem+json' },
    signal: options.signal,
  });
  if (!res.ok) {
    throw await parseMemberApiError(res, locale);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!isMemberSuggestionPage(data)) {
    throw new MemberApiError(502, 'INVALID_RESPONSE', 'INVALID_RESPONSE');
  }
  return data;
}

function parseFieldErrors(raw: unknown): FieldError[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is FieldError =>
      isRecord(item) &&
      typeof item.field === 'string' &&
      typeof item.code === 'string' &&
      typeof item.message === 'string',
  );
}

function parseCurrentDecision(raw: unknown): CurrentDecisionInfo | null {
  if (!isRecord(raw) || typeof raw.status !== 'string') return null;
  return {
    status: raw.status,
    decisionNote: isNullableString(raw.decisionNote) ? raw.decisionNote : null,
    approvedValue: isNullableString(raw.approvedValue) ? raw.approvedValue : null,
    resolvedAt: isNullableString(raw.resolvedAt) ? raw.resolvedAt : null,
  };
}

export async function suggestionAdminRequest<T>(
  path: string,
  guard: (v: unknown) => v is T,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<T> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
  };
  if (method === 'POST') {
    const token = readCsrfCookie();
    const csrf = token ? { headerName: 'X-XSRF-TOKEN', token } : await fetchFreshCsrfToken();
    headers[csrf.headerName] = csrf.token;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetchImpl(path, {
    method,
    cache: 'no-store',
    credentials: 'same-origin',
    headers,
    signal: options.signal,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (!res.ok) {
    const pd = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 401) notifyAdminSessionExpired();
    const code = typeof pd?.code === 'string' ? pd.code : 'REQUEST_FAILED';
    const detail =
      typeof pd?.detail === 'string' ? pd.detail : getAdminMessages().common.requestFailed;
    const current = isTargetSnapshot(pd?.current) ? pd.current : null;
    const currentDecision = parseCurrentDecision(pd?.currentDecision);
    throw new SuggestionAdminError(
      res.status,
      code,
      detail,
      current,
      currentDecision,
      parseFieldErrors(pd?.errors),
    );
  }
  const raw = await res.text();
  const data: unknown = raw ? JSON.parse(raw) : undefined;
  if (!guard(data)) {
    throw new SuggestionAdminError(502, 'INVALID_RESPONSE', 'Phản hồi máy chủ không hợp lệ.');
  }
  return data;
}

export async function listAdminSuggestions(options: {
  status: SuggestionStatus;
  kind?: SuggestionKind | '';
  cursor?: string | null;
  size?: number;
  signal?: AbortSignal;
}): Promise<AdminSuggestionPage> {
  const params = new URLSearchParams({
    status: options.status,
    size: String(options.size ?? 20),
  });
  if (options.kind) params.set('kind', options.kind);
  if (options.cursor) params.set('cursor', options.cursor);
  return suggestionAdminRequest(`/api/admin/suggestions?${params.toString()}`, isAdminSuggestionPage, {
    method: 'GET',
    signal: options.signal,
  });
}

export async function getAdminSuggestionDetail(
  id: string | number,
  signal?: AbortSignal,
): Promise<AdminSuggestionDetail> {
  return suggestionAdminRequest(
    `/api/admin/suggestions/${encodeURIComponent(String(id))}`,
    isAdminSuggestionDetail,
    { method: 'GET', signal },
  );
}

export async function decideAdminSuggestion(
  id: string | number,
  input: { decision: 'accept' | 'reject'; note?: string },
): Promise<DecisionResult> {
  const body =
    input.note && input.note.trim().length > 0
      ? { decision: input.decision, note: input.note }
      : { decision: input.decision };
  return suggestionAdminRequest(
    `/api/admin/suggestions/${encodeURIComponent(String(id))}/decision`,
    isDecisionResult,
    { method: 'POST', body },
  );
}

export async function markAdminSuggestionObsolete(
  id: string | number,
): Promise<DecisionResult> {
  return suggestionAdminRequest(
    `/api/admin/suggestions/${encodeURIComponent(String(id))}/obsolete`,
    isDecisionResult,
    { method: 'POST' },
  );
}
