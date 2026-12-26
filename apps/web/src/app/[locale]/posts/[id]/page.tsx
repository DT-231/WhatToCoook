import { loadPublicComments } from '@/lib/community/serverApi';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { MemberPostDetailClient } from '@/components/posts/MemberPostDetailClient';
import { PostDetailView } from '@/components/posts/PostDetailView';
import { getMessages, isLocale, type Locale } from '@/lib/i18n';
import { checkServerMemberPostAccess, loadPublicPostResult } from '@/lib/posts/serverApi';
import { buildPostMetaDescription, extractPostPlainTitle } from '@/lib/posts/validation';
import { resolveRecipeContentLocale } from '@/lib/recipe/detail';
import { buildAbsoluteUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; id: string }>;
};

const loadPublicPostCached = cache((id: string) => loadPublicPostResult(id));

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
    const publicLookup = await loadPublicPostCached(id);
    if (publicLookup.kind === 'not_found') {
      // Tuyệt đối không truy vấn endpoint member trong metadata để không lộ bài không công khai.
      return {
        title: `${m.msg.m04} · ${m.app.name}`,
        description: m.msg.m04,
        robots: { index: false, follow: false },
      };
    }

    const { post } = publicLookup;
    const canonicalLocale = post.recipe
      ? resolveRecipeContentLocale(post.recipe.language, locale)
      : locale;
    const canonicalUrl = buildAbsoluteUrl(`/${canonicalLocale}/posts/${post.id}`);
    const title = extractPostPlainTitle(post, m.posts.detail.metaPlainTitle);
    const description = buildPostMetaDescription(post, locale);

    return {
      title: `${title} · ${m.app.name}`,
      description,
      alternates: { canonical: canonicalUrl },
      openGraph: {
        type: 'article',
        title,
        description,
        url: canonicalUrl,
        siteName: m.app.name,
        locale: canonicalLocale === 'vi' ? 'vi_VN' : 'en_US',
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

export default async function PostDetailPage({ params }: PageProps) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);

  const publicLookup = await loadPublicPostCached(id);
  if (publicLookup.kind === 'ok') {
    const { post } = publicLookup;
    return (
      <PostDetailView
        locale={locale}
        m={m}
        initialComments={await loadPublicComments(post.id)}
        postId={post.id}
        authorId={post.authorId}
        authorDisplayName={post.authorDisplayName}
        body={post.body}
        visibility={post.visibility}
        createdAt={post.createdAt}
        recipe={post.recipe}
        video={post.video}
        backHref={`/${locale}`}
        backLabel={m.posts.detail.backToHome}
      />
    );
  }

  const access = await checkServerMemberPostAccess(id);
  if (access.kind === 'denied') {
    notFound();
  }

  // Bài không công khai (friends/private/hidden): render phía client qua /api/member/posts/{id}, không đưa nội dung vào SSR HTML.
  return <MemberPostDetailClient locale={locale} m={m} postId={id} />;
}
