'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { MemberApiError } from '@/lib/member/client';
import type { MemberProfile } from '@/lib/member/types';
import { formatServingsLabel } from '@/lib/recipe/detail';
import {
  SUGGESTION_STATUSES,
  formatSuggestionRelativeTime,
  type SuggestionStatus,
} from '@/lib/suggestions/client';
import {
  formatQuantityValue,
  listIncomingQuantitySuggestions,
  pickQuantityRefName,
  type IncomingQuantitySuggestionItem,
} from '@/lib/suggestions/quantity';

type Props = {
  locale: Locale;
  m: Messages;
  member: MemberProfile | null;
};

type QueueAlert = {
  message: string;
  loginRequired?: boolean;
};

function mergeDeduplicatedIncoming(
  existing: readonly IncomingQuantitySuggestionItem[],
  incoming: readonly IncomingQuantitySuggestionItem[],
): IncomingQuantitySuggestionItem[] {
  const map = new Map<number, IncomingQuantitySuggestionItem>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export function IncomingQuantitySuggestionsClient({ locale, m, member }: Props) {
  const qs = m.quantitySuggestions;
  const cs = m.catalogSuggestions;
  const uid = useId();
  const nextPath = `/${locale}/suggestions/incoming`;
  const loginHref = `/${locale}/login?next=${encodeURIComponent(nextPath)}`;

  const [status, setStatus] = useState<SuggestionStatus>('open');
  const [items, setItems] = useState<IncomingQuantitySuggestionItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(Boolean(member));
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<QueueAlert | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<QueueAlert | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setNowMs(Date.now()), 0);
    return () => clearTimeout(timer);
  }, []);

  const load = useCallback(
    async (next?: string | null) => {
      if (!member) return;
      controllerRef.current?.abort();
      const abort = new AbortController();
      controllerRef.current = abort;
      const gen = ++genRef.current;

      if (next) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoading(true);
        setListError(null);
        setLoadMoreError(null);
      }

      try {
        const page = await listIncomingQuantitySuggestions(
          { status, cursor: next, size: 20, signal: abort.signal },
          locale,
        );
        if (gen !== genRef.current || abort.signal.aborted) return;
        setItems((prev) => (next ? mergeDeduplicatedIncoming(prev, page.items) : page.items));
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        if (gen !== genRef.current || abort.signal.aborted) return;
        const alert: QueueAlert =
          err instanceof MemberApiError && err.status === 401
            ? { message: qs.errors.unauthorized, loginRequired: true }
            : { message: qs.incoming.loadError };
        if (next) setLoadMoreError(alert);
        else setListError(alert);
      } finally {
        if (gen === genRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [member, status, locale, qs.errors.unauthorized, qs.incoming.loadError],
  );

  useEffect(() => {
    if (!member) return;
    const timer = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [member, load]);

  function switchTab(nextStatus: SuggestionStatus) {
    if (nextStatus === status) return;
    ++genRef.current;
    controllerRef.current?.abort();
    setItems([]);
    setCursor(null);
    setHasMore(false);
    setListError(null);
    setLoadMoreError(null);
    setLoading(true);
    setLoadingMore(false);
    setStatus(nextStatus);
  }

  if (!member) {
    return (
      <section className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
            {qs.incoming.heading}
          </h1>
          <p className="!m-0 font-body text-base leading-6 text-ink-muted">
            {qs.incoming.subtitle}
          </p>
        </div>

        <Card className="flex flex-col gap-4 shadow-nb-lg" data-testid="incoming-guest-card">
          <h2 className="!m-0 font-display text-xl font-bold text-black">
            {qs.incoming.guestTitle}
          </h2>
          <p className="!m-0 text-base text-ink-muted">{qs.incoming.guestHint}</p>
          <div>
            <Link
              href={loginHref}
              data-testid="incoming-guest-login"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-6 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
            >
              {cs.guestSignIn}
            </Link>
          </div>
        </Card>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[1120px] min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/${locale}/suggestions?tab=quantity`}
          className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
        >
          {qs.incoming.backToMyRequests}
        </Link>
      </div>

      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
          {qs.incoming.heading}
        </h1>
        <p className="!m-0 font-body text-base leading-6 text-ink-muted">
          {qs.incoming.subtitle}
        </p>
      </div>

      <div
        role="tablist"
        aria-label={qs.incoming.statusTabsLabel}
        className="flex flex-wrap gap-3"
      >
        {SUGGESTION_STATUSES.map((tabStatus, index) => {
          const selected = tabStatus === status;
          return (
            <button
              key={tabStatus}
              type="button"
              role="tab"
              id={`${uid}-tab-${tabStatus}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => {
                const nextIdx =
                  e.key === 'ArrowRight'
                    ? (index + 1) % SUGGESTION_STATUSES.length
                    : e.key === 'ArrowLeft'
                      ? (index - 1 + SUGGESTION_STATUSES.length) % SUGGESTION_STATUSES.length
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? SUGGESTION_STATUSES.length - 1
                          : -1;
                if (nextIdx < 0) return;
                e.preventDefault();
                const nextStatus = SUGGESTION_STATUSES[nextIdx];
                switchTab(nextStatus);
                const buttons = e.currentTarget.parentElement?.querySelectorAll('button');
                (buttons?.[nextIdx] as HTMLButtonElement | undefined)?.focus();
              }}
              onClick={() => switchTab(tabStatus)}
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-nb border-3 border-black px-4 py-2 font-mono text-sm font-bold text-black shadow-nb-sm ${
                selected ? 'bg-yellow' : 'bg-white hover:bg-paper'
              }`}
            >
              {selected ? `✓ ${qs.incoming.statuses[tabStatus]}` : qs.incoming.statuses[tabStatus]}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        aria-labelledby={`${uid}-tab-${status}`}
        className="flex min-w-0 flex-col gap-4"
      >
        {loading && (
          <Card aria-busy="true" className="flex flex-col gap-3 p-4">
            <p className="!m-0 font-mono text-sm text-ink-muted">{qs.incoming.loading}</p>
            <div className="h-16 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
            <div className="h-16 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
          </Card>
        )}

        {listError && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-4 text-sm text-ink wrap-anywhere"
          >
            <p className="!m-0 font-bold">⚠ {listError.message}</p>
            <div className="flex flex-wrap items-center gap-3">
              {listError.loginRequired && (
                <Link
                  href={loginHref}
                  className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3 py-2 font-mono text-xs font-bold text-black underline"
                >
                  {qs.errors.loginLink}
                </Link>
              )}
              <Button type="button" variant="secondary" onClick={() => void load()}>
                {m.common.retry}
              </Button>
            </div>
          </div>
        )}

        {!loading && !listError && items.length === 0 && (
          <Card className="p-5">
            <p className="!m-0 text-base text-ink-muted">{qs.incoming.empty}</p>
          </Card>
        )}

        {items.length > 0 && (
          <ul
            data-testid="incoming-suggestions-list"
            className="!m-0 grid min-w-0 list-none grid-cols-1 gap-4 !p-0 md:grid-cols-2"
          >
            {items.map((item) => {
              const submitterName =
                item.submitter.displayName?.trim() || qs.incoming.deletedAccount;
              const ingredientName =
                pickQuantityRefName(item.ingredient, locale) ?? item.ingredient.id;
              const beforeLabel = formatQuantityValue(
                item.base.amountText,
                item.base.unit,
                locale,
                qs.modal.noUnitOption,
              );
              const afterLabel = formatQuantityValue(
                item.proposed.amountText,
                item.proposed.unit,
                locale,
                qs.modal.noUnitOption,
              );
              const statusTone =
                item.status === 'accepted'
                  ? 'bg-green'
                  : item.status === 'open'
                    ? 'bg-yellow'
                    : item.status === 'rejected'
                      ? 'bg-error-bg border-red'
                      : 'bg-paper';

              return (
                <li key={item.id} className="min-w-0">
                  <Card className="flex min-w-0 flex-col gap-2.5 p-4 shadow-nb wrap-anywhere">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusTone}`}
                      >
                        {cs.list.statuses[item.status]}
                      </span>
                      <time dateTime={item.createdAt} className="font-mono text-xs text-ink-muted">
                        {formatSuggestionRelativeTime(item.createdAt, locale, nowMs)}
                      </time>
                    </div>

                    <p className="!m-0 font-display text-base font-bold text-black wrap-anywhere">
                      {item.postHidden ? (
                        <span className="inline-block rounded-nb border-2 border-red bg-error-bg px-2 py-0.5 font-mono text-xs text-ink">
                          {qs.incoming.postHidden}
                        </span>
                      ) : (
                        item.recipeTitle?.trim() ||
                        formatMessage(qs.myList.postFallbackTitle, { id: item.postId })
                      )}
                    </p>

                    <p className="!m-0 text-sm font-bold text-ink wrap-anywhere">
                      {ingredientName} · {formatServingsLabel(item.base.servings, m)}
                    </p>

                    <p className="!m-0 rounded-nb border-2 border-black bg-paper px-3 py-2 font-mono text-xs font-bold text-black wrap-anywhere">
                      {formatMessage(qs.myList.beforeToAfter, {
                        before: beforeLabel,
                        after: afterLabel,
                      })}
                    </p>

                    <p className="!m-0 text-sm text-ink wrap-anywhere">
                      <strong>{qs.incoming.submitterLabel}</strong> {submitterName}
                    </p>

                    {item.status === 'rejected' && item.decisionNote && (
                      <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-black wrap-anywhere">
                        <strong>{qs.myList.decisionNoteLabel}</strong> {item.decisionNote}
                      </p>
                    )}

                    <div>
                      <Link
                        href={`/${locale}/suggestions/incoming/${item.id}`}
                        data-testid={`incoming-detail-link-${item.id}`}
                        className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-paper px-3 py-2 font-mono text-xs font-bold text-black underline hover:bg-yellow"
                      >
                        {qs.incoming.detailLink}
                        {item.id}
                      </Link>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        {loadMoreError && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-3 text-sm text-ink wrap-anywhere"
          >
            <p className="!m-0 font-bold">⚠ {loadMoreError.message}</p>
            <div className="flex flex-wrap items-center gap-3">
              {loadMoreError.loginRequired && (
                <Link
                  href={loginHref}
                  className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3 py-2 font-mono text-xs font-bold text-black underline"
                >
                  {qs.errors.loginLink}
                </Link>
              )}
              {cursor && (
                <Button type="button" variant="secondary" onClick={() => void load(cursor)}>
                  {m.common.retry}
                </Button>
              )}
            </div>
          </div>
        )}

        {hasMore && cursor && (
          <div>
            <Button
              type="button"
              variant="secondary"
              aria-disabled={loadingMore}
              onClick={() => {
                if (!loadingMore) void load(cursor);
              }}
            >
              {loadingMore ? qs.incoming.loadingMore : qs.incoming.loadMore}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
