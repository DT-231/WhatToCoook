'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  ADMIN_DASHBOARD_ERROR_MESSAGE,
  ADMIN_DASHBOARD_TIMEZONE,
  ADMIN_DASHBOARD_UNAVAILABLE_LABEL,
  fetchAdminDashboard,
  formatDashboardCount,
  formatDashboardGeneratedAt,
  type AdminDashboardResponse,
  type RecipeStatusCounts,
} from '@/lib/admin/dashboard';
import { ADMIN_STATUS_META, formatAdminDateTime } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import { pickLocalizedName } from '@/lib/recipe/detail';

type StatusCardConfig = {
  key: keyof Pick<
    RecipeStatusCounts,
    'approved' | 'pendingReview' | 'draft' | 'rejected' | 'withdrawn'
  >;
  label: string;
  caption: string;
  href: string;
  highlight?: boolean;
};

const RECIPE_STATUS_CARDS: readonly StatusCardConfig[] = (() => {
  const cards = getAdminMessages().dashboard.statusCards;
  return [
    {
      key: 'approved',
      label: cards.approvedLabel,
      caption: cards.approvedCaption,
      href: '/admin/recipes?status=approved',
    },
    {
      key: 'pendingReview',
      label: cards.pendingLabel,
      caption: cards.pendingCaption,
      href: '/admin/review',
      highlight: true,
    },
    {
      key: 'draft',
      label: cards.draftLabel,
      caption: cards.draftCaption,
      href: '/admin/recipes?status=draft',
    },
    {
      key: 'rejected',
      label: cards.rejectedLabel,
      caption: cards.rejectedCaption,
      href: '/admin/recipes?status=rejected',
    },
    {
      key: 'withdrawn',
      label: cards.withdrawnLabel,
      caption: cards.withdrawnCaption,
      href: '/admin/recipes?status=withdrawn',
    },
  ];
})();

function DashboardBlockError({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  const adm = getAdminMessages();
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 rounded-nb border-3 border-red bg-error-bg p-4 text-ink sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-nb border-2 border-black bg-red font-mono text-xs font-bold text-black"
        >
          !
        </span>
        <p className="!m-0 font-body text-sm font-bold text-black">
          {ADMIN_DASHBOARD_ERROR_MESSAGE}
        </p>
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={onRetry}
        disabled={retrying}
        className="px-4 py-2 text-xs"
      >
        {adm.common.retry}
      </Button>
    </div>
  );
}

function SkeletonCards({ count, gridClassName }: { count: number; gridClassName: string }) {
  return (
    <div className={gridClassName} aria-busy="true" aria-label={getAdminMessages().dashboard.loadingAria}>
      {Array.from({ length: count }, (_, idx) => (
        <div
          key={idx}
          className="h-28 rounded-nb border-3 border-black/30 bg-white p-4 motion-safe:animate-pulse"
        />
      ))}
    </div>
  );
}

export function AdminOverview({
  username,
  initialDashboard,
  initialError = null,
}: {
  username: string;
  initialDashboard?: AdminDashboardResponse | null;
  initialError?: string | null;
}) {
  const hasInitialSnapshot = initialDashboard !== undefined || initialError !== null;
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(
    initialDashboard ?? null,
  );
  const [loadError, setLoadError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState<boolean>(!hasInitialSnapshot);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestSeqRef = useRef(0);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (hasInitialSnapshot && reloadNonce === 0) return;
    const reqId = ++requestSeqRef.current;
    fetchAdminDashboard()
      .then((fresh) => {
        if (reqId !== requestSeqRef.current) return;
        setDashboard(fresh);
        setLoadError(null);
      })
      .catch(() => {
        if (reqId !== requestSeqRef.current) return;
        setDashboard(null);
        setLoadError(ADMIN_DASHBOARD_ERROR_MESSAGE);
      })
      .finally(() => {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, [hasInitialSnapshot, reloadNonce]);

  const adm = getAdminMessages();
  const d = adm.dashboard;
  const recipesBlock = dashboard?.recipes;
  const catalogBlock = dashboard?.catalog;
  const recentBlock = dashboard?.recentEdits;
  const viewsBlock = dashboard?.views;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black lg:text-[36px] lg:leading-[44px]">
            {d.title}
          </h1>
          <p className="!m-0 font-mono text-[13px] leading-5 font-medium break-words text-ink-muted">
            {loading && !dashboard ? (
              d.loadingSubtitle
            ) : dashboard?.generatedAt ? (
              <>
                {d.updatedPrefix}{' '}
                <time dateTime={dashboard.generatedAt}>
                  {formatDashboardGeneratedAt(dashboard.generatedAt)}
                </time>{' '}
                · {dashboard.timezone || ADMIN_DASHBOARD_TIMEZONE}
              </>
            ) : (
              formatMessage(d.accountSubtitle, {
                username,
                timezone: ADMIN_DASHBOARD_TIMEZONE,
              })
            )}
          </p>
        </div>

        <Button
          type="button"
          variant="secondary"
          onClick={triggerReload}
          disabled={loading}
          aria-busy={loading || undefined}
          className="w-full shrink-0 px-4 py-2 text-xs sm:w-auto"
        >
          {loading ? adm.common.refreshing : adm.common.refresh}
        </Button>
      </div>

      <section aria-labelledby="dashboard-recipes-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="dashboard-recipes-heading"
              className="!m-0 font-display text-lg leading-tight font-extrabold text-black"
            >
              {d.recipesHeading}
            </h2>
            {recipesBlock?.status === 'ok' && (
              <span className="inline-flex items-center rounded-nb border-2 border-black bg-paper px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                {formatMessage(d.totalRecipes, {
                  count: formatDashboardCount(recipesBlock.data.total),
                })}
              </span>
            )}
          </div>
          <Link
            href="/admin/recipes"
            className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
          >
            {d.allRecipesLink}
          </Link>
        </div>

        {loading && !dashboard && !loadError ? (
          <SkeletonCards
            count={5}
            gridClassName="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
          />
        ) : loadError || recipesBlock?.status !== 'ok' ? (
          <DashboardBlockError onRetry={triggerReload} retrying={loading} />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {RECIPE_STATUS_CARDS.map((item) => {
              const count = recipesBlock.data[item.key];
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  className={[
                    'flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black p-4 text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)]',
                    item.highlight ? 'bg-yellow' : 'bg-white',
                  ].join(' ')}
                >
                  <span className="font-mono text-xs leading-[18px] font-bold text-ink-muted">
                    {item.label}
                  </span>
                  <span className="font-display text-[36px] leading-[44px] font-extrabold text-black lg:text-[40px] lg:leading-[48px]">
                    {formatDashboardCount(count)}
                  </span>
                  <span className="font-body text-[13px] leading-[19px] text-ink-muted">
                    {item.caption}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="dashboard-catalog-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="dashboard-catalog-heading"
            className="!m-0 font-display text-lg leading-tight font-extrabold text-black"
          >
            {d.catalogHeading}
          </h2>
          <Link
            href="/admin/catalog"
            className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
          >
            {d.manageCatalogLink}
          </Link>
        </div>

        {loading && !dashboard && !loadError ? (
          <SkeletonCards count={3} gridClassName="grid grid-cols-1 gap-4 sm:grid-cols-3" />
        ) : loadError || catalogBlock?.status !== 'ok' ? (
          <DashboardBlockError onRetry={triggerReload} retrying={loading} />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-xs leading-[18px] font-bold text-ink-muted">
                {d.ingredientsLabel}
              </span>
              <span className="font-display text-[36px] leading-[44px] font-extrabold text-black">
                {formatDashboardCount(catalogBlock.data.ingredients)}
              </span>
              <span className="font-body text-[13px] leading-[19px] text-ink-muted">
                {d.ingredientsCaption}
              </span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-xs leading-[18px] font-bold text-ink-muted">
                {d.unitsLabel}
              </span>
              <span className="font-display text-[36px] leading-[44px] font-extrabold text-black">
                {formatDashboardCount(catalogBlock.data.units)}
              </span>
              <span className="font-body text-[13px] leading-[19px] text-ink-muted">
                {d.unitsCaption}
              </span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb">
              <span className="font-mono text-xs leading-[18px] font-bold text-ink-muted">
                {d.cuisinesLabel}
              </span>
              <span className="font-display text-[36px] leading-[44px] font-extrabold text-black">
                {formatDashboardCount(catalogBlock.data.cuisines)}
              </span>
              <span className="font-body text-[13px] leading-[19px] text-ink-muted">
                {d.cuisinesCaption}
              </span>
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="dashboard-views-heading">
        {loadError && !dashboard ? (
          <DashboardBlockError onRetry={triggerReload} retrying={loading} />
        ) : loading && !dashboard ? (
          <SkeletonCards count={1} gridClassName="grid grid-cols-1 gap-3" />
        ) : viewsBlock?.status === 'error' ? (
          <DashboardBlockError onRetry={triggerReload} retrying={loading} />
        ) : viewsBlock?.status === 'ok' ? (
          <div className="flex flex-col gap-4 rounded-nb border-3 border-black bg-white p-4 shadow-nb md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-1">
                <h2
                  id="dashboard-views-heading"
                  className="!m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted"
                >
                  {formatMessage(d.viewsHeading, {
                    days: viewsBlock.windowDays,
                    timezone: viewsBlock.timezone || ADMIN_DASHBOARD_TIMEZONE,
                  })}
                </h2>
                <p className="!m-0 font-display text-[36px] leading-[44px] font-extrabold text-black">
                  {formatDashboardCount(viewsBlock.totalViews ?? 0)}
                </p>
                <p className="!m-0 font-body text-[13px] leading-[19px] text-ink-muted">
                  {d.viewsHint}
                </p>
              </div>
              <Link
                href="/admin/analytics"
                className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-lime px-4 py-2 font-display text-sm font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)]"
              >
                {d.openAnalyticsCta}
              </Link>
            </div>

            {viewsBlock.topRecipes && viewsBlock.topRecipes.length > 0 ? (
              <ul className="!m-0 flex list-none flex-col divide-y-2 divide-black/15 rounded-nb border-2 border-black bg-paper/45 !p-0">
                {viewsBlock.topRecipes.map((recipe) => {
                  const statusMeta = ADMIN_STATUS_META[recipe.status] ?? {
                    label: recipe.status,
                    badgeClass: 'bg-white',
                  };
                  return (
                    <li key={recipe.id}>
                      <Link
                        href={`/admin/analytics/${encodeURIComponent(recipe.id)}`}
                        className="flex min-h-11 items-center justify-between gap-3 px-3.5 py-2.5 text-ink no-underline transition-colors hover:bg-yellow/35"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="truncate font-display text-sm font-bold text-black">
                            {recipe.title}
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center rounded-nb border-2 border-black px-2 py-0.5 font-mono text-[11px] font-bold text-black ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-sm font-bold text-black">
                          {formatMessage(d.viewsCountSuffix, {
                            count: formatDashboardCount(recipe.views),
                          })}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="!m-0 font-body text-sm text-ink-muted">
                {formatMessage(d.noViewsInWindow, { days: viewsBlock.windowDays })}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="dashboard-views-heading"
                className="!m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted"
              >
                {formatMessage(d.viewsHeading, {
                  days: viewsBlock?.windowDays ?? 7,
                  timezone: viewsBlock?.timezone ?? ADMIN_DASHBOARD_TIMEZONE,
                })}
              </h2>
              <Link
                href="/admin/analytics"
                className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-paper px-3 py-1.5 font-display text-xs font-bold text-black no-underline hover:bg-yellow"
              >
                {d.openAnalyticsShort}
              </Link>
            </div>
            <div className="inline-flex w-fit items-center gap-2 rounded-nb border-2 border-black bg-paper px-3 py-1.5 text-black">
              <span aria-hidden="true" className="font-mono text-xs font-bold">
                !
              </span>
              <span className="font-body text-base font-bold">
                {ADMIN_DASHBOARD_UNAVAILABLE_LABEL}
              </span>
            </div>
            <p className="!m-0 font-body text-[13px] leading-[19px] text-ink-muted">
              {d.viewsUnavailableHint}
            </p>
          </div>
        )}
      </section>

      <section
        aria-labelledby="dashboard-recent-heading"
        className="overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-3 border-black bg-yellow px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="dashboard-recent-heading"
              className="!m-0 font-display text-lg leading-7 font-bold text-ink md:text-[22px]"
            >
              {d.recentHeading}
            </h2>
            {recentBlock?.status === 'ok' && (
              <span className="inline-flex items-center rounded-nb border-2 border-black bg-orange px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
                {formatMessage(d.recentCount, { count: recentBlock.data.length })}
              </span>
            )}
          </div>
          <Link
            href="/admin/recipes"
            className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
          >
            {d.viewRecipeListLink}
          </Link>
        </div>

        {loading && !dashboard && !loadError ? (
          <div className="flex flex-col gap-3 p-5" aria-busy="true" aria-label={d.loadingRecentAria}>
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-14 rounded-nb border-2 border-black/30 bg-paper motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : loadError || recentBlock?.status !== 'ok' ? (
          <div className="p-5">
            <DashboardBlockError onRetry={triggerReload} retrying={loading} />
          </div>
        ) : recentBlock.data.length === 0 ? (
          <div className="flex flex-col items-center gap-4 p-5 text-center">
            <EmptyState message={d.emptyRecipes} />
            <Link
              href="/admin/recipes/new"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
            >
              {d.createNewRecipe}
            </Link>
          </div>
        ) : (
          <>
            <div className="hidden lg:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b-2 border-black font-mono text-xs font-bold text-ink-muted uppercase">
                    <th scope="col" className="px-5 py-2.5">
                      {d.colRecipe}
                    </th>
                    <th scope="col" className="px-5 py-2.5">
                      {d.colGroup}
                    </th>
                    <th scope="col" className="px-5 py-2.5">
                      {d.colStatus}
                    </th>
                    <th scope="col" className="px-5 py-2.5">
                      {d.colUpdated}
                    </th>
                    <th scope="col" className="px-5 py-2.5 text-right">
                      {d.colActions}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-black">
                  {recentBlock.data.map((item) => {
                    const statusMeta = ADMIN_STATUS_META[item.status];
                    return (
                      <tr key={item.id} className="align-middle hover:bg-paper/45">
                        <td className="max-w-[320px] px-5 py-3">
                          <div className="font-body text-base leading-6 font-bold break-words text-black">
                            {item.title}
                          </div>
                          <div className="font-mono text-xs break-all text-ink-muted">
                            {item.id}
                          </div>
                        </td>
                        <td className="px-5 py-3 font-mono text-[13px] font-medium text-black">
                          {pickLocalizedName(item.cuisine, 'vi') ?? adm.common.unclassified}
                        </td>
                        <td className="px-5 py-3">
                          <span
                            className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </td>
                        <td className="px-5 py-3 font-mono text-[13px] text-ink-muted">
                          {formatAdminDateTime(item.updatedAt)}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Link
                            href={`/admin/recipes/${encodeURIComponent(item.id)}`}
                            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                          >
                            {d.viewAction}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="divide-y-2 divide-black lg:hidden">
              {recentBlock.data.map((item) => {
                const statusMeta = ADMIN_STATUS_META[item.status];
                return (
                  <article key={item.id} className="flex flex-col gap-2.5 px-4 py-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h3 className="!m-0 font-body text-base leading-6 font-bold break-words text-black">
                          {item.title}
                        </h3>
                        <p className="!m-0 font-mono text-xs break-all text-ink-muted">
                          {item.id}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>
                    <p className="!m-0 font-mono text-xs text-ink-muted">
                      {pickLocalizedName(item.cuisine, 'vi') ?? adm.common.unclassified} ·{' '}
                      {formatAdminDateTime(item.updatedAt)}
                    </p>
                    <Link
                      href={`/admin/recipes/${encodeURIComponent(item.id)}`}
                      className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                    >
                      {d.viewAction}
                    </Link>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      <Card className="flex flex-wrap items-center justify-between gap-3 shadow-nb">
        <div className="flex flex-col gap-0.5">
          <h2 className="!m-0 font-display text-lg font-bold text-black">{d.shortcutsHeading}</h2>
          <p className="!m-0 text-sm text-ink-muted">
            {d.shortcutsSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/admin/review"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {d.shortcutReview}
          </Link>
          <Link
            href="/admin/history"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {d.shortcutHistory}
          </Link>
          <Link
            href="/admin/recipes/new"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm"
          >
            {d.shortcutCreate}
          </Link>
        </div>
      </Card>
    </div>
  );
}
