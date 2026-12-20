import type { MetadataRoute } from 'next';
import { ApiError, apiGet } from '@/lib/api/client';
import { isLocale } from '@/lib/i18n';
import { isRecipeIdCandidate, isValidPublicRecipeDetail } from '@/lib/recipe/detail';
import { buildAbsoluteUrl, buildCanonicalRecipeUrl, buildHomeAlternates, getSiteUrl } from './siteUrl';

const DETAIL_CONCURRENCY = 5;

function parseRecipeIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new Error('INVALID_SITEMAP_IDS_PAYLOAD');
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('INVALID_SITEMAP_IDS_ENTRY');
    }
    const id = (item as { id?: unknown }).id;
    if (!isRecipeIdCandidate(id)) {
      throw new Error('INVALID_SITEMAP_RECIPE_ID');
    }
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

function isValidIsoTimestamp(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.trim().length > 0 && !Number.isNaN(Date.parse(raw));
}

async function fetchValidatedRecipeEntry(
  id: string,
  siteUrl: string,
): Promise<MetadataRoute.Sitemap[number] | null> {
  try {
    const detail = await apiGet<unknown>(`/api/public/recipes/${encodeURIComponent(id)}`);
    if (
      !isValidPublicRecipeDetail(detail) ||
      !isLocale(detail.language) ||
      !isValidIsoTimestamp(detail.updatedAt)
    ) {
      throw new Error(`INVALID_SITEMAP_RECIPE_DETAIL:${id}`);
    }
    return {
      url: buildCanonicalRecipeUrl(detail, siteUrl),
      lastModified: new Date(detail.updatedAt),
    };
  } catch (err) {
    // Chỉ bỏ qua 404 khi món bị rút/xóa giữa lúc gọi /ids và /{id}; mọi lỗi upstream khác phải trả 5xx.
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runNext() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runNext());
  await Promise.all(workers);
  return results;
}

export async function buildSitemapEntries(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl();
  const homeLanguages = buildHomeAlternates(siteUrl);

  const rawIds = await apiGet<unknown>('/api/public/recipes/ids');
  const ids = parseRecipeIds(rawIds);

  const recipeResults = await mapWithConcurrency(ids, DETAIL_CONCURRENCY, (id) =>
    fetchValidatedRecipeEntry(id, siteUrl),
  );

  return [
    {
      url: buildAbsoluteUrl('/vi', siteUrl),
      alternates: { languages: homeLanguages },
    },
    {
      url: buildAbsoluteUrl('/en', siteUrl),
      alternates: { languages: homeLanguages },
    },
    ...recipeResults.filter((entry): entry is MetadataRoute.Sitemap[number] => entry !== null),
  ];
}
