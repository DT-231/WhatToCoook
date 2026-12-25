import Link from 'next/link';
import { ReactionBar } from '@/components/community/ReactionBar';
import { PostVisibilityBadge } from '@/components/posts/PostUiParts';
import type { MemberFeedItemDto, PublicFeedItemDto } from '@/lib/community/types';
import { formatFeedTimestamp } from '@/lib/community/validation';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';

function isMemberFeedItem(item: PublicFeedItemDto | MemberFeedItemDto): item is MemberFeedItemDto {
  return 'visibility' in item && 'status' in item;
}

export function FeedPostCard({
  item,
  locale,
  m,
}: {
  item: PublicFeedItemDto | MemberFeedItemDto;
  locale: Locale;
  m: Messages;
}) {
  const mc = m.community.card;
  const memberItem = isMemberFeedItem(item) ? item : null;
  const isHidden = memberItem?.status === 'hidden';
  const authorName = item.author.displayName.trim() || m.posts.detail.authorFallback;
  const authorInitial = Array.from(authorName)[0]?.toUpperCase() || '?';

  return (
    <article
      data-feed-post-id={item.postId}
      className="flex min-w-0 flex-col gap-3 rounded-nb border-3 border-black bg-white p-4 shadow-nb md:p-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-black pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className="grid size-11 shrink-0 place-items-center border-3 border-black bg-yellow font-mono text-base font-bold text-black"
          >
            {authorInitial}
          </div>
          <div className="min-w-0">
            <Link
              href={`/${locale}/members/${item.author.id}`}
              data-feed-author-link={item.author.id}
              aria-label={formatMessage(mc.authorProfileAria, { name: authorName })}
              className="inline-flex min-h-11 items-center py-1 font-body text-base font-bold break-words text-black no-underline hover:underline"
            >
              {authorName}
            </Link>
            <p className="!m-0 font-mono text-xs font-medium text-ink-muted">
              {formatFeedTimestamp(item.createdAt, locale)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {memberItem && memberItem.visibility !== 'public' && (
            <PostVisibilityBadge visibility={memberItem.visibility} m={m} />
          )}
          {!isHidden && (
            <span
              className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${
                item.hasRecipe ? 'bg-yellow' : 'bg-white'
              }`}
            >
              {item.hasRecipe ? mc.withRecipe : mc.shareOnly}
            </span>
          )}
          {!isHidden && item.video && (
            <span
              data-testid={`feed-video-badge-${item.postId}`}
              className="inline-flex items-center rounded-nb border-2 border-black bg-paper px-2.5 py-0.5 font-mono text-xs font-bold text-black"
            >
              {item.video.provider === 'youtube' ? mc.videoYoutube : mc.videoTiktok}
            </span>
          )}
        </div>
      </header>

      {isHidden ? (
        <p
          data-testid={`feed-hidden-notice-${item.postId}`}
          className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 font-body text-sm font-semibold text-ink"
        >
          {m.posts.myPosts.hiddenNotice}
        </p>
      ) : (
        <>
          {item.excerpt && (
            <p
              data-feed-excerpt="true"
              className="!m-0 whitespace-pre-wrap break-words font-body text-[15px] leading-relaxed text-ink"
            >
              {item.excerpt}
            </p>
          )}

          {item.recipe && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-nb border-2 border-black bg-paper px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="font-mono text-xs font-bold text-ink-muted uppercase">
                  {mc.recipeLabel}{' '}
                </span>
                <span className="font-display text-base font-bold break-words text-black">
                  {item.recipe.title}
                </span>
              </div>
              <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
                {item.recipe.cuisine.name[locale]}
              </span>
            </div>
          )}
        </>
      )}

      {!isHidden && <ReactionBar postId={item.postId} locale={locale} m={m} initial={item.reactions} />}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Link
          href={`/${locale}/posts/${item.postId}`}
          data-feed-post-link={item.postId}
          className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-1.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none"
        >
          {item.hasRecipe ? mc.viewRecipe : mc.viewPost}
        </Link>
      </div>
    </article>
  );
}
