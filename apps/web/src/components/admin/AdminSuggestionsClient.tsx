'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { formatAdminDateTime } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import {
  SUGGESTION_STATUSES,
  listAdminSuggestions,
  type AdminSuggestionItem,
  type SuggestionKind,
  type SuggestionStatus,
} from '@/lib/suggestions/client';

function mergeDeduplicatedAdminSuggestions(
  existing: readonly AdminSuggestionItem[],
  incoming: readonly AdminSuggestionItem[],
): AdminSuggestionItem[] {
  const map = new Map<number, AdminSuggestionItem>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export function AdminSuggestionsClient() {
  const adm = getAdminMessages();
  const s = adm.suggestions;
  const uid = useId();

  const [status, setStatus] = useState<SuggestionStatus>('open');
  const [kind, setKind] = useState<SuggestionKind | ''>('');
  const [items, setItems] = useState<AdminSuggestionItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [login, setLogin] = useState(false);

  const genRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  const load = useCallback(
    async (next?: string | null) => {
      controllerRef.current?.abort();
      const abort = new AbortController();
      controllerRef.current = abort;
      const current = ++genRef.current;
      busyRef.current = true;
      setLoading(true);
      setError('');
      setLogin(false);

      try {
        const page = await listAdminSuggestions({
          status,
          kind,
          cursor: next,
          size: 20,
          signal: abort.signal,
        });
        if (current !== genRef.current || abort.signal.aborted) return;
        setItems((prev) =>
          next ? mergeDeduplicatedAdminSuggestions(prev, page.items) : page.items,
        );
        setCursor(page.nextCursor);
        setMore(page.hasMore);
      } catch (err) {
        if (current === genRef.current && !abort.signal.aborted) {
          setError(s.loadFailed);
          setLogin(err instanceof AdminApiError && err.status === 401);
        }
      } finally {
        if (current === genRef.current) {
          busyRef.current = false;
          setLoading(false);
        }
      }
    },
    [status, kind, s.loadFailed],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => {
      clearTimeout(timer);
      controllerRef.current?.abort();
    };
  }, [load]);

  function resetForFilterChange() {
    ++genRef.current;
    controllerRef.current?.abort();
    setItems([]);
    setCursor(null);
    setMore(false);
    setLoading(true);
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-2xl leading-tight font-extrabold text-black md:text-3xl">
          {s.title}
        </h1>
        <p className="!m-0 text-base text-ink-muted">{s.subtitle}</p>
      </div>

      <div role="tablist" aria-label={s.statusTabsLabel} className="flex flex-wrap gap-3">
        {SUGGESTION_STATUSES.map((tabStatus, index) => (
          <Button
            key={tabStatus}
            role="tab"
            aria-selected={tabStatus === status}
            variant={tabStatus === status ? 'primary' : 'secondary'}
            onKeyDown={(e) => {
              const nextIdx =
                e.key === 'ArrowRight'
                  ? (index + 1) % SUGGESTION_STATUSES.length
                  : e.key === 'ArrowLeft'
                    ? (index + SUGGESTION_STATUSES.length - 1) % SUGGESTION_STATUSES.length
                    : e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? SUGGESTION_STATUSES.length - 1
                        : -1;
              if (nextIdx < 0) return;
              e.preventDefault();
              const nextStatus = SUGGESTION_STATUSES[nextIdx];
              if (tabStatus !== nextStatus) {
                resetForFilterChange();
                setStatus(nextStatus);
              }
              const buttons = e.currentTarget.parentElement?.querySelectorAll('button');
              (buttons?.[nextIdx] as HTMLButtonElement | undefined)?.focus();
            }}
            onClick={() => {
              if (tabStatus !== status) {
                resetForFilterChange();
                setStatus(tabStatus);
              }
            }}
          >
            {s.statuses[tabStatus]}
          </Button>
        ))}
      </div>

      <label htmlFor={`${uid}-kind`} className="flex flex-wrap items-center gap-3 font-body font-bold text-black">
        <span>{s.kindLabel}</span>
        <select
          id={`${uid}-kind`}
          value={kind}
          onChange={(e) => {
            resetForFilterChange();
            setKind(e.target.value as SuggestionKind | '');
          }}
          className="min-h-11 rounded-nb border-3 border-ink bg-white px-3 py-2 font-body text-sm font-medium text-black shadow-nb-sm"
        >
          <option value="">{s.allKinds}</option>
          <option value="new_ingredient">{s.kinds.new_ingredient}</option>
          <option value="rename_ingredient">{s.kinds.rename_ingredient}</option>
          <option value="rename_unit">{s.kinds.rename_unit}</option>
        </select>
      </label>

      {loading && (
        <div
          aria-busy="true"
          className="min-h-11 rounded-nb border-3 border-ink bg-paper p-4 font-mono text-sm text-ink"
        >
          {s.loading}
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <Card className="p-5">
          <p className="!m-0 text-base text-ink-muted">{s.empty}</p>
        </Card>
      )}

      {items.length > 0 && (
        <ul className="!m-0 grid min-w-0 list-none gap-4 !p-0 md:grid-cols-2">
          {items.map((item) => {
            const submitterName = item.submitter?.displayName || s.deletedAccount;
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
                    <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                      {s.kinds[item.kind]}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusTone}`}
                    >
                      {s.statusBadges[item.status]}
                    </span>
                  </div>

                  {item.kind === 'new_ingredient' ? (
                    <div className="flex flex-col gap-0.5">
                      <p className="!m-0 text-base font-bold text-black wrap-anywhere">
                        {s.viPrefix} {item.proposedValue}
                      </p>
                      {item.proposedValueEn && (
                        <p className="!m-0 text-sm text-ink-muted wrap-anywhere">
                          {s.enPrefix} {item.proposedValueEn}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      <p className="!m-0 text-base font-bold text-black wrap-anywhere">
                        {item.proposedValue}
                        {item.lang ? ` (${item.lang.toUpperCase()})` : ''}
                      </p>
                      {item.targetId && (
                        <p className="!m-0 font-mono text-xs text-ink-muted wrap-anywhere">
                          {s.idPrefix} {item.targetId}
                        </p>
                      )}
                      {item.baseValue && (
                        <p className="!m-0 text-sm text-ink-muted wrap-anywhere">
                          {s.currentValuePrefix} {item.baseValue}
                        </p>
                      )}
                    </div>
                  )}

                  {item.duplicateOpenCount > 0 && (
                    <p className="!m-0 font-mono text-xs font-bold text-ink">
                      {formatMessage(s.duplicateCount, { count: item.duplicateOpenCount })}
                    </p>
                  )}

                  <p className="!m-0 text-sm text-ink wrap-anywhere">
                    {s.submitterLabel} {submitterName}
                  </p>

                  <time dateTime={item.createdAt} className="font-mono text-xs text-ink-muted">
                    {formatAdminDateTime(item.createdAt)}
                  </time>

                  <div>
                    <Link
                      href={`/admin/suggestions/${item.id}`}
                      className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-paper px-3 py-2 font-mono text-xs font-bold text-black underline"
                    >
                      {s.detailLink}
                      {item.id}
                    </Link>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-4 text-sm text-ink wrap-anywhere"
        >
          <p className="!m-0 font-bold">⚠ {error}</p>
          <div className="flex flex-wrap items-center gap-3">
            {login && (
              <Link
                className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3 py-2 font-mono text-xs font-bold text-black underline"
                href={buildAdminLoginHref('/admin/suggestions', true)}
              >
                {s.login}
              </Link>
            )}
            <Button type="button" onClick={() => void load(cursor)}>
              {s.retry}
            </Button>
          </div>
        </div>
      )}

      {more && (
        <div>
          <Button
            type="button"
            variant="secondary"
            aria-disabled={loading}
            onClick={() => {
              if (!busyRef.current) void load(cursor);
            }}
          >
            {loading ? s.loadingMore : s.more}
          </Button>
        </div>
      )}
    </div>
  );
}
