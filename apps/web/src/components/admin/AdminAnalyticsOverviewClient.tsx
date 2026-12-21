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
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import {
  fetchAdminAnalyticsOverview,
  formatFullVnDate,
  getVnTodayDateString,
  shiftIsoDate,
  type AnalyticsOverview,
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

export function AdminAnalyticsOverviewClient({
  initialData,
  initialError = null,
}: {
  initialData?: AnalyticsOverview | null;
  initialError?: string | null;
}) {
  const hasInitial = initialData !== undefined || initialError !== null;
  const defaultToday = getVnTodayDateString();
  const [preset, setPreset] = useState<AnalyticsPeriodPreset>('7d');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [data, setData] = useState<AnalyticsOverview | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(!hasInitial);
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [reloadNonce, setReloadNonce] = useState(0);
  const reqSeqRef = useRef(0);

  const triggerFetch = useCallback((nextFrom?: string, nextTo?: string) => {
    setLoading(true);
    setLoadError(null);
    setRange(nextFrom && nextTo ? { from: nextFrom, to: nextTo } : {});
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (hasInitial && reloadNonce === 0) return;
    const reqId = ++reqSeqRef.current;
    fetchAdminAnalyticsOverview(range.from && range.to ? range : undefined)
      .then((res) => {
        if (reqId !== reqSeqRef.current) return;
        setData(res);
        setLoadError(null);
      })
      .catch((err) => {
        if (reqId !== reqSeqRef.current) return;
        setData(null);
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
  }, [hasInitial, reloadNonce, range]);

  const adm = getAdminMessages();
  const a = adm.analytics;
  const effectiveFrom = data?.from ?? range.from ?? shiftIsoDate(defaultToday, -6);
  const effectiveTo = data?.to ?? range.to ?? defaultToday;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black lg:text-[36px] lg:leading-[44px]">
            {a.overviewTitle}
          </h1>
          <p className="!m-0 font-mono text-[13px] leading-5 font-medium text-ink-muted">
            {a.overviewSubtitle}
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          disabled={loading}
          aria-busy={loading || undefined}
          onClick={() => triggerFetch(range.from, range.to)}
          className="w-full shrink-0 px-4 py-2 text-xs sm:w-auto"
        >
          {loading ? adm.common.refreshing : adm.common.refresh}
        </Button>
      </div>

      {/* Tabs Tổng quan / Thống kê lượt xem */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href="/admin"
          className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
        >
          {a.tabOverview}
        </Link>
        <span className="inline-flex min-h-11 items-center gap-1.5 rounded-nb border-2 border-black bg-yellow px-3.5 py-1.5 font-mono text-[13px] font-bold text-black shadow-nb-sm">
          <span aria-hidden="true">✓</span>
          <span>{a.tabAnalytics}</span>
        </span>
      </div>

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
        <div className="flex flex-col gap-5" aria-busy="true" aria-label={a.loadingOverviewAria}>
          <div className="h-28 w-full max-w-[300px] rounded-nb border-3 border-black/30 bg-white motion-safe:animate-pulse" />
          <div className="h-60 w-full rounded-nb border-3 border-black/30 bg-white motion-safe:animate-pulse" />
        </div>
      ) : loadError ? (
        <Card>
          <ErrorState
            message={loadError}
            retryLabel={adm.common.retry}
            onRetry={() => triggerFetch(range.from, range.to)}
          />
        </Card>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-[11px] leading-[17px] font-bold text-ink-muted">
                {a.kpiTotalViews}
              </span>
              {data.measurementStatus === 'unmeasured' || data.totalViews === null ? (
                <>
                  <span
                    data-analytics-unmeasured="kpi"
                    className="inline-flex w-fit items-center gap-1.5 rounded-nb border-2 border-black bg-paper px-2.5 py-1 font-body text-base font-bold text-black"
                  >
                    <span aria-hidden="true">!</span>
                    <span>{a.unmeasuredBadge}</span>
                  </span>
                  <span className="font-mono text-[11px] leading-[17px] text-ink-muted">
                    {a.unmeasuredHint}
                  </span>
                </>
              ) : (
                <>
                  <span
                    data-analytics-total-views={String(data.totalViews)}
                    className="font-display text-[32px] leading-[40px] font-extrabold text-black lg:text-[36px] lg:leading-[44px]"
                  >
                    {formatDashboardCount(data.totalViews)}
                  </span>
                  <span className="font-mono text-[11px] leading-[17px] text-ink-muted">
                    {data.totalViews === 0
                      ? a.zeroViewsHint
                      : a.validViewsHint}
                  </span>
                </>
              )}
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-[11px] leading-[17px] font-bold text-ink-muted">
                {formatMessage(a.periodCardHeading, { timezone: data.timezone })}
              </span>
              <span className="font-display text-xl leading-7 font-extrabold text-black">
                {formatFullVnDate(data.from)} – {formatFullVnDate(data.to)}
              </span>
              <span className="font-mono text-[11px] leading-[17px] break-all text-ink-muted">
                {formatMessage(a.utcRangeLine, {
                  start: data.rangeStartUtc,
                  end: data.rangeEndUtcExclusive,
                })}
              </span>
            </div>
          </div>

          <AnalyticsBarChart
            measurementStatus={data.measurementStatus}
            daily={data.daily}
            timezone={data.timezone}
          />

          <section
            aria-labelledby="analytics-top-recipes-heading"
            className="overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg"
          >
            <div className="border-b-2 border-black bg-yellow px-4 py-3 md:px-5">
              <h2
                id="analytics-top-recipes-heading"
                className="!m-0 font-display text-lg leading-[26px] font-bold text-ink md:text-xl"
              >
                {a.topRecipesHeading}
              </h2>
            </div>

            {data.topRecipes.length === 0 ? (
              <div className="p-5">
                <EmptyState message={a.emptyRecipes} />
              </div>
            ) : (
              <div className="divide-y-2 divide-black">
                {data.topRecipes.map((item, idx) => {
                  const statusMeta = ADMIN_STATUS_META[item.status] ?? {
                    label: item.status,
                    badgeClass: 'bg-white',
                  };
                  const detailHref = `/admin/analytics/${encodeURIComponent(item.id)}`;
                  const cuisineLabel = pickLocalizedName(item.cuisine, 'vi');

                  return (
                    <div
                      key={item.id}
                      className="flex flex-col gap-2.5 px-4 py-3 lg:flex-row lg:items-center lg:justify-between lg:gap-3"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="inline-flex shrink-0 items-center justify-center border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <Link
                            href={detailHref}
                            className="inline-flex min-h-11 items-center font-display text-base leading-[22px] font-bold break-words text-black no-underline hover:underline"
                          >
                            {item.title}
                          </Link>
                          <p className="!m-0 font-mono text-xs text-ink-muted">
                            {cuisineLabel ? `${cuisineLabel} · ` : ''}
                            {item.id}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center border-2 border-black px-2.5 py-1 font-mono text-[11px] font-bold text-black ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>

                        {item.measurementStatus === 'unmeasured' || item.views === null ? (
                          <span className="inline-flex items-center border-2 border-black bg-paper px-2.5 py-1 font-mono text-[11px] font-bold text-black">
                            {a.unmeasuredBadge}
                          </span>
                        ) : (
                          <span className="inline-flex items-center border-2 border-black bg-yellow px-2.5 py-1 font-mono text-[11px] font-bold text-black">
                            {formatMessage(a.viewsBadge, {
                              count: formatDashboardCount(item.views),
                            })}
                          </span>
                        )}

                        <Link
                          href={detailHref}
                          className="inline-flex min-h-11 items-center justify-center border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                        >
                          {a.viewRecipeAnalytics}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <p className="!m-0 font-body text-[13px] leading-[19px] text-ink-muted">
            {a.measurementDisclaimer}
          </p>
        </>
      ) : null}
    </div>
  );
}
