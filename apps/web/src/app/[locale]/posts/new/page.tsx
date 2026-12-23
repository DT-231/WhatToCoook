import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PostEditorClient } from '@/components/posts/PostEditorClient';
import { getMessages, isLocale } from '@/lib/i18n';
import {
  loadPublicCatalogSafe,
  MemberGateFallback,
  requireMemberOrRedirect,
} from '@/lib/posts/serverGate';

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
    title: `${m.posts.editor.metaCreateTitle} · ${m.app.name}`,
    description: m.posts.editor.createSubtitle,
    robots: { index: false, follow: false },
  };
}

export default async function CreatePostPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const gate = await requireMemberOrRedirect(locale, `/${locale}/posts/new`);
  if (gate.kind !== 'ok') {
    return (
      <MemberGateFallback
        kind={gate.kind}
        locale={locale}
        m={m}
        retryHref={`/${locale}/posts/new`}
      />
    );
  }
  const catalog = await loadPublicCatalogSafe();
  if (!catalog) {
    return (
      <MemberGateFallback
        kind="error"
        locale={locale}
        m={m}
        retryHref={`/${locale}/posts/new`}
      />
    );
  }
  return <PostEditorClient mode="create" locale={locale} m={m} catalog={catalog} />;
}
