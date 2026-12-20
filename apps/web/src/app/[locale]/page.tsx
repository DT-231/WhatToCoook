import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { KitchenPicker } from '@/components/kitchen/KitchenPicker';
import { apiGet, apiPost } from '@/lib/api/client';
import { getMessages, isLocale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import {
  isValidMatchResponse,
  isValidPublicCatalog,
  parseHomeSearchQuery,
  type MatchResponse,
  type MatchedRecipe,
  type RawSearchParams,
} from '@/lib/results/match';
import { buildAbsoluteUrl, buildHomeAlternates, getSiteUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) {
    const m = getMessages('vi');
    return {
      title: `${m.msg.m04} · ${m.app.name}`,
      description: m.msg.m04,
      robots: { index: false, follow: false },
    };
  }
  const siteUrl = getSiteUrl();
  return {
    alternates: {
      canonical: buildAbsoluteUrl(`/${locale}`, siteUrl),
      languages: buildHomeAlternates(siteUrl),
    },
  };
}

async function loadPublicCatalog(): Promise<PublicCatalog | null> {
  try {
    const data = await apiGet<PublicCatalog>('/api/public/catalog');
    return isValidPublicCatalog(data) ? data : null;
  } catch {
    return null;
  }
}

async function loadSuggestedRecipes(): Promise<MatchedRecipe[]> {
  try {
    const data = await apiPost<MatchResponse>('/api/public/recipes/match', { available: [] });
    return isValidMatchResponse(data, false) ? data.results : [];
  } catch {
    return [];
  }
}

export default async function Home({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<RawSearchParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const rawSearch = (await searchParams) ?? {};
  const [catalog, suggestions] = await Promise.all([loadPublicCatalog(), loadSuggestedRecipes()]);
  const parsed = parseHomeSearchQuery(rawSearch, catalog);
  return (
    <KitchenPicker
      key={`${parsed.mode}::${parsed.useKitchen}::${parsed.query}::${parsed.draftQuery ?? ''}::${parsed.cuisineId ?? ''}`}
      locale={locale}
      m={m}
      catalog={catalog}
      suggestions={suggestions}
      initialMode={parsed.mode}
      initialQuery={parsed.query}
      initialDraft={parsed.draftQuery}
      initialUseKitchen={parsed.useKitchen}
      initialCuisineId={parsed.cuisineId}
    />
  );
}
