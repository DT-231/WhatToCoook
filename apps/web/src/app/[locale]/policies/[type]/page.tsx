import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { PolicyArticle } from '@/components/policy/PolicyArticle';
import { formatMessage, getMessages, isLocale, type Locale } from '@/lib/i18n';
import { loadPublishedPoliciesSafe, loadPublishedPolicyDetail } from '@/lib/policy/serverApi';
import { formatPolicyDate, isPolicyType } from '@/lib/policy/types';
import { buildAbsoluteUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; type: string }>;
};

const loadPolicyDetailCached = cache((type: string) => loadPublishedPolicyDetail(type));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale: rawLocale, type } = await params;
  const locale: Locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  if (!isLocale(rawLocale) || !isPolicyType(type)) {
    return {
      title: `${m.msg.m04} · ${m.app.name}`,
      description: m.msg.m04,
      robots: { index: false, follow: false },
    };
  }

  try {
    const lookup = await loadPolicyDetailCached(type);
    if (lookup.kind === 'not_found') {
      return {
        title: `${m.msg.m04} · ${m.app.name}`,
        description: m.msg.m04,
        robots: { index: false, follow: false },
      };
    }

    const { policy } = lookup;
    const effectiveDate = formatPolicyDate(policy.effectiveFrom, locale);
    const canonicalUrl = buildAbsoluteUrl(`/vi/policies/${policy.type}`);
    const description = formatMessage(m.policies.metaDescription, {
      title: policy.title,
      version: policy.versionNumber,
      date: effectiveDate,
    });

    return {
      title: `${policy.title} · ${m.app.name}`,
      description,
      alternates: {
        canonical: canonicalUrl,
      },
      openGraph: {
        type: 'article',
        title: policy.title,
        description,
        url: canonicalUrl,
        siteName: m.app.name,
        locale: 'vi_VN',
      },
    };
  } catch {
    return {
      title: `${m.msg.m03} · ${m.app.name}`,
      description: m.msg.m03,
      robots: { index: false, follow: false },
    };
  }
}

export default async function PublicPolicyPage({ params }: PageProps) {
  const { locale: rawLocale, type } = await params;
  if (!isLocale(rawLocale) || !isPolicyType(type)) {
    notFound();
  }
  const locale: Locale = rawLocale;
  const m = getMessages(locale);

  const [lookup, publishedPolicies] = await Promise.all([
    loadPolicyDetailCached(type),
    loadPublishedPoliciesSafe(),
  ]);

  if (lookup.kind === 'not_found') {
    notFound();
  }

  const { policy } = lookup;
  const siblings = publishedPolicies.some((item) => item.type === policy.type)
    ? publishedPolicies
    : [
        {
          type: policy.type,
          title: policy.title,
          versionNumber: policy.versionNumber,
          effectiveFrom: policy.effectiveFrom,
        },
        ...publishedPolicies,
      ];

  return (
    <PolicyArticle
      uiLocale={locale}
      type={policy.type}
      title={policy.title}
      bodyMarkdown={policy.bodyMarkdown}
      versionBadgeText={formatMessage(m.policies.versionBadge, {
        version: policy.versionNumber,
      })}
      effectiveBadgeText={formatMessage(m.policies.effectiveFromBadge, {
        date: formatPolicyDate(policy.effectiveFrom, locale),
      })}
      publishedSiblings={siblings}
    />
  );
}
