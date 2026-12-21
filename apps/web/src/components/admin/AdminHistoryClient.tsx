'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminAuditDetailModal } from '@/components/admin/AdminAuditDetailModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import {
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_TARGET_FILTER_OPTIONS,
  formatAuditAction,
  formatAuditTargetType,
  listAdminAuditLogs,
  type AuditLogEntry,
} from '@/lib/admin/audit';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { formatAdminDateTime } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';

const PAGE_SIZE = 20;

export function AdminHistoryClient() {
  const adm = getAdminMessages();
  const h = adm.history;
  const [targetType, setTargetType] = useState('');
  const [actorInput, setActorInput] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [committedActor, setCommittedActor] = useState('');
  const [committedAction, setCommittedAction] = useState('');
  const [committedFrom, setCommittedFrom] = useState('');
  const [committedTo, setCommittedTo] = useState('');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestCounterRef = useRef(0);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const reqId = ++requestCounterRef.current;
    listAdminAuditLogs({
      targetType: targetType || undefined,
      actor: committedActor || undefined,
      action: committedAction || undefined,
      from: committedFrom || undefined,
      to: committedTo || undefined,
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
        const historyAdm = getAdminMessages();
        if (err instanceof AdminApiError && err.status === 401) {
          setLoadError(historyAdm.common.sessionExpiredReload);
          return;
        }
        setLoadError(
          err instanceof AdminApiError && err.status === 400
            ? err.detail
            : historyAdm.history.loadError,
        );
      })
      .finally(() => {
        if (reqId === requestCounterRef.current) {
          setLoading(false);
        }
      });
  }, [targetType, committedActor, committedAction, committedFrom, committedTo, page, reloadNonce]);

  function handleFilterSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (fromDate && toDate && fromDate > toDate) {
      setFilterError(h.dateRangeError);
      return;
    }
    setFilterError(null);
    setLoading(true);
    setLoadError(null);
    setPage(0);
    setCommittedActor(actorInput.trim());
    setCommittedAction(actionFilter);
    setCommittedFrom(fromDate);
    setCommittedTo(toDate);
    setReloadNonce((n) => n + 1);
  }

  function handleClearFilters() {
    setFilterError(null);
    setLoading(true);
    setLoadError(null);
    setTargetType('');
    setActorInput('');
    setActionFilter('');
    setFromDate('');
    setToDate('');
    setCommittedActor('');
    setCommittedAction('');
    setCommittedFrom('');
    setCommittedTo('');
    setPage(0);
    setReloadNonce((n) => n + 1);
  }

  const hasActiveFilters = Boolean(
    targetType || committedActor || committedAction || committedFrom || committedTo,
  );
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-2xl leading-tight font-extrabold text-ink md:text-3xl">
          {h.title}
        </h1>
        <p className="!m-0 font-mono text-xs text-ink-muted">
          {h.subtitlePrefix}{' '}
          {loading ? h.loadingCount : formatMessage(h.countText, { count: total })}
        </p>
      </div>

      {/* Lọc theo loại đối tượng (Figma 35:328) */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label={h.targetFilterGroup}
      >
        {AUDIT_TARGET_FILTER_OPTIONS.map((opt) => {
          const active = targetType === opt.value;
          return (
            <button
              key={opt.value || 'all'}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setLoading(true);
                setLoadError(null);
                setTargetType(opt.value);
                setPage(0);
              }}
              className={[
                'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-nb border-2 border-black px-3.5 py-2 font-mono text-xs font-bold text-black shadow-nb-sm',
                active ? 'bg-yellow' : 'bg-white hover:bg-paper',
              ].join(' ')}
            >
              {active && <span aria-hidden="true">✓</span>}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      {/* Bộ lọc chi tiết: người, hành động, từ ngày, đến ngày */}
      <form onSubmit={handleFilterSubmit} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="flex flex-col gap-1">
            <label htmlFor="audit-actor" className="font-mono text-xs font-bold text-ink">
              {h.actorLabel}
            </label>
            <input
              id="audit-actor"
              type="search"
              value={actorInput}
              onChange={(e) => setActorInput(e.target.value)}
              placeholder={h.actorPlaceholder}
              className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2 text-sm text-ink shadow-nb-sm focus-visible:shadow-nb"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-action" className="font-mono text-xs font-bold text-ink">
              {h.actionLabel}
            </label>
            <select
              id="audit-action"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2 text-sm font-bold text-ink shadow-nb-sm focus-visible:shadow-nb"
            >
              {AUDIT_ACTION_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-from" className="font-mono text-xs font-bold text-ink">
              {h.fromLabel}
            </label>
            <input
              id="audit-from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                if (filterError) setFilterError(null);
              }}
              className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2 text-sm text-ink shadow-nb-sm focus-visible:shadow-nb"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="audit-to" className="font-mono text-xs font-bold text-ink">
              {h.toLabel}
            </label>
            <input
              id="audit-to"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                if (filterError) setFilterError(null);
              }}
              className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2 text-sm text-ink shadow-nb-sm focus-visible:shadow-nb"
            />
          </div>

          <div className="flex items-end gap-2">
            <Button type="submit" variant="primary" className="flex-1 px-4 py-2 text-sm">
              {h.filterSubmit}
            </Button>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="secondary"
                onClick={handleClearFilters}
                className="px-3 py-2 text-xs"
              >
                {h.clearFilterShort}
              </Button>
            )}
          </div>
        </div>

        {filterError && (
          <p role="alert" className="!m-0 rounded-nb border-2 border-red bg-red-tint px-3 py-2 text-sm text-ink">
            ⚠ {filterError}
          </p>
        )}
      </form>

      {loading ? (
        <Card className="flex flex-col gap-3 p-4" aria-busy="true" aria-label={h.loadingAria}>
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse"
            />
          ))}
        </Card>
      ) : loadError ? (
        <Card>
          <ErrorState message={loadError} retryLabel={adm.common.retry} onRetry={triggerReload} />
        </Card>
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-4 text-center">
          <EmptyState
            message={
              hasActiveFilters
                ? h.emptyFiltered
                : h.emptyAll
            }
          />
          {hasActiveFilters && (
            <Button type="button" variant="secondary" onClick={handleClearFilters}>
              {adm.common.clearFilter}
            </Button>
          )}
        </Card>
      ) : (
        <>
          {/* Bảng Desktop >= 1024px (Figma 35:339) */}
          <div className="hidden overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-black bg-yellow font-mono text-xs font-bold tracking-wider text-ink uppercase">
                  <th scope="col" className="px-4 py-2.5">
                    {h.colTime}
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    {h.colActor}
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    {h.colTarget}
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    {h.colAction}
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    {h.colNote}
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    {h.colDiff}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-black">
                {items.map((entry) => {
                  const targetLabel = formatAuditTargetType(entry.targetType);
                  const actionLabel = formatAuditAction(entry.action);
                  const note = entry.reason || entry.summary || '—';
                  return (
                    <tr key={entry.id} className="align-middle hover:bg-paper/45">
                      <td className="px-4 py-3 font-mono text-xs whitespace-nowrap text-black">
                        {formatAdminDateTime(entry.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-bold break-words text-black">
                        {entry.actor}
                      </td>
                      <td className="max-w-[260px] px-4 py-3">
                        <div className="font-body text-sm font-bold break-words text-black">
                          {targetLabel}: {entry.targetId}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-medium text-black">
                          {actionLabel}
                        </span>
                      </td>
                      <td className="max-w-[240px] px-4 py-3 text-sm break-words text-ink-muted">
                        {note}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedEntry(entry)}
                          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold whitespace-nowrap text-black shadow-nb-sm hover:bg-yellow"
                        >
                          {h.detailButton}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Danh sách thẻ 375px / 768px (Figma 71:4616, 35:441) */}
          <div className="divide-y-2 divide-black overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg lg:hidden">
            {items.map((entry) => {
              const targetLabel = formatAuditTargetType(entry.targetType);
              const actionLabel = formatAuditAction(entry.action);
              const note = entry.reason || entry.summary;

              return (
                <article key={entry.id} className="flex flex-col gap-2 px-4 py-3.5">
                  <h2 className="!m-0 font-body text-base leading-snug font-bold break-words text-black">
                    {targetLabel}: {entry.targetId}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-medium text-black">
                      {actionLabel}
                    </span>
                    {entry.changedFields.length > 0 && (
                      <span className="inline-flex items-center rounded-nb border-2 border-black bg-green px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                        {formatMessage(h.changedFieldsCount, {
                          count: entry.changedFields.length,
                        })}
                      </span>
                    )}
                  </div>

                  <p className="!m-0 font-mono text-xs break-words text-ink-muted">
                    {entry.actor} · {formatAdminDateTime(entry.createdAt)}
                  </p>

                  {note && (
                    <p className="!m-0 text-sm break-words text-ink-muted">
                      {formatMessage(h.reasonPrefix, { note })}
                    </p>
                  )}

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setSelectedEntry(entry)}
                      className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black shadow-nb-sm hover:bg-yellow"
                    >
                      {h.mobileDetailButton}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label={h.paginationLabel}
              className="flex flex-wrap items-center justify-between gap-3 pt-1"
            >
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {formatMessage(adm.common.pageSummary, {
                  page: page + 1,
                  totalPages,
                  total,
                  unit: h.unitLabel,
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

      <AdminAuditDetailModal entry={selectedEntry} onClose={() => setSelectedEntry(null)} />
    </div>
  );
}
