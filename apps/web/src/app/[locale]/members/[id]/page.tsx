import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { MemberProfileClient } from '@/components/community/MemberProfileClient';
import {
  loadPublicMemberPostsFirstPage,
  loadPublicMemberProfileResult,
} from '@/lib/community/serverApi';
import { formatMessage, getMessages, isLocale, type Locale } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; id: string }>;
};

const loadPublicMemberProfileCached = cache((id: string) => loadPublicMemberProfileResult(id));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const locale: Locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  if (!isLocale(rawLocale)) {
    return {
      title: `${m.msg.m04} · ${m.app.name}`,
      description: m.msg.m04,
      robots: { index: false, follow: false },
    };
  }

  try {
    const profileLookup = await loadPublicMemberProfileCached(id);
    if (profileLookup.kind === 'not_found') {
      return {
        title: `${m.msg.m04} · ${m.app.name}`,
        description: m.msg.m04,
        robots: { index: false, follow: false },
      };
    }
    const { profile } = profileLookup;
    return {
      title: `${profile.displayName} · ${m.community.profile.metaTitleSuffix} · ${m.app.name}`,
      description: formatMessage(m.community.profile.metaDescription, {
        name: profile.displayName,
      }),
      robots: { index: false, follow: false },
    };
  } catch {
    return {
      title: `${m.msg.m03} · ${m.app.name}`,
      description: m.msg.m03,
      robots: { index: false, follow: false },
    };
  }
}

export default async function MemberProfilePage({ params }: PageProps) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);

  const profileLookup = await loadPublicMemberProfileCached(id);
  if (profileLookup.kind === 'not_found') {
    notFound();
  }

  const initialPosts = await loadPublicMemberPostsFirstPage(id);
  if (!initialPosts) {
    notFound();
  }

  return (
    <MemberProfileClient
      key={profileLookup.profile.id}
      locale={locale}
      m={m}
      profile={profileLookup.profile}
      initialPage={initialPosts}
    />
  );
}
