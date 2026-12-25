import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CommunityFeedClient } from '@/components/community/CommunityFeedClient';
import { loadPublicFeedFirstPage } from '@/lib/community/serverApi';
import { getMessages, isLocale, type Locale } from '@/lib/i18n';
import { buildAbsoluteUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ tab?: string | string[] }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale: Locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  if (!isLocale(rawLocale)) {
    return {
      title: `${m.msg.m04} · ${m.app.name}`,
      description: m.msg.m04,
      robots: { index: false, follow: false },
    };
  }

  const sp = (await searchParams) ?? {};
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const canonicalUrl = buildAbsoluteUrl(`/${locale}/community`);
  const title = `${m.community.metaTitle} · ${m.app.name}`;
  const description = m.community.metaDescription;

  if (rawTab === 'following') {
    return {
      title,
      description,
      alternates: { canonical: canonicalUrl },
      robots: { index: false, follow: false },
    };
  }

  return {
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonicalUrl,
      siteName: m.app.name,
      locale: locale === 'vi' ? 'vi_VN' : 'en_US',
    },
  };
}

export default async function CommunityPage({ params, searchParams }: PageProps) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);

  const sp = (await searchParams) ?? {};
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const initialTab = rawTab === 'following' ? 'following' : 'explore';

  const feedResult = await loadPublicFeedFirstPage();

  return (
    <CommunityFeedClient
      locale={locale}
      m={m}
      initialTab={initialTab}
      initialExplore={feedResult.kind === 'ok' ? feedResult.page : null}
      initialExploreError={feedResult.kind === 'error'}
    />
  );
}
