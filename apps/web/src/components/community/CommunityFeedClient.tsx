'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { fetchFollowingFeed, fetchPublicFeed } from '@/lib/community/client';
import type { FeedPageResponse, MemberFeedItemDto, PublicFeedItemDto } from '@/lib/community/types';
import { mergeDeduplicatedFeedItems } from '@/lib/community/validation';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import { FeedPostCard } from './FeedPostCard';

export type CommunityTab = 'explore' | 'following';

export function resolveCommunityTabMove(
  key: string,
  currentIndex: number,
  total: number,
): number | null {
  if (total <= 0) return null;
  if (key === 'ArrowRight') return (currentIndex + 1) % total;
  if (key === 'ArrowLeft') return (currentIndex - 1 + total) % total;
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  return null;
}

type Props = {
  locale: Locale;
  m: Messages;
  initialTab: CommunityTab;
  initialExplore: FeedPageResponse<PublicFeedItemDto> | null;
  initialExploreError: boolean;
};

export function CommunityFeedClient({
  locale,
  m,
  initialTab,
  initialExplore,
  initialExploreError,
}: Props) {
  const router = useRouter();
  const { member } = useMemberSession();
  const mc = m.community;

  const [activeTab, setActiveTab] = useState<CommunityTab>(initialTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Explore state (SSR page 1 + client load more)
  const [exploreItems, setExploreItems] = useState<PublicFeedItemDto[]>(
    () => initialExplore?.items ?? [],
  );
  const [exploreCursor, setExploreCursor] = useState<string | null>(
    () => initialExplore?.nextCursor ?? null,
  );
  const [exploreHasMore, setExploreHasMore] = useState<boolean>(
    () => initialExplore?.hasMore ?? false,
  );
  const [exploreLoadingInitial, setExploreLoadingInitial] = useState(false);
  const [exploreLoadingMore, setExploreLoadingMore] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(() =>
    initialExploreError ? m.msg.m03 : null,
  );
  const [exploreLoadMoreError, setExploreLoadMoreError] = useState<string | null>(null);
  const [exploreLiveMsg, setExploreLiveMsg] = useState('');
  const exploreInFlightRef = useRef(false);
  const exploreAbortRef = useRef<AbortController | null>(null);
  const exploreGenRef = useRef(0);

  // Following state (member-only client fetch)
  const [followingItems, setFollowingItems] = useState<MemberFeedItemDto[]>([]);
  const [followingCursor, setFollowingCursor] = useState<string | null>(null);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [followingLoadedOnce, setFollowingLoadedOnce] = useState(false);
  const [followingLoadingInitial, setFollowingLoadingInitial] = useState(
    () => initialTab === 'following',
  );
  const [followingLoadingMore, setFollowingLoadingMore] = useState(false);
  const [followingError, setFollowingError] = useState<string | null>(null);
  const [followingLoadMoreError, setFollowingLoadMoreError] = useState<string | null>(null);
  const [followingLiveMsg, setFollowingLiveMsg] = useState('');
  const [followingRetryNonce, setFollowingRetryNonce] = useState(0);
  const followingInFlightRef = useRef(false);
  const followingAbortRef = useRef<AbortController | null>(null);
  const followingGenRef = useRef(0);

  const handleRetryFollowingFirstPage = useCallback(() => {
    setFollowingLoadingInitial(true);
    setFollowingError(null);
    setFollowingLoadMoreError(null);
    setFollowingRetryNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (activeTab !== 'following' || !member || followingLoadedOnce) {
      return;
    }
    followingAbortRef.current?.abort();
    const controller = new AbortController();
    followingAbortRef.current = controller;
    const gen = ++followingGenRef.current;

    void fetchFollowingFeed({ locale, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || gen !== followingGenRef.current) return;
        setFollowingItems(res.items);
        setFollowingCursor(res.nextCursor);
        setFollowingHasMore(res.hasMore);
        setFollowingLoadedOnce(true);
        setFollowingError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || gen !== followingGenRef.current) return;
        if (err instanceof MemberApiError && err.status === 401) {
          router.replace(
            `/${locale}/login?next=${encodeURIComponent(`/${locale}/community?tab=following`)}&expired=1`,
          );
          return;
        }
        setFollowingError(formatMemberErrorMessage(err, locale));
      })
      .finally(() => {
        if (!controller.signal.aborted && gen === followingGenRef.current) {
          setFollowingLoadingInitial(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [activeTab, member, followingLoadedOnce, followingRetryNonce, locale, router]);

  useEffect(() => {
    return () => {
      exploreAbortRef.current?.abort();
      followingAbortRef.current?.abort();
    };
  }, []);

  function switchTab(nextTab: CommunityTab) {
    if (nextTab === activeTab) return;
    // Hủy request đang chạy của tab rời đi để phản hồi muộn không làm trộn state.
    if (nextTab === 'explore') {
      followingAbortRef.current?.abort();
      followingGenRef.current += 1;
      followingInFlightRef.current = false;
      setFollowingLoadingMore(false);
    } else {
      exploreAbortRef.current?.abort();
      exploreGenRef.current += 1;
      exploreInFlightRef.current = false;
      setExploreLoadingMore(false);
      if (member && !followingLoadedOnce) {
        setFollowingLoadingInitial(true);
        setFollowingError(null);
      }
    }
    setActiveTab(nextTab);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const targetUrl =
        nextTab === 'following' ? `/${locale}/community?tab=following` : `/${locale}/community`;
      window.history.replaceState(window.history.state, '', targetUrl);
    }
  }

  function handleRetryExploreFirstPage() {
    exploreAbortRef.current?.abort();
    const controller = new AbortController();
    exploreAbortRef.current = controller;
    const gen = ++exploreGenRef.current;

    setExploreLoadingInitial(true);
    setExploreError(null);
    setExploreLoadMoreError(null);

    void fetchPublicFeed({ locale, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted || gen !== exploreGenRef.current) return;
        setExploreItems(res.items);
        setExploreCursor(res.nextCursor);
        setExploreHasMore(res.hasMore);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || gen !== exploreGenRef.current) return;
        setExploreError(formatMemberErrorMessage(err, locale));
      })
      .finally(() => {
        if (!controller.signal.aborted && gen === exploreGenRef.current) {
          setExploreLoadingInitial(false);
        }
      });
  }

  async function handleExploreLoadMore() {
    if (!exploreHasMore || !exploreCursor || exploreLoadingMore || exploreInFlightRef.current) {
      return;
    }
    exploreInFlightRef.current = true;
    exploreAbortRef.current?.abort();
    const controller = new AbortController();
    exploreAbortRef.current = controller;
    const gen = ++exploreGenRef.current;

    setExploreLoadingMore(true);
    setExploreLoadMoreError(null);
    setExploreLiveMsg(mc.loadingMoreLive);

    try {
      const res = await fetchPublicFeed({
        cursor: exploreCursor,
        locale,
        signal: controller.signal,
      });
      if (controller.signal.aborted || gen !== exploreGenRef.current) return;
      setExploreItems((prev) => mergeDeduplicatedFeedItems(prev, res.items));
      setExploreCursor(res.nextCursor);
      setExploreHasMore(res.hasMore);
      setExploreLiveMsg(formatMessage(mc.loadedMoreLive, { count: res.items.length }));
    } catch (err) {
      if (controller.signal.aborted || gen !== exploreGenRef.current) return;
      setExploreLoadMoreError(formatMemberErrorMessage(err, locale));
      setExploreLiveMsg('');
    } finally {
      if (gen === exploreGenRef.current) {
        exploreInFlightRef.current = false;
        setExploreLoadingMore(false);
      }
    }
  }

  async function handleFollowingLoadMore() {
    if (
      !member ||
      !followingHasMore ||
      !followingCursor ||
      followingLoadingMore ||
      followingInFlightRef.current
    ) {
      return;
    }
    followingInFlightRef.current = true;
    followingAbortRef.current?.abort();
    const controller = new AbortController();
    followingAbortRef.current = controller;
    const gen = ++followingGenRef.current;

    setFollowingLoadingMore(true);
    setFollowingLoadMoreError(null);
    setFollowingLiveMsg(mc.loadingMoreLive);

    try {
      const res = await fetchFollowingFeed({
        cursor: followingCursor,
        locale,
        signal: controller.signal,
      });
      if (controller.signal.aborted || gen !== followingGenRef.current) return;
      setFollowingItems((prev) => mergeDeduplicatedFeedItems(prev, res.items));
      setFollowingCursor(res.nextCursor);
      setFollowingHasMore(res.hasMore);
      setFollowingLiveMsg(formatMessage(mc.loadedMoreLive, { count: res.items.length }));
    } catch (err) {
      if (controller.signal.aborted || gen !== followingGenRef.current) return;
      if (err instanceof MemberApiError && err.status === 401) {
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/community?tab=following`)}&expired=1`,
        );
        return;
      }
      setFollowingLoadMoreError(formatMemberErrorMessage(err, locale));
      setFollowingLiveMsg('');
    } finally {
      if (gen === followingGenRef.current) {
        followingInFlightRef.current = false;
        setFollowingLoadingMore(false);
      }
    }
  }

  const tabs: Array<{ id: CommunityTab; label: string; tabElId: string; panelElId: string }> = [
    {
      id: 'explore',
      label: mc.tabExplore,
      tabElId: 'community-tab-explore',
      panelElId: 'community-panel-explore',
    },
    {
      id: 'following',
      label: mc.tabFollowing,
      tabElId: 'community-tab-following',
      panelElId: 'community-panel-following',
    },
  ];

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    const nextIdx = resolveCommunityTabMove(e.key, idx, tabs.length);
    if (nextIdx === null) return;
    e.preventDefault();
    const target = tabs[nextIdx];
    if (!target) return;
    tabRefs.current[nextIdx]?.focus();
    switchTab(target.id);
  }

  const followingLoginHref = `/${locale}/login?next=${encodeURIComponent(`/${locale}/community?tab=following`)}`;
  const followingRegisterHref = `/${locale}/register?next=${encodeURIComponent(`/${locale}/community?tab=following`)}`;

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6">
      <section className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-tight font-extrabold text-black md:text-[34px]">
          {mc.heading}
        </h1>
        <p className="!m-0 font-body text-[15px] text-ink-muted">{mc.subtitle}</p>
      </section>

      <Card className="flex flex-col gap-3 p-4 shadow-nb sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden="true"
            className={`grid size-11 shrink-0 place-items-center border-3 border-black font-mono text-lg font-bold text-black ${
              member ? 'bg-yellow' : 'bg-white'
            }`}
          >
            {member ? Array.from(member.displayName.trim())[0]?.toUpperCase() || '?' : '?'}
          </div>
          <p className="!m-0 min-w-0 font-body text-[15px] text-ink-muted">
            {member
              ? formatMessage(mc.composerMemberPrompt, { name: member.displayName })
              : mc.composerGuestPrompt}
          </p>
        </div>

        <Link
          href={member ? `/${locale}/posts/new` : `/${locale}/login?next=${encodeURIComponent(`/${locale}/community`)}`}
          data-testid="community-composer-cta"
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none"
        >
          {member ? mc.composerMemberCta : mc.composerGuestCta}
        </Link>
      </Card>

      <div
        role="tablist"
        aria-label={mc.tabsLabel}
        className="flex flex-wrap items-center gap-2"
      >
        {tabs.map((tab, idx) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={tab.tabElId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={tab.panelElId}
              tabIndex={isSelected ? 0 : -1}
              data-testid={`community-tab-${tab.id}`}
              onClick={() => switchTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black px-4 py-2 font-mono text-[13px] shadow-nb-sm transition-colors duration-(--dur) ease-(--ease) motion-reduce:transition-none ${
                isSelected ? 'bg-yellow font-bold text-black' : 'bg-white font-medium text-black hover:bg-paper'
              }`}
            >
              {isSelected ? `✓ ${tab.label}` : tab.label}
            </button>
          );
        })}
      </div>

      {/* Tabpanel Khám phá */}
      <section
        id="community-panel-explore"
        role="tabpanel"
        aria-labelledby="community-tab-explore"
        hidden={activeTab !== 'explore'}
        className="flex flex-col gap-4"
      >
        {exploreLoadingInitial ? (
          <div aria-busy="true" aria-label={mc.exploreLoadingAria} className="flex flex-col gap-4">
            <div className="h-44 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
            <div className="h-44 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
          </div>
        ) : exploreError ? (
          <Card role="alert" data-testid="explore-load-error" className="flex flex-col gap-3 border-red bg-error-bg shadow-nb">
            <p className="!m-0 font-body text-base font-bold text-ink">{m.msg.m03}</p>
            <p className="!m-0 font-body text-sm text-ink-muted">{mc.loadErrorHint}</p>
            <div>
              <Button
                type="button"
                variant="primary"
                data-testid="explore-retry-btn"
                onClick={handleRetryExploreFirstPage}
              >
                {m.common.retry}
              </Button>
            </div>
          </Card>
        ) : exploreItems.length === 0 ? (
          <Card data-testid="explore-empty" className="flex flex-col items-start gap-3 shadow-nb">
            <h2 className="!m-0 font-display text-xl font-extrabold text-black">
              {mc.exploreEmptyTitle}
            </h2>
            <p className="!m-0 font-body text-[15px] text-ink-muted">{m.msg.m02}</p>
            <p className="!m-0 font-body text-[15px] text-ink-muted">
              {mc.exploreEmptyDescription}
            </p>
            <Link
              href={`/${locale}`}
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
            >
              {mc.exploreEmptyCta}
            </Link>
          </Card>
        ) : (
          <>
            <div className="flex flex-col gap-4" data-testid="explore-feed-list">
              {exploreItems.map((item) => (
                <FeedPostCard key={item.postId} item={item} locale={locale} m={m} />
              ))}
            </div>

            <div aria-live="polite" className="sr-only">
              {exploreLiveMsg}
            </div>

            {exploreLoadMoreError && (
              <div data-testid="explore-load-more-error" className="flex flex-col gap-2">
                <MemberStatusBanner tone="error" message={`${m.msg.m03} ${exploreLoadMoreError}`} />
              </div>
            )}

            <div className="flex flex-col items-center gap-3 pt-2">
              {exploreHasMore ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={exploreLoadingMore}
                  aria-busy={exploreLoadingMore || undefined}
                  data-testid="explore-load-more"
                  onClick={() => void handleExploreLoadMore()}
                >
                  {exploreLoadingMore ? mc.loadingMore : mc.loadMore}
                </Button>
              ) : (
                <Card
                  data-testid="explore-end"
                  className="flex w-full flex-col items-start gap-3 shadow-nb"
                >
                  <p className="!m-0 font-display text-lg font-extrabold text-black">
                    {mc.endOfList}
                  </p>
                  <Link
                    href={`/${locale}`}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
                  >
                    {mc.endOfListCta}
                  </Link>
                </Card>
              )}
            </div>
          </>
        )}
      </section>

      {/* Tabpanel Đang theo dõi */}
      <section
        id="community-panel-following"
        role="tabpanel"
        aria-labelledby="community-tab-following"
        hidden={activeTab !== 'following'}
        className="flex flex-col gap-4"
      >
        {!member ? (
          <Card data-testid="following-guest-prompt" className="flex flex-col items-start gap-3 shadow-nb">
            <h2 className="!m-0 font-display text-xl font-extrabold text-black">
              {m.msg.m05}
            </h2>
            <p className="!m-0 font-body text-[15px] text-ink-muted">
              {mc.followingGuestTitle}
            </p>
            <div className="flex flex-wrap gap-2.5">
              <Link
                href={followingLoginHref}
                data-testid="following-signin-link"
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:shadow-nb"
              >
                {mc.followingGuestSignIn}
              </Link>
              <Link
                href={followingRegisterHref}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
              >
                {mc.followingGuestRegister}
              </Link>
            </div>
          </Card>
        ) : followingLoadingInitial ? (
          <div aria-busy="true" aria-label={mc.followingLoadingAria} className="flex flex-col gap-4">
            <div className="h-44 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
            <div className="h-44 rounded-nb border-3 border-black bg-white p-5 shadow-nb motion-safe:animate-pulse" />
          </div>
        ) : followingError ? (
          <Card role="alert" data-testid="following-load-error" className="flex flex-col gap-3 border-red bg-error-bg shadow-nb">
            <p className="!m-0 font-body text-base font-bold text-ink">{m.msg.m03}</p>
            <p className="!m-0 font-body text-sm text-ink-muted">{followingError}</p>
            <div>
              <Button
                type="button"
                variant="primary"
                data-testid="following-retry-btn"
                onClick={handleRetryFollowingFirstPage}
              >
                {m.common.retry}
              </Button>
            </div>
          </Card>
        ) : followingItems.length === 0 ? (
          <Card data-testid="following-empty" className="flex flex-col items-start gap-3 shadow-nb">
            <h2 className="!m-0 font-display text-xl font-extrabold text-black">
              {mc.followingEmptyTitle}
            </h2>
            <p className="!m-0 font-body text-[15px] text-ink-muted">{m.msg.m02}</p>
            <p className="!m-0 font-body text-[15px] text-ink-muted">
              {mc.followingEmptyDescription}
            </p>
            <Button
              type="button"
              variant="primary"
              data-testid="following-go-explore-btn"
              onClick={() => switchTab('explore')}
            >
              {mc.followingEmptyCta}
            </Button>
          </Card>
        ) : (
          <>
            <div className="flex flex-col gap-4" data-testid="following-feed-list">
              {followingItems.map((item) => (
                <FeedPostCard key={item.postId} item={item} locale={locale} m={m} />
              ))}
            </div>

            <div aria-live="polite" className="sr-only">
              {followingLiveMsg}
            </div>

            {followingLoadMoreError && (
              <div data-testid="following-load-more-error" className="flex flex-col gap-2">
                <MemberStatusBanner tone="error" message={`${m.msg.m03} ${followingLoadMoreError}`} />
              </div>
            )}

            <div className="flex flex-col items-center gap-3 pt-2">
              {followingHasMore ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={followingLoadingMore}
                  aria-busy={followingLoadingMore || undefined}
                  data-testid="following-load-more"
                  onClick={() => void handleFollowingLoadMore()}
                >
                  {followingLoadingMore ? mc.loadingMore : mc.loadMore}
                </Button>
              ) : (
                <Card
                  data-testid="following-end"
                  className="flex w-full flex-col items-start gap-3 shadow-nb"
                >
                  <p className="!m-0 font-display text-lg font-extrabold text-black">
                    {mc.endOfList}
                  </p>
                  <Link
                    href={`/${locale}`}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
                  >
                    {mc.endOfListCta}
                  </Link>
                </Card>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
