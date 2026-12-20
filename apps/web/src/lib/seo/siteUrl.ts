import { buildCanonicalRecipePath, type PublicRecipeDetail } from '@/lib/recipe/detail';

export const DEFAULT_SITE_URL = 'http://localhost:3000';

/** Chuẩn hóa NEXT_PUBLIC_SITE_URL thành origin http(s) hợp lệ để dựng canonical/hreflang/sitemap tuyệt đối. */
export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_SITE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function buildAbsoluteUrl(path: string, siteUrl: string = getSiteUrl()): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return new URL(normalizedPath, siteUrl).toString();
}

export function buildHomeAlternates(siteUrl: string = getSiteUrl()): {
  vi: string;
  en: string;
  'x-default': string;
} {
  const vi = buildAbsoluteUrl('/vi', siteUrl);
  const en = buildAbsoluteUrl('/en', siteUrl);
  return {
    vi,
    en,
    'x-default': vi,
  };
}

export function buildCanonicalRecipeUrl(
  recipe: Pick<PublicRecipeDetail, 'id' | 'language'>,
  siteUrl: string = getSiteUrl(),
): string {
  return buildAbsoluteUrl(buildCanonicalRecipePath(recipe), siteUrl);
}
