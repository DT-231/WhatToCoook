import { getAdminMessages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import { AdminApiError, adminFetch } from './clientAuth';
import type { AdminRecipeStatus } from './recipes';

export const ADMIN_DASHBOARD_ERROR_MESSAGE = getAdminMessages().dashboard.errorMessage;
export const ADMIN_DASHBOARD_UNAVAILABLE_LABEL = getAdminMessages().dashboard.unavailableLabel;
export const ADMIN_DASHBOARD_TIMEZONE = 'Asia/Ho_Chi_Minh';

export type DashboardBlock<T> =
  | { status: 'ok'; data: T }
  | { status: 'error'; data: null };

export type RecipeStatusCounts = {
  draft: number;
  pendingReview: number;
  approved: number;
  rejected: number;
  withdrawn: number;
  total: number;
  pendingCount: number;
};

export type CatalogCounts = {
  ingredients: number;
  units: number;
  cuisines: number;
};

export type RecentRecipeEdit = {
  id: string;
  title: string;
  status: AdminRecipeStatus;
  cuisine: CatalogRef;
  updatedAt: string;
};

export type DashboardTopRecipe = {
  id: string;
  title: string;
  status: AdminRecipeStatus;
  views: number;
};

export type DashboardViewsBlock = {
  status: 'unavailable' | 'ok' | 'error';
  windowDays: number;
  timezone: string;
  rangeStartUtc?: string | null;
  rangeEndUtcExclusive?: string | null;
  totalViews?: number | null;
  topRecipes?: DashboardTopRecipe[];
};

export type AdminDashboardResponse = {
  generatedAt: string;
  timezone: string;
  recipes: DashboardBlock<RecipeStatusCounts>;
  catalog: DashboardBlock<CatalogCounts>;
  recentEdits: DashboardBlock<RecentRecipeEdit[]>;
  views: DashboardViewsBlock;
};

const VALID_RECIPE_STATUSES = new Set<AdminRecipeStatus>([
  'draft',
  'pending_review',
  'approved',
  'rejected',
  'withdrawn',
]);

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isLocalizedRef(value: unknown): value is CatalogRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Partial<CatalogRef>;
  if (typeof ref.id !== 'string' || !ref.id) return false;
  if (!ref.name || typeof ref.name !== 'object' || Array.isArray(ref.name)) return false;
  const name = ref.name as { vi?: unknown; en?: unknown };
  return typeof name.vi === 'string' && typeof name.en === 'string';
}

function parseRecipesBlock(raw: unknown): DashboardBlock<RecipeStatusCounts> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'error', data: null };
  }
  const block = raw as { status?: unknown; data?: unknown };
  if (block.status !== 'ok' || !block.data || typeof block.data !== 'object' || Array.isArray(block.data)) {
    return { status: 'error', data: null };
  }
  const d = block.data as Partial<RecipeStatusCounts>;
  if (
    !isNonNegativeInteger(d.draft) ||
    !isNonNegativeInteger(d.pendingReview) ||
    !isNonNegativeInteger(d.approved) ||
    !isNonNegativeInteger(d.rejected) ||
    !isNonNegativeInteger(d.withdrawn) ||
    !isNonNegativeInteger(d.total) ||
    !isNonNegativeInteger(d.pendingCount)
  ) {
    return { status: 'error', data: null };
  }
  return {
    status: 'ok',
    data: {
      draft: d.draft,
      pendingReview: d.pendingReview,
      approved: d.approved,
      rejected: d.rejected,
      withdrawn: d.withdrawn,
      total: d.total,
      pendingCount: d.pendingCount,
    },
  };
}

function parseCatalogBlock(raw: unknown): DashboardBlock<CatalogCounts> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'error', data: null };
  }
  const block = raw as { status?: unknown; data?: unknown };
  if (block.status !== 'ok' || !block.data || typeof block.data !== 'object' || Array.isArray(block.data)) {
    return { status: 'error', data: null };
  }
  const d = block.data as Partial<CatalogCounts>;
  if (
    !isNonNegativeInteger(d.ingredients) ||
    !isNonNegativeInteger(d.units) ||
    !isNonNegativeInteger(d.cuisines)
  ) {
    return { status: 'error', data: null };
  }
  return {
    status: 'ok',
    data: {
      ingredients: d.ingredients,
      units: d.units,
      cuisines: d.cuisines,
    },
  };
}

function parseRecentEditsBlock(raw: unknown): DashboardBlock<RecentRecipeEdit[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'error', data: null };
  }
  const block = raw as { status?: unknown; data?: unknown };
  if (block.status !== 'ok' || !Array.isArray(block.data)) {
    return { status: 'error', data: null };
  }
  const items: RecentRecipeEdit[] = [];
  for (const row of block.data) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      return { status: 'error', data: null };
    }
    const r = row as Partial<RecentRecipeEdit>;
    if (
      typeof r.id !== 'string' ||
      !r.id ||
      typeof r.title !== 'string' ||
      typeof r.status !== 'string' ||
      !VALID_RECIPE_STATUSES.has(r.status as AdminRecipeStatus) ||
      !isLocalizedRef(r.cuisine) ||
      typeof r.updatedAt !== 'string' ||
      Number.isNaN(Date.parse(r.updatedAt))
    ) {
      return { status: 'error', data: null };
    }
    items.push({
      id: r.id,
      title: r.title,
      status: r.status as AdminRecipeStatus,
      cuisine: r.cuisine,
      updatedAt: r.updatedAt,
    });
  }
  return { status: 'ok', data: items };
}

function parseViewsBlock(raw: unknown): DashboardViewsBlock {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 'unavailable', windowDays: 7, timezone: ADMIN_DASHBOARD_TIMEZONE };
  }
  const v = raw as Partial<DashboardViewsBlock> & { topRecipes?: unknown };
  const windowDays = isNonNegativeInteger(v.windowDays) && v.windowDays > 0 ? v.windowDays : 7;
  const timezone =
    typeof v.timezone === 'string' && v.timezone ? v.timezone : ADMIN_DASHBOARD_TIMEZONE;

  if (v.status === 'error') {
    return { status: 'error', windowDays, timezone };
  }
  if (v.status !== 'ok') {
    return { status: 'unavailable', windowDays, timezone };
  }
  if (!isNonNegativeInteger(v.totalViews)) {
    return { status: 'error', windowDays, timezone };
  }
  const topRecipes: DashboardTopRecipe[] = [];
  if (Array.isArray(v.topRecipes)) {
    for (const row of v.topRecipes) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return { status: 'error', windowDays, timezone };
      }
      const r = row as Partial<DashboardTopRecipe>;
      if (
        typeof r.id !== 'string' ||
        !r.id ||
        typeof r.title !== 'string' ||
        typeof r.status !== 'string' ||
        !VALID_RECIPE_STATUSES.has(r.status as AdminRecipeStatus) ||
        !isNonNegativeInteger(r.views)
      ) {
        return { status: 'error', windowDays, timezone };
      }
      topRecipes.push({
        id: r.id,
        title: r.title,
        status: r.status as AdminRecipeStatus,
        views: r.views,
      });
    }
  }
  return {
    status: 'ok',
    windowDays,
    timezone,
    rangeStartUtc: typeof v.rangeStartUtc === 'string' ? v.rangeStartUtc : null,
    rangeEndUtcExclusive: typeof v.rangeEndUtcExclusive === 'string' ? v.rangeEndUtcExclusive : null,
    totalViews: v.totalViews,
    topRecipes,
  };
}

export function parseAdminDashboardResponse(raw: unknown): AdminDashboardResponse | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.generatedAt !== 'string' || Number.isNaN(Date.parse(obj.generatedAt))) {
    return null;
  }
  return {
    generatedAt: obj.generatedAt,
    timezone:
      typeof obj.timezone === 'string' && obj.timezone ? obj.timezone : ADMIN_DASHBOARD_TIMEZONE,
    recipes: parseRecipesBlock(obj.recipes),
    catalog: parseCatalogBlock(obj.catalog),
    recentEdits: parseRecentEditsBlock(obj.recentEdits),
    views: parseViewsBlock(obj.views),
  };
}

export async function fetchAdminDashboard(
  fetchImpl?: typeof fetch,
): Promise<AdminDashboardResponse> {
  const raw = await adminFetch<unknown>('/api/admin/dashboard', { fetchImpl });
  const parsed = parseAdminDashboardResponse(raw);
  if (!parsed) {
    throw new AdminApiError(502, 'INVALID_DASHBOARD_PAYLOAD', ADMIN_DASHBOARD_ERROR_MESSAGE);
  }
  return parsed;
}

const vnDashboardTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: ADMIN_DASHBOARD_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatDashboardGeneratedAt(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = Object.fromEntries(
    vnDashboardTimeFormatter.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.hour}:${parts.minute}:${parts.second} · ${parts.day}/${parts.month}/${parts.year}`;
}

const vnNumberFormatter = new Intl.NumberFormat('vi-VN');

export function formatDashboardCount(value: number): string {
  return vnNumberFormatter.format(value);
}
