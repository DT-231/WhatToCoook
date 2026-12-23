import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PostEditorClient } from '@/components/posts/PostEditorClient';
import { getMessages, isLocale } from '@/lib/i18n';
import { checkServerMemberPostAccess } from '@/lib/posts/serverApi';
import {
  loadPublicCatalogSafe,
  MemberGateFallback,
  requireMemberOrRedirect,
} from '@/lib/posts/serverGate';
import { isPositivePostId } from '@/lib/posts/validation';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.posts.editor.metaEditTitle} · ${m.app.name}`,
    description: m.posts.editor.editSubtitle,
    robots: { index: false, follow: false },
  };
}

export default async function EditPostPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  if (!isLocale(locale) || !isPositivePostId(id)) notFound();
  const m = getMessages(locale);

  const gate = await requireMemberOrRedirect(locale, `/${locale}/posts/${id}/edit`);
  if (gate.kind !== 'ok') {
    return (
      <MemberGateFallback
        kind={gate.kind}
        locale={locale}
        m={m}
        retryHref={`/${locale}/posts/${id}/edit`}
      />
    );
  }

  const access = await checkServerMemberPostAccess(id);
  if (access.kind !== 'allowed' || !access.isAuthor) {
    notFound();
  }

  const catalog = await loadPublicCatalogSafe();
  if (!catalog) {
    return (
      <MemberGateFallback
        kind="error"
        locale={locale}
        m={m}
        retryHref={`/${locale}/posts/${id}/edit`}
      />
    );
  }

  return <PostEditorClient mode="edit" postId={id} locale={locale} m={m} catalog={catalog} />;
}
