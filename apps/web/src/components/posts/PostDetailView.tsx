'use client';
import { ReportButton } from '@/components/reports/ReportButton';
import { Comments } from '@/components/community/Comments';
import type { CommentPage } from '@/lib/community/types';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FollowButton } from '@/components/community/FollowButton';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { IngredientTable } from '@/components/recipe/IngredientTable';
import { SourceNote } from '@/components/recipe/SourceNote';
import { StepList } from '@/components/recipe/StepList';
import { QuantitySuggestionModal } from '@/components/suggestions/QuantitySuggestionModal';
import { Card } from '@/components/ui/Card';
import { Toast } from '@/components/ui/Toast';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import { deleteMemberPost, getMemberPost, updateMemberPost } from '@/lib/posts/client';
import type { MemberPostDto, PostVideoDto, PostVisibility } from '@/lib/posts/types';
import {
  formatServingsLabel,
  pickLocalizedName,
  resolveRecipeContentLocale,
  type PublicRecipeDetail,
  type RecipeIngredientLine,
} from '@/lib/recipe/detail';
import { ShareButton } from './ShareButton';
import { ReactionBar } from '@/components/community/ReactionBar';
import {
  ChangeVisibilityModal,
  DeletePostModal,
  formatPostTimestamp,
  getVisibilityLabel,
  PostVisibilityBadge,
} from './PostUiParts';
import { PostVideoBlock } from './PostVideoBlock';

export function PostOwnerActionsBar({
  locale,
  m,
  postId,
  initialOwnerPost,
  skipFetch = false,
  onUpdated,
}: {
  locale: Locale;
  m: Messages;
  postId: number;
  initialOwnerPost?: MemberPostDto;
  skipFetch?: boolean;
  onUpdated?: (updated: MemberPostDto) => void;
}) {
  const router = useRouter();
  const { member } = useMemberSession();
  const pd = m.posts.detail;

  const [fetchedOwnerPost, setFetchedOwnerPost] = useState<MemberPostDto | null>(null);
  const ownerPost = initialOwnerPost?.isAuthor
    ? initialOwnerPost
    : member
      ? fetchedOwnerPost
      : null;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [visOpen, setVisOpen] = useState(false);
  const [savingVis, setSavingVis] = useState(false);
  const [visError, setVisError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (skipFetch || initialOwnerPost?.isAuthor || !member) {
      return;
    }
    let cancelled = false;
    void getMemberPost(postId, locale)
      .then((res) => {
        if (!cancelled && res.isAuthor) {
          setFetchedOwnerPost(res);
        }
      })
      .catch(() => {
        if (!cancelled) setFetchedOwnerPost(null);
      });
    return () => {
      cancelled = true;
    };
  }, [skipFetch, initialOwnerPost, member, postId, locale]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!ownerPost || !ownerPost.isAuthor) {
    return null;
  }

  async function handleConfirmDelete() {
    if (!ownerPost || ownerPost.version === null || deleting || inFlightRef.current) return;
    inFlightRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteMemberPost(ownerPost.id, ownerPost.version, locale);
      router.push(`/${locale}/my-posts`);
      router.refresh();
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        router.push(`/${locale}/login?next=${encodeURIComponent(`/${locale}/posts/${ownerPost.id}`)}&expired=1`);
        return;
      }
      setDeleteError(formatMemberErrorMessage(err, locale));
    } finally {
      inFlightRef.current = false;
      setDeleting(false);
    }
  }

  async function handleSaveVisibility(next: PostVisibility) {
    if (!ownerPost || ownerPost.version === null || ownerPost.body === null || savingVis || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setSavingVis(true);
    setVisError(null);
    try {
      const updated = await updateMemberPost(
        ownerPost.id,
        {
          body: ownerPost.body,
          visibility: next,
          recipe: null,
          removeRecipe: false,
          video: null,
          removeVideo: false,
          version: ownerPost.version,
        },
        locale,
      );
      setFetchedOwnerPost(updated);
      setVisOpen(false);
      setToast(m.posts.myPosts.visibilityUpdatedToast);
      onUpdated?.(updated);
      router.refresh();
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        router.push(`/${locale}/login?next=${encodeURIComponent(`/${locale}/posts/${ownerPost.id}`)}&expired=1`);
        return;
      }
      setVisError(formatMemberErrorMessage(err, locale));
    } finally {
      inFlightRef.current = false;
      setSavingVis(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {toast && (
        <div className="fixed right-4 bottom-4 z-40 max-w-md">
          <Toast message={toast} tone="success" />
        </div>
      )}

      {ownerPost.status !== 'hidden' && ownerPost.body !== null && (
        <button
          type="button"
          data-testid="detail-visibility-btn"
          onClick={() => {
            setVisError(null);
            setVisOpen(true);
          }}
          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-yellow px-3 py-1.5 font-body text-sm font-bold text-ink shadow-nb-sm"
        >
          {formatMessage(pd.changeVisibility, {
            visibility: getVisibilityLabel(ownerPost.visibility, m, true),
          })}
        </button>
      )}

      <Link
        href={`/${locale}/posts/${ownerPost.id}/edit`}
        data-testid="detail-edit-btn"
        className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
      >
        {pd.editPost}
      </Link>

      <button
        type="button"
        data-testid="detail-delete-btn"
        onClick={() => {
          setDeleteError(null);
          setDeleteOpen(true);
        }}
        className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black shadow-nb-sm hover:bg-error-bg"
      >
        {pd.deletePost}
      </button>

      <DeletePostModal
        open={deleteOpen}
        m={m}
        submitting={deleting}
        error={deleteError}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void handleConfirmDelete()}
      />

      <ChangeVisibilityModal
        key={`${ownerPost.id}-${ownerPost.version}`}
        open={visOpen}
        initialVisibility={ownerPost.visibility}
        m={m}
        submitting={savingVis}
        error={visError}
        onClose={() => setVisOpen(false)}
        onSave={(next) => void handleSaveVisibility(next)}
      />
    </div>
  );
}

export function PostDetailView({
  locale,
  m,
  postId,
  authorId,
  authorDisplayName,
  body,
  visibility,
  createdAt,
  recipe,
  video,
  backHref,
  backLabel,
  ownerPost,
  onOwnerUpdated,
  initialComments,
  shareUrl,
  catalogUnits = [],
}: {
  shareUrl?: string;
  initialComments?: CommentPage | null;
  locale: Locale;
  m: Messages;
  postId: number;
  authorId?: number;
  authorDisplayName: string | null;
  body: string;
  visibility: PostVisibility;
  createdAt: string;
  recipe: PublicRecipeDetail | null;
  video?: PostVideoDto | null;
  backHref: string;
  backLabel: string;
  ownerPost?: MemberPostDto;
  onOwnerUpdated?: (updated: MemberPostDto) => void;
  catalogUnits?: readonly CatalogRef[];
}) {
  const pathname = usePathname() ?? `/${locale}/posts/${postId}`;
  const { member } = useMemberSession();
  const pd = m.posts.detail;
  const authorName = authorDisplayName?.trim() || pd.authorFallback;
  const authorInitial = Array.from(authorName)[0]?.toUpperCase() || '?';
  const contentLocale = recipe ? resolveRecipeContentLocale(recipe.language, locale) : locale;
  const cuisineLabel = recipe ? pickLocalizedName(recipe.cuisine, locale) : null;

  const [fetchedViewerPost, setFetchedViewerPost] = useState<MemberPostDto | null>(null);
  const [viewerSessionExpired, setViewerSessionExpired] = useState(false);
  const [suggestLine, setSuggestLine] = useState<RecipeIngredientLine | null>(null);
  const [suggestNextPath, setSuggestNextPath] = useState(pathname);

  useEffect(() => {
    if (ownerPost || !member) {
      return;
    }
    let cancelled = false;
    void getMemberPost(postId, locale)
      .then((res) => {
        if (!cancelled) {
          setFetchedViewerPost(res);
          setViewerSessionExpired(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFetchedViewerPost(null);
          if (err instanceof MemberApiError && err.status === 401) {
            setViewerSessionExpired(true);
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [ownerPost, member, postId, locale]);

  const effectivePost = ownerPost ?? fetchedViewerPost;
  const canSuggestQuantity = Boolean(
    recipe &&
      visibility === 'public' &&
      (!ownerPost || ownerPost.status === 'published') &&
      (!member ||
        viewerSessionExpired ||
        (effectivePost !== null &&
          !effectivePost.isAuthor &&
          effectivePost.status === 'published' &&
          effectivePost.visibility === 'public' &&
          effectivePost.recipe !== null)),
  );

  return (
    <article
      data-post-detail="true"
      data-post-id={postId}
      className="mx-auto flex w-full max-w-[960px] flex-col gap-6"
    >
      <nav aria-label={backLabel} className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={backHref}
          className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
        >
          {backLabel}
        </Link>

        <PostOwnerActionsBar
          locale={locale}
          m={m}
          postId={postId}
          initialOwnerPost={effectivePost ?? undefined}
          skipFetch={Boolean(!ownerPost && member && !fetchedViewerPost && !viewerSessionExpired)}
          onUpdated={(updated) => {
            if (!ownerPost) {
              setFetchedViewerPost(updated);
            }
            onOwnerUpdated?.(updated);
          }}
        />
      </nav>

      <Card className="flex flex-col gap-5 shadow-nb-lg">
        <header className="flex flex-wrap items-center gap-3 border-b-2 border-black pb-4">
          <div
            aria-hidden="true"
            className="grid size-12 shrink-0 place-items-center border-3 border-black bg-yellow font-mono text-xl font-bold text-black"
          >
            {authorInitial}
          </div>
          <div className="min-w-0 flex-1">
            {typeof authorId === 'number' && authorId > 0 ? (
              <Link
                href={`/${locale}/members/${authorId}`}
                data-testid="post-author-link"
                aria-label={formatMessage(pd.authorProfileAria, { name: authorName })}
                className="inline-flex min-h-11 items-center py-1 font-body text-[17px] leading-snug font-bold break-words text-black no-underline hover:underline"
              >
                {authorName}
              </Link>
            ) : (
              <p className="!m-0 font-body text-[17px] leading-snug font-bold break-words text-black">
                {authorName}
              </p>
            )}
            <p className="!m-0 mt-0.5 font-mono text-xs font-medium text-ink-muted">
              {formatPostTimestamp(createdAt, locale)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {typeof authorId === 'number' && authorId > 0 && (
              <FollowButton
                locale={locale}
                m={m}
                targetMemberId={authorId}
                targetDisplayName={authorName}
                knownSelf={Boolean(ownerPost?.isAuthor)}
              />
            )}
            <PostVisibilityBadge visibility={visibility} m={m} />
          </div>
        </header>

        {!recipe && (
          <h1 className="!m-0 font-display text-2xl leading-tight font-extrabold text-black">
            {pd.metaPlainTitle}
          </h1>
        )}

        {/* BR-15: hiển thị văn bản thuần, không tự tạo liên kết */}
        <p
          data-post-body="true"
          className="!m-0 whitespace-pre-wrap break-words font-body text-[17px] leading-[26px] text-black"
        >
          {body}
        </p>

        <PostVideoBlock video={video} m={m} />
        {(!ownerPost || ownerPost.status === 'published') && <ReportButton type="post" id={postId} locale={locale} m={m} mine={!!ownerPost?.isAuthor} />}
        <ReactionBar postId={postId} locale={locale} m={m} />
        {visibility === 'public' && (!ownerPost || ownerPost.status === 'published') && shareUrl && <ShareButton url={shareUrl} m={m} />}

        {recipe && (
          <div
            lang={contentLocale}
            className="flex flex-col gap-5 rounded-nb border-3 border-black bg-paper p-4 md:p-6"
          >
            <div className="flex flex-col gap-2.5">
              <span className="font-mono text-xs font-bold tracking-[0.04em] text-ink-muted uppercase">
                {pd.recipeSectionTag}
              </span>
              <h1
                lang={contentLocale}
                className="!m-0 font-display text-2xl leading-tight font-extrabold break-words text-black md:text-[30px]"
              >
                {recipe.title}
              </h1>
              <div lang={locale} className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-xs font-bold text-ink">
                  {cuisineLabel ?? pd.recipeCuisineUnclassified}
                </span>
                <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-3 py-1 font-display text-xs font-bold text-ink">
                  {formatServingsLabel(recipe.servings, m)}
                </span>
              </div>
            </div>

            <div
              lang={locale}
              className="flex items-start gap-3 rounded-nb border-3 border-ink bg-white px-4 py-3 text-sm text-ink shadow-nb-sm"
            >
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-xs font-extrabold text-ink"
              >
                i
              </span>
              <p className="!m-0 min-w-0 flex-1 font-bold">{m.msg.m10}</p>
            </div>

            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <IngredientTable
                  locale={locale}
                  contentLocale={contentLocale}
                  m={m}
                  ingredients={recipe.ingredients}
                  missingIdSet={null}
                  onSuggestLine={
                    canSuggestQuantity
                      ? (line) => {
                          const search =
                            typeof window !== 'undefined' ? window.location.search : '';
                          setSuggestNextPath(`${pathname}${search}`);
                          setSuggestLine(line);
                        }
                      : undefined
                  }
                />
              </div>
              <div className="flex flex-col gap-5 lg:col-span-6">
                <StepList
                  locale={locale}
                  contentLocale={contentLocale}
                  m={m}
                  steps={recipe.steps}
                />
                <SourceNote
                  locale={locale}
                  contentLocale={contentLocale}
                  m={m}
                  source={recipe.source}
                />
              </div>
            </div>
          </div>
        )}
      </Card>
      <Comments key={postId} postId={postId} locale={locale} m={m} initial={initialComments} />
      {recipe && (
        <QuantitySuggestionModal
          open={suggestLine !== null}
          postId={postId}
          recipeTitle={recipe.title}
          contentLocale={contentLocale}
          locale={locale}
          m={m}
          member={member}
          forceGuestPrompt={viewerSessionExpired}
          servings={recipe.servings}
          line={suggestLine}
          catalogUnits={catalogUnits}
          nextPath={suggestNextPath}
          onClose={() => setSuggestLine(null)}
        />
      )}
    </article>
  );
}
