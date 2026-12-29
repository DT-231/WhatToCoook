'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { formatServingsLabel } from '@/lib/recipe/detail';
import { formatSuggestionRelativeTime } from '@/lib/suggestions/client';
import {
  formatQuantityValue,
  pickQuantityRefName,
  type MyQuantitySuggestionItem,
} from '@/lib/suggestions/quantity';

export type QuantityListAlert = {
  message: string;
  loginRequired?: boolean;
  canRetry?: boolean;
};

type Props = {
  locale: Locale;
  m: Messages;
  items: readonly MyQuantitySuggestionItem[];
  loadingInitial: boolean;
  hasLoaded?: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  nextCursor: string | null;
  listError: QuantityListAlert | null;
  loadMoreError: QuantityListAlert | null;
  loginHref: string;
  nowMs: number | null;
  onRetryInitial: () => void;
  onLoadMore: (cursor: string) => void;
};

function QuantityListAlertBox({
  alert,
  loginLabel,
  retryLabel,
  loginHref,
  onRetry,
}: {
  alert: QuantityListAlert;
  loginLabel: string;
  retryLabel: string;
  loginHref: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-ink wrap-anywhere"
    >
      <p className="!m-0 font-medium">⚠ {alert.message}</p>
      {alert.loginRequired && (
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-ink underline"
        >
          {loginLabel}
        </Link>
      )}
      {alert.canRetry && onRetry && (
        <div>
          <Button type="button" variant="secondary" onClick={onRetry} className="px-4 py-2 text-xs">
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function MyQuantitySuggestionsTab({
  locale,
  m,
  items,
  loadingInitial,
  hasLoaded = true,
  loadingMore,
  hasMore,
  nextCursor,
  listError,
  loadMoreError,
  loginHref,
  nowMs,
  onRetryInitial,
  onLoadMore,
}: Props) {
  const cs = m.catalogSuggestions;
  const qs = m.quantitySuggestions;

  if (loadingInitial || (!hasLoaded && !listError)) {
    return (
      <Card aria-busy="true" className="flex flex-col gap-3 p-4">
        <p className="!m-0 font-mono text-sm text-ink-muted">{qs.myList.loading}</p>
        <div className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
        <div className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
      </Card>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {listError && (
        <QuantityListAlertBox
          alert={listError}
          loginLabel={cs.errors.loginLink}
          retryLabel={cs.list.retry}
          loginHref={loginHref}
          onRetry={onRetryInitial}
        />
      )}

      {!listError && items.length === 0 && (
        <Card className="p-5">
          <p className="!m-0 text-base text-ink-muted">{qs.myList.empty}</p>
        </Card>
      )}

      {items.length > 0 && (
        <ul
          data-testid="my-quantity-suggestions-list"
          className="!m-0 grid min-w-0 list-none grid-cols-1 gap-4 !p-0"
        >
          {items.map((item) => {
            const ingredientLabel = pickQuantityRefName(item.ingredient, locale) ?? item.ingredient.id;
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusTone}`}
                      >
                        {cs.list.statuses[item.status]}
                      </span>
                      <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                        {formatServingsLabel(item.base.servings, m)}
                      </span>
                    </div>
                    <time dateTime={item.createdAt} className="font-mono text-xs text-ink-muted">
                      {formatSuggestionRelativeTime(item.createdAt, locale, nowMs)}
                    </time>
                  </div>

                  <p className="!m-0 text-base font-bold text-black wrap-anywhere">
                    {ingredientLabel}
                  </p>

                  <p className="!m-0 rounded-nb border-2 border-black bg-paper px-3 py-2 font-mono text-sm font-bold text-black wrap-anywhere">
                    {formatMessage(qs.myList.beforeToAfter, {
                      before: beforeLabel,
                      after: afterLabel,
                    })}
                  </p>

                  {item.postAvailable ? (
                    <div>
                      <Link
                        href={`/${locale}/posts/${item.postId}`}
                        className="inline-flex min-h-11 items-center font-body text-sm font-bold text-black underline wrap-anywhere"
                      >
                        {item.recipeTitle?.trim() ||
                          formatMessage(qs.myList.postFallbackTitle, { id: item.postId })}
                      </Link>
                    </div>
                  ) : (
                    <p
                      data-testid={`quantity-post-unavailable-${item.id}`}
                      className="!m-0 text-sm font-medium text-ink-muted"
                    >
                      {qs.myList.postUnavailable}
                    </p>
                  )}

                  {item.status === 'accepted' && (
                    <p className="!m-0 rounded-nb border-2 border-black bg-green/30 px-3 py-2 text-sm text-black wrap-anywhere">
                      <strong>{qs.myList.appliedValueLabel}</strong> {afterLabel}
                    </p>
                  )}

                  {item.status === 'rejected' && item.decisionNote && (
                    <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-black wrap-anywhere">
                      <strong>{qs.myList.decisionNoteLabel}</strong> {item.decisionNote}
                    </p>
                  )}

                  {item.status === 'obsolete' && (
                    <div className="flex flex-col gap-2 rounded-nb border-2 border-black bg-paper px-3 py-2.5 text-sm text-ink">
                      <p className="!m-0 wrap-anywhere">{qs.myList.obsoleteExplanation}</p>
                      {item.postAvailable && (
                        <div>
                          <Link
                            href={`/${locale}/posts/${item.postId}`}
                            className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
                          >
                            {qs.myList.reopenPostToSuggest}
                          </Link>
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {loadMoreError && (
        <QuantityListAlertBox
          alert={loadMoreError}
          loginLabel={cs.errors.loginLink}
          retryLabel={cs.list.retry}
          loginHref={loginHref}
          onRetry={() => {
            if (nextCursor) onLoadMore(nextCursor);
          }}
        />
      )}

      {hasMore && nextCursor && (
        <div>
          <Button
            type="button"
            variant="secondary"
            aria-disabled={loadingMore}
            onClick={() => {
              if (!loadingMore) onLoadMore(nextCursor);
            }}
          >
            {loadingMore ? qs.myList.loadingMore : qs.myList.loadMore}
          </Button>
        </div>
      )}
    </div>
  );
}
