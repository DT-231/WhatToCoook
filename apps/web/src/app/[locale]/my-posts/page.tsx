import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MyPostsClient } from '@/components/posts/MyPostsClient';
import { getMessages, isLocale } from '@/lib/i18n';
import { MemberGateFallback, requireMemberOrRedirect } from '@/lib/posts/serverGate';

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
    title: `${m.posts.myPosts.metaTitle} · ${m.app.name}`,
    description: m.posts.myPosts.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MyPostsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const gate = await requireMemberOrRedirect(locale, `/${locale}/my-posts`);
  if (gate.kind !== 'ok') {
    return (
      <MemberGateFallback
        kind={gate.kind}
        locale={locale}
        m={m}
        retryHref={`/${locale}/my-posts`}
      />
    );
  }
  return <MyPostsClient locale={locale} m={m} member={gate.member} />;
}
