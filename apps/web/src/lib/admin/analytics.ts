import type { CatalogRef } from '@/lib/kitchen/catalog';
import { AdminApiError, adminFetch } from './clientAuth';
import { ADMIN_DASHBOARD_ERROR_MESSAGE, ADMIN_DASHBOARD_TIMEZONE } from './dashboard';
import type { AdminRecipeStatus } from './recipes';

export type DailyViewBucket = {
  date: string;
  periodStartUtc: string;
  views: number;
};

export type TopRecipeViews = {
  id: string;
  title: string;
  status: AdminRecipeStatus;
  cuisine: CatalogRef;
  views: number | null;
  measurementStatus: 'ok' | 'unmeasured';
};

export type AnalyticsOverview = {
  generatedAt: string;
  timezone: string;
  from: string;
  to: string;
  rangeStartUtc: string;
  rangeEndUtcExclusive: string;
  measurementStatus: 'ok' | 'unmeasured';
  totalViews: number | null;
  daily: DailyViewBucket[];
  topRecipes: TopRecipeViews[];
};

export type RecipeAnalyticsDetail = {
  generatedAt: string;
  timezone: string;
  from: string;
  to: string;
  rangeStartUtc: string;
  rangeEndUtcExclusive: string;
  recipe: {
    id: string;
    title: string;
    status: AdminRecipeStatus;
    cuisine: CatalogRef;
    updatedAt: string;
  };
  measurementStatus: 'ok' | 'unmeasured';
  totalViews: number | null;
  daily: DailyViewBucket[];
};

const VALID_STATUSES = new Set<AdminRecipeStatus>([
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'withdrawn',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isIsoDate(v: unknown): v is string {
  return typeof v === 'string' && ISO_DATE_RE.test(v);
}

function isIsoInstant(v: unknown): v is string {
  return typeof v === 'string' && !Number.isNaN(Date.parse(v));
}

function isLocalizedRef(value: unknown): value is CatalogRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Partial<CatalogRef>;
  if (typeof ref.id !== 'string' || !ref.id) return false;
  if (!ref.name || typeof ref.name !== 'object' || Array.isArray(ref.name)) return false;
  const name = ref.name as { vi?: unknown; en?: unknown };
  return typeof name.vi === 'string' && typeof name.en === 'string';
}

function parseDailyBuckets(raw: unknown): DailyViewBucket[] | null {
  if (!Array.isArray(raw)) return null;
  const out: DailyViewBucket[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const row = item as Partial<DailyViewBucket>;
    if (!isIsoDate(row.date) || !isIsoInstant(row.periodStartUtc) || !isNonNegativeInt(row.views)) {
      return null;
    }
    out.push({
      date: row.date,
      periodStartUtc: row.periodStartUtc,
      views: row.views,
    });
  }
  return out;
}

export function parseAnalyticsOverview(raw: unknown): AnalyticsOverview | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    !isIsoInstant(obj.generatedAt) ||
    typeof obj.timezone !== 'string' ||
    !obj.timezone ||
    !isIsoDate(obj.from) ||
    !isIsoDate(obj.to) ||
    !isIsoInstant(obj.rangeStartUtc) ||
    !isIsoInstant(obj.rangeEndUtcExclusive)
  ) {
    return null;
  }
  if (obj.measurementStatus !== 'ok' && obj.measurementStatus !== 'unmeasured') return null;

  const totalViews =
    obj.measurementStatus === 'unmeasured'
      ? null
      : isNonNegativeInt(obj.totalViews)
        ? obj.totalViews
        : null;
  if (obj.measurementStatus === 'ok' && totalViews === null) return null;

  const daily = parseDailyBuckets(obj.daily);
  if (!daily || !Array.isArray(obj.topRecipes)) return null;

  const topRecipes: TopRecipeViews[] = [];
  for (const row of obj.topRecipes) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const r = row as Record<string, unknown>;
    if (
      typeof r.id !== 'string' ||
      !r.id ||
      typeof r.title !== 'string' ||
      typeof r.status !== 'string' ||
      !VALID_STATUSES.has(r.status as AdminRecipeStatus) ||
      !isLocalizedRef(r.cuisine) ||
      (r.measurementStatus !== 'ok' && r.measurementStatus !== 'unmeasured')
    ) {
      return null;
    }
    const views =
      r.measurementStatus === 'unmeasured'
        ? null
        : isNonNegativeInt(r.views)
          ? r.views
          : null;
    if (r.measurementStatus === 'ok' && views === null) return null;

    topRecipes.push({
      id: r.id,
      title: r.title,
      status: r.status as AdminRecipeStatus,
      cuisine: r.cuisine,
      views,
      measurementStatus: r.measurementStatus,
    });
  }

  return {
    generatedAt: obj.generatedAt,
    timezone: obj.timezone,
    from: obj.from,
    to: obj.to,
    rangeStartUtc: obj.rangeStartUtc,
    rangeEndUtcExclusive: obj.rangeEndUtcExclusive,
    measurementStatus: obj.measurementStatus,
    totalViews,
    daily,
    topRecipes,
  };
}

export function parseRecipeAnalyticsDetail(raw: unknown): RecipeAnalyticsDetail | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    !isIsoInstant(obj.generatedAt) ||
    typeof obj.timezone !== 'string' ||
    !obj.timezone ||
    !isIsoDate(obj.from) ||
    !isIsoDate(obj.to) ||
    !isIsoInstant(obj.rangeStartUtc) ||
    !isIsoInstant(obj.rangeEndUtcExclusive) ||
    !obj.recipe ||
    typeof obj.recipe !== 'object' ||
    Array.isArray(obj.recipe)
  ) {
    return null;
  }
  const rec = obj.recipe as Record<string, unknown>;
  if (
    typeof rec.id !== 'string' ||
    !rec.id ||
    typeof rec.title !== 'string' ||
    typeof rec.status !== 'string' ||
    !VALID_STATUSES.has(rec.status as AdminRecipeStatus) ||
    !isLocalizedRef(rec.cuisine) ||
    !isIsoInstant(rec.updatedAt)
  ) {
    return null;
  }
  if (obj.measurementStatus !== 'ok' && obj.measurementStatus !== 'unmeasured') return null;

  const totalViews =
    obj.measurementStatus === 'unmeasured'
      ? null
      : isNonNegativeInt(obj.totalViews)
        ? obj.totalViews
        : null;
  if (obj.measurementStatus === 'ok' && totalViews === null) return null;

  const daily = parseDailyBuckets(obj.daily);
  if (!daily) return null;

  return {
    generatedAt: obj.generatedAt,
    timezone: obj.timezone,
    from: obj.from,
    to: obj.to,
    rangeStartUtc: obj.rangeStartUtc,
    rangeEndUtcExclusive: obj.rangeEndUtcExclusive,
    recipe: {
      id: rec.id,
      title: rec.title,
      status: rec.status as AdminRecipeStatus,
      cuisine: rec.cuisine,
      updatedAt: rec.updatedAt,
    },
    measurementStatus: obj.measurementStatus,
    totalViews,
    daily,
  };
}

export function buildAnalyticsQuery(params?: { from?: string; to?: string; limit?: number }): string {
  const qs = new URLSearchParams();
  if (params?.from) qs.set('from', params.from);
  if (params?.to) qs.set('to', params.to);
  if (typeof params?.limit === 'number') qs.set('limit', String(params.limit));
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

export async function fetchAdminAnalyticsOverview(
  params?: { from?: string; to?: string; limit?: number },
  fetchImpl?: typeof fetch,
): Promise<AnalyticsOverview> {
  const raw = await adminFetch<unknown>(
    `/api/admin/analytics/recipes${buildAnalyticsQuery(params)}`,
    { fetchImpl },
  );
  const parsed = parseAnalyticsOverview(raw);
  if (!parsed) {
    throw new AdminApiError(502, 'INVALID_ANALYTICS_PAYLOAD', ADMIN_DASHBOARD_ERROR_MESSAGE);
  }
  return parsed;
}

export async function fetchAdminRecipeAnalytics(
  id: string,
  params?: { from?: string; to?: string },
  fetchImpl?: typeof fetch,
): Promise<RecipeAnalyticsDetail> {
  const raw = await adminFetch<unknown>(
    `/api/admin/analytics/recipes/${encodeURIComponent(id)}${buildAnalyticsQuery(params)}`,
    { fetchImpl },
  );
  const parsed = parseRecipeAnalyticsDetail(raw);
  if (!parsed) {
    throw new AdminApiError(502, 'INVALID_ANALYTICS_PAYLOAD', ADMIN_DASHBOARD_ERROR_MESSAGE);
  }
  return parsed;
}

const vnDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ADMIN_DASHBOARD_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getVnTodayDateString(now: Date = new Date()): string {
  return vnDateFormatter.format(now);
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  if (!ISO_DATE_RE.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yyyy = String(utc.getUTCFullYear()).padStart(4, '0');
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function formatShortVnDate(dateStr: string): string {
  if (!ISO_DATE_RE.test(dateStr)) return dateStr;
  const [, mm, dd] = dateStr.split('-');
  return `${dd}/${mm}`;
}

export function formatFullVnDate(dateStr: string): string {
  if (!ISO_DATE_RE.test(dateStr)) return dateStr;
  const [yyyy, mm, dd] = dateStr.split('-');
  return `${dd}/${mm}/${yyyy}`;
}
