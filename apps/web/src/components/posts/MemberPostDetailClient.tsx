'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import type { Locale, Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import { getMemberPost } from '@/lib/posts/client';
import type { MemberPostDto } from '@/lib/posts/types';
import { PostDetailView, PostOwnerActionsBar } from './PostDetailView';

export type MemberPostDetailState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'not_found' }
  | { kind: 'ok'; post: MemberPostDto };

export function classifyMemberPostFetchError(
  err: unknown,
  locale: Locale,
): { kind: 'unauthorized' } | { kind: 'not_found' } | { kind: 'error'; message: string } {
  if (err instanceof MemberApiError && err.status === 404) {
    return { kind: 'not_found' };
  }
  if (err instanceof MemberApiError && err.status === 401) {
    return { kind: 'unauthorized' };
  }
  return { kind: 'error', message: formatMemberErrorMessage(err, locale) };
}

export function MemberPostDetailView({
  locale,
  m,
  state,
  onRetry,
  onOwnerUpdated,
}: {
  locale: Locale;
  m: Messages;
  state: MemberPostDetailState;
  onRetry: () => void;
  onOwnerUpdated: (updated: MemberPostDto) => void;
}) {
  const pd = m.posts.detail;

  if (state.kind === 'loading') {
    return (
      <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5" aria-busy="true">
        <p className="m-0 font-mono text-sm font-bold text-ink-muted">{pd.loadingPrivate}</p>
        <div className="h-64 rounded-nb border-3 border-black bg-white p-6 shadow-nb motion-safe:animate-pulse" />
      </div>
    );
  }

  if (state.kind === 'error') {
    return (
      <ErrorPageTemplate
        symbol="!"
        errorKind="temporary"
        data-testid="member-post-load-error"
        title={m.msg.m03}
        description={state.message}
        retryLabel={m.common.retry}
        onRetry={onRetry}
        secondaryLink={{ href: `/${locale}`, label: pd.goHome }}
      />
    );
  }

  if (state.kind === 'not_found') {
    return (
      <ErrorPageTemplate
        symbol="?"
        errorKind="404"
        data-post-not-found="true"
        title={m.msg.m04}
        description={pd.notFoundHint}
        primaryLink={{ href: `/${locale}/my-posts`, label: pd.goMyPosts }}
        secondaryLink={{ href: `/${locale}`, label: pd.goHome }}
      />
    );
  }

  const { post } = state;

  if (post.status === 'hidden') {
    return (
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={`/${locale}/my-posts`}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
          >
            {pd.backToMyPosts}
          </Link>
          <PostOwnerActionsBar
            locale={locale}
            m={m}
            postId={post.id}
            initialOwnerPost={post}
            onUpdated={onOwnerUpdated}
          />
        </div>
        <Card className="flex flex-col gap-2.5 border-red bg-error-bg shadow-nb">
          <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
            {pd.hiddenNoticeTitle}
          </h1>
          <p className="!m-0 font-body text-[15px] leading-relaxed text-ink">
            {pd.hiddenNoticeBody}
          </p>
        </Card>
      </div>
    );
  }

  return (
    <PostDetailView
      locale={locale}
      m={m}
      postId={post.id}
      authorId={post.authorId}
      authorDisplayName={post.authorDisplayName}
      body={post.body ?? ''}
      visibility={post.visibility}
      createdAt={post.createdAt}
      recipe={post.recipe}
      video={post.video}
      backHref={post.isAuthor ? `/${locale}/my-posts` : `/${locale}`}
      backLabel={post.isAuthor ? pd.backToMyPosts : pd.backToHome}
      ownerPost={post}
      onOwnerUpdated={onOwnerUpdated}
    />
  );
}

export function MemberPostDetailClient({
  locale,
  m,
  postId,
}: {
  locale: Locale;
  m: Messages;
  postId: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<MemberPostDetailState>({ kind: 'loading' });
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getMemberPost(postId, locale)
      .then((data) => {
        if (cancelled) return;
        setState(data.status === 'deleted' ? { kind: 'not_found' } : { kind: 'ok', post: data });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const outcome = classifyMemberPostFetchError(err, locale);
        if (outcome.kind === 'unauthorized') {
          router.replace(
            `/${locale}/login?next=${encodeURIComponent(`/${locale}/posts/${postId}`)}&expired=1`,
          );
          return;
        }
        setState(
          outcome.kind === 'not_found'
            ? { kind: 'not_found' }
            : { kind: 'error', message: outcome.message },
        );
      });
    return () => {
      cancelled = true;
    };
  }, [postId, locale, router, retryNonce]);

  const handleRetry = useCallback(() => {
    setState({ kind: 'loading' });
    setRetryNonce((n) => n + 1);
  }, []);

  return (
    <MemberPostDetailView
      locale={locale}
      m={m}
      state={state}
      onRetry={handleRetry}
      onOwnerUpdated={(updated) => setState({ kind: 'ok', post: updated })}
    />
  );
}
