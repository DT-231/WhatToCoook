import type { Locale } from '@/lib/i18n';

export const POLICY_TYPES = ['terms', 'privacy'] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];
export type PolicyVersionStatus = 'draft' | 'published' | 'superseded';

export type PublicPolicySummary = {
  type: PolicyType;
  title: string;
  versionNumber: number;
  effectiveFrom: string;
};

export type PublicPolicyDetail = {
  type: PolicyType;
  locale: 'vi';
  title: string;
  bodyMarkdown: string;
  versionNumber: number;
  effectiveFrom: string;
};

export type AdminPolicyPublishedSummary = {
  id: number;
  title: string;
  versionNumber: number;
  effectiveFrom: string;
  publishedBy: string;
  publishedAt: string;
};

export type AdminPolicyDraftSummary = {
  id: number;
  title: string;
  updatedAt: string;
  createdBy: string;
};

export type AdminPolicySummary = {
  type: PolicyType;
  pageVersion: number;
  published: AdminPolicyPublishedSummary | null;
  draft: AdminPolicyDraftSummary | null;
};

export type AdminPolicyVersion = {
  id: number;
  type: PolicyType;
  locale: 'vi';
  title: string;
  bodyMarkdown: string;
  changeSummary: string | null;
  status: PolicyVersionStatus;
  versionNumber: number | null;
  effectiveFrom: string | null;
  createdBy: string;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type AdminPolicyDetail = {
  type: PolicyType;
  locale: 'vi';
  pageVersion: number;
  published: AdminPolicyVersion | null;
  draft: AdminPolicyVersion | null;
};

export type AdminPolicyHistoryResponse = {
  items: AdminPolicyVersion[];
  total: number;
};

export type PolicyUpsertPayload = {
  version: number;
  title: string;
  bodyMarkdown: string;
  changeSummary: string | null;
};

export function isPolicyType(value: unknown): value is PolicyType {
  return value === 'terms' || value === 'privacy';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function isValidPublicPolicySummary(raw: unknown): raw is PublicPolicySummary {
  if (!isObject(raw)) return false;
  return (
    isPolicyType(raw.type) &&
    isNonEmptyString(raw.title) &&
    isPositiveInt(raw.versionNumber) &&
    isNonEmptyString(raw.effectiveFrom)
  );
}

export function isValidPublicPolicyList(raw: unknown): raw is { items: PublicPolicySummary[] } {
  if (!isObject(raw) || !Array.isArray(raw.items)) return false;
  return raw.items.every(isValidPublicPolicySummary);
}

export function isValidPublicPolicyDetail(raw: unknown): raw is PublicPolicyDetail {
  if (!isObject(raw)) return false;
  return (
    isPolicyType(raw.type) &&
    raw.locale === 'vi' &&
    isNonEmptyString(raw.title) &&
    isNonEmptyString(raw.bodyMarkdown) &&
    isPositiveInt(raw.versionNumber) &&
    isNonEmptyString(raw.effectiveFrom)
  );
}

function isValidAdminPublishedSummary(raw: unknown): raw is AdminPolicyPublishedSummary {
  if (!isObject(raw)) return false;
  return (
    isPositiveInt(raw.id) &&
    isNonEmptyString(raw.title) &&
    isPositiveInt(raw.versionNumber) &&
    isNonEmptyString(raw.effectiveFrom) &&
    isNonEmptyString(raw.publishedBy) &&
    isNonEmptyString(raw.publishedAt)
  );
}

function isValidAdminDraftSummary(raw: unknown): raw is AdminPolicyDraftSummary {
  if (!isObject(raw)) return false;
  return (
    isPositiveInt(raw.id) &&
    isNonEmptyString(raw.title) &&
    isNonEmptyString(raw.updatedAt) &&
    isNonEmptyString(raw.createdBy)
  );
}

export function isValidAdminPolicySummary(raw: unknown): raw is AdminPolicySummary {
  if (!isObject(raw)) return false;
  return (
    isPolicyType(raw.type) &&
    isNonNegativeInt(raw.pageVersion) &&
    (raw.published === null || isValidAdminPublishedSummary(raw.published)) &&
    (raw.draft === null || isValidAdminDraftSummary(raw.draft))
  );
}

export function isValidAdminPolicyList(raw: unknown): raw is { items: AdminPolicySummary[] } {
  if (!isObject(raw) || !Array.isArray(raw.items)) return false;
  return raw.items.every(isValidAdminPolicySummary);
}

export function isValidAdminPolicyVersion(raw: unknown): raw is AdminPolicyVersion {
  if (!isObject(raw)) return false;
  const statusOk = raw.status === 'draft' || raw.status === 'published' || raw.status === 'superseded';
  return (
    isPositiveInt(raw.id) &&
    isPolicyType(raw.type) &&
    raw.locale === 'vi' &&
    isNonEmptyString(raw.title) &&
    isNonEmptyString(raw.bodyMarkdown) &&
    isNullableString(raw.changeSummary) &&
    statusOk &&
    (raw.versionNumber === null || isPositiveInt(raw.versionNumber)) &&
    isNullableString(raw.effectiveFrom) &&
    isNonEmptyString(raw.createdBy) &&
    isNullableString(raw.publishedBy) &&
    isNullableString(raw.publishedAt) &&
    isNonEmptyString(raw.createdAt) &&
    isNonEmptyString(raw.updatedAt) &&
    isNonNegativeInt(raw.version)
  );
}

export function isValidAdminPolicyDetail(raw: unknown): raw is AdminPolicyDetail {
  if (!isObject(raw)) return false;
  return (
    isPolicyType(raw.type) &&
    raw.locale === 'vi' &&
    isNonNegativeInt(raw.pageVersion) &&
    (raw.published === null || isValidAdminPolicyVersion(raw.published)) &&
    (raw.draft === null || isValidAdminPolicyVersion(raw.draft))
  );
}

export function isValidAdminPolicyHistory(raw: unknown): raw is AdminPolicyHistoryResponse {
  if (!isObject(raw) || !Array.isArray(raw.items) || !isNonNegativeInt(raw.total)) return false;
  return raw.items.every(isValidAdminPolicyVersion);
}

const POLICY_TIMEZONE = 'Asia/Ho_Chi_Minh';

export function formatPolicyDate(iso: string | null | undefined, locale: Locale = 'vi'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'vi-VN', {
    timeZone: POLICY_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatPolicyDateTime(iso: string | null | undefined, locale: Locale = 'vi'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'vi-VN', {
    timeZone: POLICY_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('hour')}:${get('minute')} · ${get('day')}/${get('month')}/${get('year')}`;
}
