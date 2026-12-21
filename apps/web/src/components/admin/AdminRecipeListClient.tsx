'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminWithdrawModal } from '@/components/admin/AdminWithdrawModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Toast } from '@/components/ui/Toast';
import { formatDashboardCount } from '@/lib/admin/dashboard';
import { AdminApiError } from '@/lib/admin/clientAuth';
import {
  ADMIN_STATUS_META,
  formatAdminDateTime,
  listAdminRecipes,
  parseAdminRecipeStatusFilter,
  transitionAdminRecipeStatus,
  type AdminRecipeListItem,
  type AdminRecipeStatus,
} from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { pickLocalizedName } from '@/lib/recipe/detail';

const PAGE_SIZE = 20;

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: AdminRecipeStatus | ''; label: string }> = (() => {
  const adm = getAdminMessages();
  return [
    { value: '', label: adm.recipes.filterAll },
    { value: 'draft', label: adm.status.draft },
    { value: 'pending_review', label: adm.status.pending_review },
    { value: 'approved', label: adm.status.approved },
    { value: 'rejected', label: adm.status.rejected },
    { value: 'withdrawn', label: adm.status.withdrawn },
  ];
})();

const actionLinkClass =
  'inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-white px-3.5 py-2 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-paper hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)]';

function formatRecipeViews7d(views7d: number | null | undefined): string {
  return typeof views7d === 'number' && Number.isFinite(views7d)
    ? formatDashboardCount(views7d)
    : '—';
}

type Props = {
  catalog: PublicCatalog | null;
  initialStatus?: AdminRecipeStatus | '';
};

export function AdminRecipeListClient({ catalog, initialStatus = '' }: Props) {
  const normalizedInitialStatus = parseAdminRecipeStatusFilter(initialStatus);
  return (
    <AdminRecipeListClientInner
      key={normalizedInitialStatus || 'all'}
      catalog={catalog}
      initialStatus={normalizedInitialStatus}
    />
  );
}

function AdminRecipeListClientInner({
  catalog,
  initialStatus,
}: {
  catalog: PublicCatalog | null;
  initialStatus: AdminRecipeStatus | '';
}) {
  const adm = getAdminMessages();
  const r = adm.recipes;
  const [statusFilter, setStatusFilter] = useState<AdminRecipeStatus | ''>(initialStatus);
  const [cuisineId, setCuisineId] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<AdminRecipeListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const [withdrawTarget, setWithdrawTarget] = useState<AdminRecipeListItem | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestCounterRef = useRef(0);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const reqId = ++requestCounterRef.current;
    listAdminRecipes({
      status: statusFilter,
      cuisineId: cuisineId || undefined,
      q: committedQuery || undefined,
      page,
      size: PAGE_SIZE,
    })
      .then((res) => {
        if (reqId !== requestCounterRef.current) return;
        setItems(res.items);
        setTotal(res.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (reqId !== requestCounterRef.current) return;
        const recipeAdm = getAdminMessages();
        if (err instanceof AdminApiError && err.status === 401) {
          setLoadError(recipeAdm.common.sessionExpiredReload);
          return;
        }
        setLoadError(
          err instanceof AdminApiError && err.status === 400
            ? err.detail
            : recipeAdm.recipes.loadError,
        );
      })
      .finally(() => {
        if (reqId === requestCounterRef.current) {
          setLoading(false);
        }
      });
  }, [statusFilter, cuisineId, committedQuery, page, reloadNonce]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setLoadError(null);
    setPage(0);
    setCommittedQuery(searchInput.trim());
    setReloadNonce((n) => n + 1);
  }

  function handleClearFilters() {
    setLoading(true);
    setLoadError(null);
    setStatusFilter('');
    setCuisineId('');
    setSearchInput('');
    setCommittedQuery('');
    setPage(0);
    setReloadNonce((n) => n + 1);
  }

  async function handleConfirmWithdraw(reason: string) {
    if (!withdrawTarget || actionBusyId) return;
    setWithdrawError(null);
    setActionBusyId(withdrawTarget.id);
    try {
      await transitionAdminRecipeStatus(withdrawTarget.id, {
        to: 'withdrawn',
        version: withdrawTarget.version,
        reason: reason || undefined,
      });
      const title = withdrawTarget.title;
      setWithdrawTarget(null);
      setToast({
        tone: 'success',
        message: formatMessage(r.withdrawSuccess, { title }),
      });
      triggerReload();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setWithdrawError(adm.common.sessionExpiredAction);
      } else if (err instanceof AdminApiError && err.status === 409) {
        setWithdrawError(r.withdrawConflict);
        triggerReload();
      } else {
        setWithdrawError(
          err instanceof AdminApiError
            ? err.detail
            : r.withdrawError,
        );
      }
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleRestoreToDraft(item: AdminRecipeListItem) {
    if (actionBusyId) return;
    setToast(null);
    setActionBusyId(item.id);
    try {
      await transitionAdminRecipeStatus(item.id, {
        to: 'draft',
        version: item.version,
      });
      setToast({
        tone: 'success',
        message: formatMessage(r.restoreSuccess, { title: item.title }),
      });
      triggerReload();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) return;
      if (err instanceof AdminApiError && err.status === 409) {
        setToast({
          tone: 'error',
          message: r.restoreConflict,
        });
        triggerReload();
      } else {
        setToast({
          tone: 'error',
          message:
            err instanceof AdminApiError
              ? err.detail
              : r.restoreError,
        });
      }
    } finally {
      setActionBusyId(null);
    }
  }

  const hasActiveFilters = Boolean(statusFilter || cuisineId || committedQuery);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
            {r.title}
          </h1>
          <p className="!m-0 font-mono text-xs text-ink-muted">
            {loading ? r.loadingList : formatMessage(r.countText, { count: total })}
          </p>
        </div>

        <Link
          href="/admin/recipes/new"
          className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-ink bg-orange px-5 py-2.5 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] sm:w-auto"
        >
          {r.createButton}
        </Link>
      </div>

      {toast && <Toast tone={toast.tone} message={toast.message} />}

      <form onSubmit={handleSearchSubmit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:gap-0">
            <label htmlFor="admin-recipe-search" className="sr-only">
              {r.searchLabel}
            </label>
            <input
              id="admin-recipe-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={r.searchPlaceholder}
              className="min-h-11 min-w-0 flex-1 rounded-nb border-3 border-ink bg-white px-3.5 py-2.5 text-base text-ink shadow-nb-sm focus-visible:shadow-nb sm:rounded-r-none"
            />
            <Button
              type="submit"
              variant="primary"
              className="sm:rounded-l-none sm:border-l-0"
            >
              {adm.common.search}
            </Button>
          </div>

          <div className="flex flex-col gap-1 lg:w-[240px]">
            <label htmlFor="admin-recipe-cuisine-filter" className="sr-only">
              {r.cuisineFilterLabel}
            </label>
            <select
              id="admin-recipe-cuisine-filter"
              value={cuisineId}
              onChange={(e) => {
                setLoading(true);
                setLoadError(null);
                setCuisineId(e.target.value);
                setPage(0);
              }}
              className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2.5 font-body text-sm font-bold text-ink shadow-nb-sm focus-visible:shadow-nb"
            >
              <option value="">{r.cuisineAllOption}</option>
              {(catalog?.cuisines ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {pickLocalizedName(c, 'vi') ?? c.id}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={r.statusFilterGroupLabel}>
          {STATUS_FILTER_OPTIONS.map((opt) => {
            const active = statusFilter === opt.value;
            return (
              <button
                key={opt.value || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (active && page === 0) return;
                  setLoading(true);
                  setLoadError(null);
                  setStatusFilter(opt.value);
                  setPage(0);
                }}
                className={[
                  'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-nb border-3 border-ink px-4 py-2 font-mono text-sm font-bold text-ink',
                  active ? 'bg-yellow shadow-nb-sm' : 'bg-white hover:bg-paper',
                ].join(' ')}
              >
                {active && <span aria-hidden="true">✓</span>}
                <span>{opt.label}</span>
              </button>
            );
          })}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-ink bg-paper px-3.5 py-2 font-mono text-xs font-bold text-ink hover:bg-white"
            >
              {adm.common.clearFilter}
            </button>
          )}
        </div>
      </form>

      {loading ? (
        <Card className="flex flex-col gap-3 p-4" aria-busy="true" aria-label={r.loadingListAria}>
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-16 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse"
            />
          ))}
        </Card>
      ) : loadError ? (
        <Card>
          <ErrorState
            message={loadError}
            retryLabel={adm.common.retry}
            onRetry={() => triggerReload()}
          />
        </Card>
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-4 text-center">
          <EmptyState
            message={
              hasActiveFilters
                ? r.emptyFiltered
                : r.emptyAll
            }
          />
          {hasActiveFilters ? (
            <Button type="button" variant="secondary" onClick={handleClearFilters}>
              {adm.common.clearFilter}
            </Button>
          ) : (
            <Link
              href="/admin/recipes/new"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-orange px-5 py-2.5 font-display text-sm font-bold text-ink no-underline shadow-nb"
            >
              {r.createFirst}
            </Link>
          )}
        </Card>
      ) : (
        <>
          {/* Bảng desktop >= 1024px */}
          <div className="hidden overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-3 border-black bg-yellow font-mono text-xs font-bold tracking-wider text-black uppercase">
                  <th scope="col" className="px-4 py-3">
                    {r.colName}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {r.colGroup}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {r.colStatus}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    {r.colViews7d}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {r.colUpdated}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    {r.colActions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-ink">
                {items.map((item) => {
                  const statusMeta = ADMIN_STATUS_META[item.status] ?? {
                    label: item.status,
                    badgeClass: 'bg-white',
                  };
                  const busy = actionBusyId === item.id;
                  const editHref = `/admin/recipes/${encodeURIComponent(item.id)}`;
                  const previewHref = `/admin/recipes/${encodeURIComponent(item.id)}/preview`;
                  const analyticsHref = `/admin/analytics/${encodeURIComponent(item.id)}`;
                  const views7dText = formatRecipeViews7d(item.views7d);
                  const viewsMeasured = typeof item.views7d === 'number' && Number.isFinite(item.views7d);

                  return (
                    <tr key={item.id} className="align-middle hover:bg-paper/45">
                      <td className="max-w-[280px] px-4 py-3">
                        <div className="font-display text-base leading-snug font-bold break-words text-ink">
                          {item.title}
                        </div>
                        <div className="font-mono text-xs break-all text-ink-muted">
                          {item.id}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-ink">
                        {pickLocalizedName(item.cuisine, 'vi') ?? adm.common.unclassified}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                      <td
                        className="px-4 py-3 text-right font-mono text-sm font-bold text-ink"
                        title={
                          viewsMeasured
                            ? formatMessage(r.views7dTooltip, { count: views7dText })
                            : r.views7dUnmeasuredTooltip
                        }
                      >
                        <Link
                          href={analyticsHref}
                          className="inline-flex min-h-11 items-center justify-end px-1 text-ink no-underline underline-offset-2 hover:underline"
                          aria-label={
                            viewsMeasured
                              ? formatMessage(r.views7dAria, {
                                  title: item.title,
                                  count: views7dText,
                                })
                              : formatMessage(r.views7dUnmeasuredAria, { title: item.title })
                          }
                        >
                          {views7dText}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-muted">
                        {formatAdminDateTime(item.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          <Link href={editHref} className={actionLinkClass}>
                            {r.actionEdit}
                          </Link>
                          <Link href={previewHref} className={actionLinkClass}>
                            {r.actionPreview}
                          </Link>
                          <Link href={analyticsHref} className={actionLinkClass}>
                            {r.actionAnalytics}
                          </Link>
                          {item.status === 'pending_review' && (
                            <Link
                              href={`/admin/review/${encodeURIComponent(item.id)}`}
                              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-yellow px-3.5 py-2 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb-sm hover:bg-orange"
                            >
                              {r.actionReview}
                            </Link>
                          )}
                          {item.status === 'approved' && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => {
                                setWithdrawError(null);
                                setWithdrawTarget(item);
                              }}
                              className="px-3.5 py-2 text-sm shadow-nb-sm"
                            >
                              {r.actionWithdraw}
                            </Button>
                          )}
                          {(item.status === 'withdrawn' || item.status === 'rejected') && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={busy}
                              aria-busy={busy || undefined}
                              onClick={() => void handleRestoreToDraft(item)}
                              className="px-3.5 py-2 text-sm shadow-nb-sm"
                            >
                              {busy
                                ? r.actionRestoring
                                : item.status === 'withdrawn'
                                  ? r.actionRestoreWithdrawn
                                  : r.actionMoveToDraft}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Danh sách thẻ 375px / 768px */}
          <div className="divide-y-2 divide-ink overflow-hidden rounded-nb border-3 border-ink bg-white shadow-nb lg:hidden">
            {items.map((item) => {
              const statusMeta = ADMIN_STATUS_META[item.status] ?? {
                label: item.status,
                badgeClass: 'bg-white',
              };
              const busy = actionBusyId === item.id;
              const editHref = `/admin/recipes/${encodeURIComponent(item.id)}`;
              const previewHref = `/admin/recipes/${encodeURIComponent(item.id)}/preview`;
              const analyticsHref = `/admin/analytics/${encodeURIComponent(item.id)}`;
              const views7dText = formatRecipeViews7d(item.views7d);
              const viewsMeasured = typeof item.views7d === 'number' && Number.isFinite(item.views7d);

              return (
                <article key={item.id} className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h2 className="!m-0 font-display text-base leading-snug font-extrabold break-words text-ink">
                        {item.title}
                      </h2>
                      <p className="!m-0 mt-0.5 font-mono text-xs break-all text-ink-muted">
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
                    {viewsMeasured
                      ? formatMessage(r.mobileViewsMeasured, { count: views7dText })
                      : r.mobileViewsUnmeasured}{' '}
                    · {formatAdminDateTime(item.updatedAt)}
                  </p>

                  <div className="flex flex-wrap gap-2">
                    <Link href={editHref} className={actionLinkClass}>
                      {r.actionEdit}
                    </Link>
                    <Link href={previewHref} className={actionLinkClass}>
                      {r.actionPreview}
                    </Link>
                    <Link href={analyticsHref} className={actionLinkClass}>
                      {r.actionAnalytics}
                    </Link>
                    {item.status === 'pending_review' && (
                      <Link
                        href={`/admin/review/${encodeURIComponent(item.id)}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-yellow px-3.5 py-2 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb-sm hover:bg-orange"
                      >
                        {r.actionReview}
                      </Link>
                    )}
                    {item.status === 'approved' && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          setWithdrawError(null);
                          setWithdrawTarget(item);
                        }}
                        className="px-3.5 py-2 text-sm shadow-nb-sm"
                      >
                        {r.actionWithdraw}
                      </Button>
                    )}
                    {(item.status === 'withdrawn' || item.status === 'rejected') && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        aria-busy={busy || undefined}
                        onClick={() => void handleRestoreToDraft(item)}
                        className="px-3.5 py-2 text-sm shadow-nb-sm"
                      >
                        {busy
                          ? r.actionRestoring
                          : item.status === 'withdrawn'
                            ? r.actionRestoreWithdrawn
                            : r.actionMoveToDraft}
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label={r.paginationLabel}
              className="flex flex-wrap items-center justify-between gap-3 pt-1"
            >
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {formatMessage(adm.common.pageSummary, {
                  page: page + 1,
                  totalPages,
                  total,
                  unit: r.unitLabel,
                })}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page === 0}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => Math.max(0, p - 1));
                  }}
                  className="px-4 py-2 text-sm"
                >
                  {adm.common.prevPage}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page + 1 >= totalPages}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => p + 1);
                  }}
                  className="px-4 py-2 text-sm"
                >
                  {adm.common.nextPage}
                </Button>
              </div>
            </nav>
          )}
        </>
      )}

      <AdminWithdrawModal
        open={Boolean(withdrawTarget)}
        targetKey={withdrawTarget?.id ?? ''}
        recipeTitle={withdrawTarget?.title ?? ''}
        submitting={Boolean(withdrawTarget && actionBusyId === withdrawTarget.id)}
        errorMessage={withdrawError}
        onConfirm={handleConfirmWithdraw}
        onCancel={() => {
          setWithdrawError(null);
          setWithdrawTarget(null);
        }}
      />
    </div>
  );
}
