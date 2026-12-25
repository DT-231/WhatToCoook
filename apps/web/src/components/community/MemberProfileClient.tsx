'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import {
  fetchMemberProfilePosts,
  fetchPublicMemberPosts,
  getMemberRelation,
} from '@/lib/community/client';
import type {
  FeedPageResponse,
  MemberFeedItemDto,
  MemberRelationDto,
  PublicFeedItemDto,
  PublicMemberProfileDto,
} from '@/lib/community/types';
import { mergeDeduplicatedFeedItems } from '@/lib/community/validation';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import { FeedPostCard } from './FeedPostCard';
import { FollowButton } from './FollowButton';

type ProfileFeedItem = PublicFeedItemDto | MemberFeedItemDto;

type Props = {
  locale: Locale;
  m: Messages;
  profile: PublicMemberProfileDto;
  initialPage: FeedPageResponse<PublicFeedItemDto>;
};

export function MemberProfileClient({ locale, m, profile, initialPage }: Props) {
  const router = useRouter();
  const { member } = useMemberSession();
  const mp = m.community.profile;
  const mc = m.community;

  const [relation, setRelation] = useState<MemberRelationDto | null>(null);
  const [items, setItems] = useState<ProfileFeedItem[]>(() => initialPage.items);
  const [nextCursor, setNextCursor] = useState<string | null>(() => initialPage.nextCursor);
  const [hasMore, setHasMore] = useState<boolean>(() => initialPage.hasMore);
  const [usingMemberEndpoint, setUsingMemberEndpoint] = useState(false);

  const [upgradeExpired, setUpgradeExpired] = useState(false);
  const [loadingUpgrade, setLoadingUpgrade] = useState(false);
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [liveMsg, setLiveMsg] = useState('');
  const [syncState, setSyncState] = useState<{ nonce: number; refreshRelation: boolean }>({
    nonce: 0,
    refreshRelation: true,
  });

  const inFlightMoreRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const genRef = useRef(0);

  const triggerMemberSync = useCallback((refreshRelation: boolean) => {
    setLoadingUpgrade(true);
    setUpgradeError(null);
    setLoadMoreError(null);
    setSyncState((prev) => ({ nonce: prev.nonce + 1, refreshRelation }));
  }, []);

  useEffect(() => {
    if (!member) {
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++genRef.current;

    const relPromise = syncState.refreshRelation
      ? getMemberRelation(profile.id, locale, fetch, controller.signal)
      : Promise.resolve(null);
    const postsPromise = fetchMemberProfilePosts(profile.id, {
      locale,
      signal: controller.signal,
    });

    void Promise.all([relPromise, postsPromise])
      .then(([relRes, postsRes]) => {
        if (controller.signal.aborted || gen !== genRef.current) return;
        if (relRes !== null) {
          setRelation(relRes);
        }
        setItems(postsRes.items);
        setNextCursor(postsRes.nextCursor);
        setHasMore(postsRes.hasMore);
        setUsingMemberEndpoint(true);
        setUpgradeError(null);
        setUpgradeExpired(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || gen !== genRef.current) return;
        if (err instanceof MemberApiError && err.status === 401) {
          setUsingMemberEndpoint(false);
          setRelation(null);
          setUpgradeExpired(true);
          setUpgradeError(m.member.login.expiredNotice);
          return;
        }
        setUpgradeError(formatMemberErrorMessage(err, locale));
      })
      .finally(() => {
        if (!controller.signal.aborted && gen === genRef.current) {
          setLoadingUpgrade(false);
        }
      });

    return () => {
      controller.abort();
      genRef.current += 1;
    };
  }, [member, profile.id, locale, syncState, m.member.login.expiredNotice]);

  function handleRelationChange(nextRelation: MemberRelationDto) {
    setRelation(nextRelation);
    if (member) {
      triggerMemberSync(false);
    }
  }

  async function handleLoadMore() {
    if (!hasMore || !nextCursor || loadingMore || inFlightMoreRef.current) return;
    inFlightMoreRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const gen = ++genRef.current;

    setLoadingMore(true);
    setLoadMoreError(null);
    setLiveMsg(mc.loadingMoreLive);

    try {
      const res =
        usingMemberEndpoint && member
          ? await fetchMemberProfilePosts(profile.id, {
              cursor: nextCursor,
              locale,
              signal: controller.signal,
            })
          : await fetchPublicMemberPosts(profile.id, {
              cursor: nextCursor,
              locale,
              signal: controller.signal,
            });
      if (controller.signal.aborted || gen !== genRef.current) return;
      setItems((prev) => mergeDeduplicatedFeedItems(prev, res.items));
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
      setLiveMsg(formatMessage(mc.loadedMoreLive, { count: res.items.length }));
    } catch (err) {
      if (controller.signal.aborted || gen !== genRef.current) return;
      if (usingMemberEndpoint && err instanceof MemberApiError && err.status === 401) {
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/members/${profile.id}`)}&expired=1`,
        );
        return;
      }
      setLoadMoreError(formatMemberErrorMessage(err, locale));
      setLiveMsg('');
    } finally {
      if (gen === genRef.current) {
        inFlightMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }

  const authorInitial = Array.from(profile.displayName.trim())[0]?.toUpperCase() || '?';
  const publicCountLabel =
    profile.publicPostCount === 1
      ? mp.postsCountOne
      : formatMessage(mp.postsCount, { count: profile.publicPostCount });

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6">
      <nav aria-label={mp.backToCommunity}>
        <Link
          href={`/${locale}/community`}
          className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
        >
          {mp.backToCommunity}
        </Link>
      </nav>

      <Card className="flex flex-col gap-4 shadow-nb-lg" data-member-profile-id={profile.id}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div
              aria-hidden="true"
              className="grid size-16 shrink-0 place-items-center border-3 border-black bg-yellow font-mono text-2xl font-bold text-black md:size-18"
            >
              {authorInitial}
            </div>

            <div className="min-w-0 flex-1">
              <h1 className="!m-0 font-display text-[24px] leading-tight font-extrabold break-words text-black md:text-[28px]">
                {profile.displayName}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span
                  data-testid="profile-public-post-count"
                  className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black"
                >
                  {publicCountLabel}
                </span>
                {relation?.mutual && (
                  <span
                    data-testid="profile-friends-badge"
                    className="inline-flex items-center rounded-nb border-2 border-black bg-lavender px-2.5 py-0.5 font-mono text-xs font-bold text-black"
                  >
                    {mp.friendsBadge}
                  </span>
                )}
              </div>
            </div>
          </div>

          <FollowButton
            locale={locale}
            m={m}
            targetMemberId={profile.id}
            targetDisplayName={profile.displayName}
            initialRelation={member ? relation : undefined}
            knownSelf={Boolean(relation?.self)}
            onRelationChange={handleRelationChange}
          />
        </div>

        {relation && !relation.self && relation.following && !relation.mutual && (
          <p className="!m-0 border-t-2 border-black pt-3 font-body text-sm text-ink-muted">
            {formatMessage(mp.oneWayNote, { name: profile.displayName })}
          </p>
        )}

        {relation && !relation.self && relation.mutual && (
          <p className="!m-0 border-t-2 border-black pt-3 font-body text-sm text-ink-muted">
            {mp.friendsNote}
          </p>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b-3 border-black pb-2">
        <h2 className="!m-0 font-display text-[22px] font-bold text-black">
          {formatMessage(mp.postsHeading, { name: profile.displayName })}
        </h2>
        <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
          {items.length === 1
            ? mp.visiblePostsCountOne
            : formatMessage(mp.visiblePostsCount, { count: items.length })}
        </span>
      </div>

      {upgradeError && (
        <Card role="alert" data-testid="profile-member-upgrade-error" className="flex flex-col gap-3 border-red bg-error-bg shadow-nb">
          <p className="!m-0 font-body text-sm font-bold text-ink">{m.msg.m03}</p>
          <p className="!m-0 font-body text-sm text-ink-muted">{upgradeError}</p>
          <div className="flex flex-wrap gap-3">
            {upgradeExpired && (
              <a className="inline-flex min-h-11 items-center underline" href={`/${locale}/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}&expired=1`}>
                {m.nav.signIn}
              </a>
            )}
            <Button type="button" variant="primary" onClick={() => triggerMemberSync(true)}>
              {m.common.retry}
            </Button>
          </div>
        </Card>
      )}

      {loadingUpgrade && items.length === 0 ? (
        <div aria-busy="true" aria-label={mp.loadingAria} className="flex flex-col gap-4">
          <div className="h-44 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
        </div>
      ) : items.length === 0 ? (
        <Card data-testid="profile-posts-empty" className="flex flex-col items-start gap-3 shadow-nb">
          <h3 className="!m-0 font-display text-lg font-extrabold text-black">{mp.emptyTitle}</h3>
          <p className="!m-0 font-body text-[15px] text-ink-muted">{mp.emptyDescription}</p>
        </Card>
      ) : (
        <>
          <div className="flex flex-col gap-4" data-testid="profile-posts-list">
            {items.map((item) => (
              <FeedPostCard key={item.postId} item={item} locale={locale} m={m} />
            ))}
          </div>

          <div aria-live="polite" className="sr-only">
            {liveMsg}
          </div>

          {loadMoreError && (
            <div data-testid="profile-load-more-error" className="flex flex-col gap-2">
              <MemberStatusBanner tone="error" message={`${m.msg.m03} ${loadMoreError}`} />
            </div>
          )}

          <div className="flex flex-col items-center gap-3 pt-2">
            {hasMore ? (
              <Button
                type="button"
                variant="secondary"
                disabled={loadingMore}
                aria-busy={loadingMore || undefined}
                data-testid="profile-load-more"
                onClick={() => void handleLoadMore()}
              >
                {loadingMore ? mc.loadingMore : mc.loadMore}
              </Button>
            ) : (
              <p
                data-testid="profile-posts-end"
                className="!m-0 font-mono text-xs font-medium text-ink-muted"
              >
                {mc.endOfList}
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
