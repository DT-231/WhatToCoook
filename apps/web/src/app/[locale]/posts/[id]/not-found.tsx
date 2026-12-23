import type { Metadata } from 'next';
import { locale as getLocale } from 'next/root-params';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.msg.m04} · ${m.app.name}`,
    description: m.msg.m04,
    robots: { index: false, follow: false },
  };
}

export default async function PostNotFound() {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      data-post-not-found="true"
      title={m.msg.m04}
      description={m.posts.detail.notFoundHint}
      primaryLink={{ href: `/${locale}`, label: m.posts.detail.goHome }}
      secondaryLink={{ href: `/${locale}/my-posts`, label: m.posts.detail.goMyPosts }}
    />
  );
}
