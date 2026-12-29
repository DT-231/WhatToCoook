import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SuggestionsClient } from '@/components/suggestions/SuggestionsClient';
import { getMessages, isLocale } from '@/lib/i18n';
import { getServerMemberSession } from '@/lib/member/serverAuth';
import { loadPublicCatalogSafe, MemberGateFallback } from '@/lib/posts/serverGate';
import type { RawSearchParams } from '@/lib/results/match';
import { sanitizeIngredientPrefill } from '@/lib/suggestions/client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.catalogSuggestions.metaTitle} · ${m.app.name}`,
    description: m.catalogSuggestions.metaDescription,
    robots: { index: false, follow: false },
  };
}

export default async function SuggestionsPage({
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
  const rawIngredient = Array.isArray(rawSearch.ingredient)
    ? rawSearch.ingredient[0]
    : rawSearch.ingredient;
  const rawTab = Array.isArray(rawSearch.tab) ? rawSearch.tab[0] : rawSearch.tab;
  const initialListTab = rawTab === 'quantity' ? 'quantity' : 'catalog';
  const initialIngredientName = sanitizeIngredientPrefill(rawIngredient);

  const [session, catalog] = await Promise.all([
    getServerMemberSession(),
    loadPublicCatalogSafe(),
  ]);

  if (session.status === 'forbidden' || session.status === 'error') {
    return (
      <MemberGateFallback
        kind={session.status}
        locale={locale}
        m={m}
        retryHref={`/${locale}/suggestions`}
      />
    );
  }

  return (
    <SuggestionsClient
      locale={locale}
      m={m}
      member={session.status === 'authenticated' ? session.member : null}
      catalog={catalog}
      initialIngredientName={initialIngredientName}
      initialListTab={initialListTab}
    />
  );
}
