import { notFound } from 'next/navigation';
import { KitchenPicker } from '@/components/kitchen/KitchenPicker';
import { apiGet } from '@/lib/api/client';
import { getMessages, isLocale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { parseHomeSearchQuery, type RawSearchParams } from '@/lib/results/match';

export const dynamic = 'force-dynamic';

async function loadPublicCatalog(): Promise<PublicCatalog | null> {
  try {
    const data = await apiGet<PublicCatalog>('/api/public/catalog');
    return Array.isArray(data?.ingredients) ? data : null;
  } catch {
    return null;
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
  const catalog = await loadPublicCatalog();
  const parsed = parseHomeSearchQuery(rawSearch, catalog);
  return (
    <KitchenPicker
      key={`${parsed.mode}::${parsed.useKitchen}::${parsed.query}::${parsed.draftQuery ?? ''}::${parsed.cuisineId ?? ''}`}
      locale={locale}
      m={m}
      catalog={catalog}
      initialMode={parsed.mode}
      initialQuery={parsed.query}
      initialDraft={parsed.draftQuery}
      initialUseKitchen={parsed.useKitchen}
      initialCuisineId={parsed.cuisineId}
    />
  );
}
