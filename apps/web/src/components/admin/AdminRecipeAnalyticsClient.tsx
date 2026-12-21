'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnalyticsBarChart } from '@/components/admin/AnalyticsBarChart';
import {
  AnalyticsPeriodControls,
  type AnalyticsPeriodPreset,
} from '@/components/admin/AnalyticsPeriodControls';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import {
  fetchAdminRecipeAnalytics,
  formatFullVnDate,
  getVnTodayDateString,
  shiftIsoDate,
  type RecipeAnalyticsDetail,
} from '@/lib/admin/analytics';
import { AdminApiError } from '@/lib/admin/clientAuth';
import {
  ADMIN_DASHBOARD_ERROR_MESSAGE,
  ADMIN_DASHBOARD_TIMEZONE,
  formatDashboardCount,
  formatDashboardGeneratedAt,
} from '@/lib/admin/dashboard';
import { ADMIN_STATUS_META } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import { pickLocalizedName } from '@/lib/recipe/detail';

export function AdminRecipeAnalyticsClient({
  recipeId,
  initialData,
  initialError = null,
}: {
  recipeId: string;
  initialData?: RecipeAnalyticsDetail | null;
  initialError?: string | null;
}) {
  const adm = getAdminMessages();
  const a = adm.analytics;
  const hasInitial = initialData !== undefined || initialError !== null;
  const defaultToday = getVnTodayDateString();
  const [preset, setPreset] = useState<AnalyticsPeriodPreset>('7d');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [data, setData] = useState<RecipeAnalyticsDetail | null>(initialData ?? null);
  const [notFoundError, setNotFoundError] = useState(false);
  const [loading, setLoading] = useState<boolean>(!hasInitial);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [reloadNonce, setReloadNonce] = useState(0);
  const reqSeqRef = useRef(0);

  const triggerFetch = useCallback((nextFrom?: string, nextTo?: string) => {
    setLoading(true);
    setLoadError(null);
    setNotFoundError(false);
    setRange(nextFrom && nextTo ? { from: nextFrom, to: nextTo } : {});
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (hasInitial && reloadNonce === 0) return;
    const reqId = ++reqSeqRef.current;
    fetchAdminRecipeAnalytics(recipeId, range.from && range.to ? range : undefined)
      .then((res) => {
        if (reqId !== reqSeqRef.current) return;
        setData(res);
        setLoadError(null);
        setNotFoundError(false);
      })
      .catch((err) => {
        if (reqId !== reqSeqRef.current) return;
        setData(null);
        if (err instanceof AdminApiError && err.status === 404) {
          setNotFoundError(true);
          setLoadError(getAdminMessages().analytics.recipeNotFound);
          return;
        }
        if (err instanceof AdminApiError && err.status === 400) {
          setLoadError(err.errors[0]?.message || err.detail || ADMIN_DASHBOARD_ERROR_MESSAGE);
          return;
        }
        setLoadError(ADMIN_DASHBOARD_ERROR_MESSAGE);
      })
      .finally(() => {
        if (reqId === reqSeqRef.current) {
          setLoading(false);
        }
      });
  }, [hasInitial, recipeId, reloadNonce, range]);

  const effectiveFrom = data?.from ?? range.from ?? shiftIsoDate(defaultToday, -6);
  const effectiveTo = data?.to ?? range.to ?? defaultToday;

  const statusMeta = data
    ? (ADMIN_STATUS_META[data.recipe.status] ?? {
        label: data.recipe.status,
        badgeClass: 'bg-white',
      })
    : null;
  const cuisineLabel = data ? pickLocalizedName(data.recipe.cuisine, 'vi') : null;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/admin/analytics"
            className="inline-flex min-h-11 items-center justify-center border-2 border-black bg-white px-4 py-1.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {a.backToOverview}
          </Link>
          {statusMeta && (
            <span
              className={`inline-flex items-center border-2 border-black px-2.5 py-1 font-mono text-[11px] font-bold text-black ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
          )}
          {cuisineLabel && (
            <span className="inline-flex items-center border-2 border-black bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-black">
              {cuisineLabel}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/recipes/${encodeURIComponent(recipeId)}`}
            className="inline-flex min-h-11 items-center justify-center border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {a.openRecipe}
          </Link>
          <Button
            type="button"
            variant="secondary"
            disabled={loading}
            aria-busy={loading || undefined}
            onClick={() => triggerFetch(range.from, range.to)}
            className="px-4 py-2 text-xs"
          >
            {loading ? adm.common.refreshing : adm.common.refresh}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold break-words text-black lg:text-[36px] lg:leading-[44px]">
          {data ? data.recipe.title : a.recipeTitleFallback}
        </h1>
        <p className="!m-0 font-mono text-[13px] leading-5 font-medium break-all text-ink-muted">
          {formatMessage(a.recipeSubtitle, { id: recipeId })}
        </p>
      </div>

      {!notFoundError && (
        <AnalyticsPeriodControls
          activePreset={preset}
          customFrom={effectiveFrom}
          customTo={effectiveTo}
          disabled={loading}
          onSelectPreset={(nextPreset, from, to) => {
            setPreset(nextPreset);
            triggerFetch(from, to);
          }}
          onApplyCustomRange={(from, to) => {
            setPreset('custom');
            triggerFetch(from, to);
          }}
        />
      )}

      <p className="!m-0 font-mono text-xs leading-[18px] font-medium break-words text-ink-muted">
        {loading && !data ? (
          formatMessage(a.timezoneLoading, { timezone: ADMIN_DASHBOARD_TIMEZONE })
        ) : data ? (
          <>
            {formatMessage(a.periodLabelPrefix, {
              timezone: data.timezone,
              from: formatFullVnDate(data.from),
              to: formatFullVnDate(data.to),
            })}
            <time dateTime={data.generatedAt}>{formatDashboardGeneratedAt(data.generatedAt)}</time>
          </>
        ) : (
          formatMessage(a.timezonePrefix, { timezone: ADMIN_DASHBOARD_TIMEZONE })
        )}
      </p>

      {loading && !data && !loadError ? (
        <div className="flex flex-col gap-5" aria-busy="true" aria-label={a.loadingRecipeAria}>
          <div className="h-28 w-full max-w-[300px] rounded-nb border-3 border-black/30 bg-white motion-safe:animate-pulse" />
          <div className="h-60 w-full rounded-nb border-3 border-black/30 bg-white motion-safe:animate-pulse" />
        </div>
      ) : loadError ? (
        <Card className="flex flex-col gap-3">
          <ErrorState
            message={loadError}
            retryLabel={notFoundError ? undefined : adm.common.retry}
            onRetry={notFoundError ? undefined : () => triggerFetch(range.from, range.to)}
          />
          {notFoundError && (
            <div>
              <Link
                href="/admin/analytics"
                className="inline-flex min-h-11 items-center border-2 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
              >
                {a.backToOverviewFull}
              </Link>
            </div>
          )}
        </Card>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-[11px] leading-[17px] font-bold text-ink-muted">
                {a.kpiViews}
              </span>
              {data.measurementStatus === 'unmeasured' || data.totalViews === null ? (
                <>
                  <span
                    data-analytics-unmeasured="recipe-kpi"
                    className="inline-flex w-fit items-center gap-1.5 rounded-nb border-2 border-black bg-paper px-2.5 py-1 font-body text-base font-bold text-black"
                  >
                    <span aria-hidden="true">!</span>
                    <span>{a.unmeasuredBadge}</span>
                  </span>
                  <span className="font-mono text-[11px] leading-[17px] text-ink-muted">
                    {a.unmeasuredRecipeHint}
                  </span>
                </>
              ) : (
                <>
                  <span
                    data-analytics-recipe-views={String(data.totalViews)}
                    className="font-display text-[32px] leading-[40px] font-extrabold text-black lg:text-[36px] lg:leading-[44px]"
                  >
                    {formatDashboardCount(data.totalViews)}
                  </span>
                  <span className="font-mono text-[11px] leading-[17px] text-ink-muted">
                    {data.totalViews === 0
                      ? a.zeroViewsHint
                      : a.dedupeRuleHint}
                  </span>
                </>
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-[11px] leading-[17px] font-bold text-ink-muted">
                {a.noteLabel}
              </span>
              <span className="font-display text-lg leading-6 font-extrabold text-black">
                {a.noteHeading}
              </span>
              <span className="font-mono text-[11px] leading-[17px] text-ink-muted">
                {a.noteSub}
              </span>
            </div>
          </div>

          <AnalyticsBarChart
            measurementStatus={data.measurementStatus}
            daily={data.daily}
            timezone={data.timezone}
          />

          <div className="flex items-start gap-2.5 rounded-nb border-3 border-black bg-paper px-3 py-2.5 text-sm text-ink">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center border-2 border-black bg-yellow font-mono text-xs font-bold text-black"
            >
              i
            </span>
            <p className="!m-0 min-w-0 flex-1 font-body text-[15px] leading-[22px] text-black">
              {a.privacyNote}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
