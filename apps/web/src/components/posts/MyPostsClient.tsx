'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Toast } from '@/components/ui/Toast';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import type { MemberProfile } from '@/lib/member/types';
import { deleteMemberPost, listMyPosts, updateMemberPost } from '@/lib/posts/client';
import type { MemberPostDto, PostVisibility } from '@/lib/posts/types';
import { extractPostPlainTitle } from '@/lib/posts/validation';
import {
  ChangeVisibilityModal,
  DeletePostModal,
  formatPostTimestamp,
  getVisibilityLabel,
  PostVisibilityBadge,
} from './PostUiParts';

type Props = {
  locale: Locale;
  m: Messages;
  member: MemberProfile;
};

function mergeDeduplicatedPosts(
  existing: readonly MemberPostDto[],
  incoming: readonly MemberPostDto[],
): MemberPostDto[] {
  const seen = new Set(existing.map((p) => p.id));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function MyPostsClient({ locale, m, member }: Props) {
  const router = useRouter();
  const mp = m.posts.myPosts;

  const [items, setItems] = useState<MemberPostDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<MemberPostDto | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [visibilityTarget, setVisibilityTarget] = useState<MemberPostDto | null>(null);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [visibilityError, setVisibilityError] = useState<string | null>(null);

  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const inFlightRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void listMyPosts({ locale })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof MemberApiError && err.status === 401) {
          router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/my-posts`)}&expired=1`);
          return;
        }
        setLoadError(formatMemberErrorMessage(err, locale));
      })
      .finally(() => {
        if (!cancelled) setLoadingInitial(false);
      });
    return () => {
      cancelled = true;
    };
  }, [locale, router, retryNonce]);

  const handleRetryFirstPage = useCallback(() => {
    setLoadingInitial(true);
    setLoadError(null);
    setLoadMoreError(null);
    setRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleLoadMore() {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await listMyPosts({ cursor: nextCursor, locale });
      setItems((prev) => mergeDeduplicatedPosts(prev, res.items));
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/my-posts`)}&expired=1`);
        return;
      }
      setLoadMoreError(formatMemberErrorMessage(err, locale));
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleteTarget.version === null || deleting || inFlightRef.current) return;
    inFlightRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMemberPost(deleteTarget.id, deleteTarget.version, locale);
      setItems((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
      setToast({ tone: 'success', message: mp.deletedToast });
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/my-posts`)}&expired=1`);
        return;
      }
      if (err instanceof MemberApiError && err.status === 409) {
        setDeleteError(mp.conflictRetryHint);
        return;
      }
      setDeleteError(formatMemberErrorMessage(err, locale));
    } finally {
      inFlightRef.current = false;
      setDeleting(false);
    }
  }

  async function handleSaveVisibility(nextVisibility: PostVisibility) {
    if (!visibilityTarget || visibilityTarget.version === null || savingVisibility || inFlightRef.current) {
      return;
    }
    if (visibilityTarget.body === null) return;
    inFlightRef.current = true;
    setSavingVisibility(true);
    setVisibilityError(null);
    try {
      const updated = await updateMemberPost(
        visibilityTarget.id,
        {
          body: visibilityTarget.body,
          visibility: nextVisibility,
          recipe: null,
          removeRecipe: false,
          video: null,
          removeVideo: false,
          version: visibilityTarget.version,
        },
        locale,
      );
      setItems((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setVisibilityTarget(null);
      setToast({ tone: 'success', message: mp.visibilityUpdatedToast });
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/my-posts`)}&expired=1`);
        return;
      }
      if (err instanceof MemberApiError && err.status === 409) {
        setVisibilityError(mp.conflictRetryHint);
        return;
      }
      setVisibilityError(formatMemberErrorMessage(err, locale));
    } finally {
      inFlightRef.current = false;
      setSavingVisibility(false);
    }
  }

  const initialLetter = Array.from(member.displayName.trim())[0]?.toUpperCase() || '?';

  return (
    <div className="mx-auto flex w-full max-w-[1216px] flex-col gap-7">
      {toast && (
        <div className="fixed right-4 bottom-4 z-40 max-w-md">
          <Toast message={toast.message} tone={toast.tone} />
        </div>
      )}

      <Card className="flex flex-wrap items-center justify-between gap-4 shadow-nb-lg">
        <div className="flex min-w-0 items-center gap-4">
          <div
            aria-hidden="true"
            className="grid size-16 shrink-0 place-items-center border-3 border-black bg-yellow font-mono text-2xl font-bold text-black"
          >
            {initialLetter}
          </div>
          <div className="min-w-0">
            <h1 className="!m-0 font-display text-[26px] leading-tight font-extrabold break-words text-black md:text-[32px]">
              {mp.heading}
            </h1>
            <p className="!m-0 mt-1 font-body text-[15px] text-ink-muted">
              {member.displayName} · {mp.subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/${locale}/suggestions/incoming`}
            data-testid="my-posts-incoming-suggestions"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
          >
            {m.nav.incomingSuggestions}
          </Link>
          <Link
            href={`/${locale}/posts/new`}
            data-testid="my-posts-create-btn"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
          >
            {mp.createButton}
          </Link>
        </div>
      </Card>

      {loadingInitial ? (
        <div aria-busy="true" aria-label={mp.loadingAria} className="flex flex-col gap-4">
          <div className="h-36 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
          <div className="h-36 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
        </div>
      ) : loadError ? (
        <Card role="alert" data-testid="my-posts-load-error" className="flex flex-col gap-3 border-red bg-error-bg shadow-nb">
          <p className="!m-0 font-body text-base font-bold text-ink">{m.msg.m03}</p>
          <p className="!m-0 font-body text-sm text-ink-muted">{loadError}</p>
          <div>
            <Button type="button" variant="primary" onClick={handleRetryFirstPage}>
              {m.common.retry}
            </Button>
          </div>
        </Card>
      ) : items.length === 0 ? (
        <Card data-testid="my-posts-empty" className="flex flex-col items-start gap-3 shadow-nb">
          <h2 className="!m-0 font-display text-xl font-extrabold text-black">{mp.emptyTitle}</h2>
          <p className="!m-0 font-body text-base text-ink-muted">{mp.emptyDescription}</p>
          <Link
            href={`/${locale}/posts/new`}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
          >
            {mp.emptyCta}
          </Link>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {items.map((post) => {
            const isHidden = post.status === 'hidden';
            const cardTitle = isHidden
              ? mp.badgeHidden
              : extractPostPlainTitle(
                  { body: post.body ?? '', recipe: post.recipe },
                  mp.untitledShare,
                );
            return (
              <article
                key={post.id}
                data-my-post-id={post.id}
                className="flex flex-col gap-3 rounded-nb border-3 border-black bg-white p-4 shadow-nb md:p-5"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    href={`/${locale}/posts/${post.id}`}
                    className="inline-flex min-h-11 items-center py-1 font-display text-xl leading-snug font-bold break-words text-black no-underline hover:underline"
                  >
                    {cardTitle}
                  </Link>

                  <span
                    className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${
                      isHidden ? 'border-red bg-error-bg' : 'bg-green'
                    }`}
                  >
                    {isHidden ? mp.badgeHidden : mp.badgePublished}
                  </span>

                  {!isHidden && (
                    <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                      {post.recipe ? mp.badgeWithRecipe : mp.badgeShareOnly}
                    </span>
                  )}

                  {!isHidden && post.video && (
                    <span
                      data-testid={`my-post-video-badge-${post.id}`}
                      className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2.5 py-0.5 font-mono text-xs font-bold text-black"
                    >
                      {mp.badgeWithVideo}
                    </span>
                  )}

                  <PostVisibilityBadge visibility={post.visibility} m={m} />
                </div>

                {isHidden ? (
                  <p
                    data-testid={`hidden-notice-${post.id}`}
                    className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 font-body text-sm font-semibold text-ink"
                  >
                    {mp.hiddenNotice}
                  </p>
                ) : (
                  post.body && (
                    <p className="!m-0 line-clamp-3 whitespace-pre-wrap break-words font-body text-[15px] leading-relaxed text-ink">
                      {post.body}
                    </p>
                  )
                )}

                <p className="!m-0 font-mono text-xs font-medium text-ink-muted">
                  {formatMessage(mp.metaUpdated, {
                    time: formatPostTimestamp(post.updatedAt, locale),
                  })}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Link
                    href={`/${locale}/posts/${post.id}`}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-1.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                  >
                    {mp.actionView}
                  </Link>
                  <Link
                    href={`/${locale}/posts/${post.id}/edit`}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-1.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                  >
                    {mp.actionEdit}
                  </Link>
                  <button
                    type="button"
                    data-testid={`delete-post-btn-${post.id}`}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleteTarget(post);
                    }}
                    className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-1.5 font-mono text-[13px] font-medium text-black shadow-nb-sm hover:bg-error-bg"
                  >
                    {mp.actionDelete}
                  </button>
                  {!isHidden && post.body !== null && (
                    <button
                      type="button"
                      data-testid={`visibility-post-btn-${post.id}`}
                      onClick={() => {
                        setVisibilityError(null);
                        setVisibilityTarget(post);
                      }}
                      className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-1.5 font-body text-[14px] font-semibold text-ink shadow-nb-sm hover:bg-yellow"
                    >
                      {formatMessage(mp.actionVisibility, {
                        visibility: getVisibilityLabel(post.visibility, m, true),
                      })}
                    </button>
                  )}
                </div>
              </article>
            );
          })}

          {loadMoreError && (
            <MemberStatusBanner tone="error" message={`${m.msg.m03} ${loadMoreError}`} />
          )}

          <div className="flex items-center justify-center pt-2">
            {hasMore ? (
              <Button
                type="button"
                variant="secondary"
                disabled={loadingMore}
                aria-busy={loadingMore || undefined}
                data-testid="my-posts-load-more"
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? mp.loadingMore : mp.loadMore}
              </Button>
            ) : (
              <p className="!m-0 font-mono text-xs font-medium text-ink-muted" data-testid="my-posts-end">
                {mp.endOfList}
              </p>
            )}
          </div>
        </div>
      )}

      <DeletePostModal
        open={Boolean(deleteTarget)}
        m={m}
        submitting={deleting}
        error={deleteError}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {visibilityTarget && (
        <ChangeVisibilityModal
          key={`${visibilityTarget.id}-${visibilityTarget.version}`}
          open={Boolean(visibilityTarget)}
          initialVisibility={visibilityTarget.visibility}
          m={m}
          submitting={savingVisibility}
          error={visibilityError}
          onClose={() => setVisibilityTarget(null)}
          onSave={(next) => void handleSaveVisibility(next)}
        />
      )}
    </div>
  );
}
