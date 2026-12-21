'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { formatMessage, getPolicyAdminMessages, type Locale } from '@/lib/i18n';
import { usePolicyAdminUiLocale } from '@/lib/policy/adminUiLocale';
import { listAdminPolicies } from '@/lib/policy/api';
import { formatPolicyDate, type AdminPolicySummary } from '@/lib/policy/types';

export function AdminPolicyListClient({ initialUiLocale = 'vi' }: { initialUiLocale?: Locale }) {
  const { uiLocale, toggleUiLocale } = usePolicyAdminUiLocale(initialUiLocale);
  const p = getPolicyAdminMessages(uiLocale);

  const [items, setItems] = useState<AdminPolicySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const reqSeqRef = useRef(0);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const reqId = ++reqSeqRef.current;
    listAdminPolicies()
      .then((res) => {
        if (reqId !== reqSeqRef.current) return;
        setItems(res.items);
        setLoadError(null);
      })
      .catch((err) => {
        if (reqId !== reqSeqRef.current) return;
        const pm = getPolicyAdminMessages(uiLocale);
        if (err instanceof AdminApiError && err.status === 401) {
          setLoadError(pm.common.sessionExpiredReload);
          return;
        }
        setLoadError(pm.list.loadError);
      })
      .finally(() => {
        if (reqId === reqSeqRef.current) {
          setLoading(false);
        }
      });
  }, [reloadNonce, uiLocale]);

  function resolveStatusBadge(item: AdminPolicySummary): { label: string; badgeClass: string } {
    if (item.published && item.draft) {
      return { label: p.list.statusPublishedWithDraft, badgeClass: 'bg-green' };
    }
    if (item.published) {
      return { label: p.list.statusPublished, badgeClass: 'bg-green' };
    }
    if (item.draft) {
      return { label: p.list.statusDraftOnly, badgeClass: 'bg-yellow' };
    }
    return { label: p.list.statusEmpty, badgeClass: 'bg-white' };
  }

  function resolveEditLabel(item: AdminPolicySummary): string {
    if (item.draft) return p.list.actionEditDraft;
    if (item.published) return p.list.actionEditNew;
    return p.list.actionCreateDraft;
  }

  return (
    <div lang={uiLocale} className="mx-auto flex w-full max-w-[1040px] flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black lg:text-[36px] lg:leading-[44px]">
            {p.list.title}
          </h1>
          <p className="!m-0 font-mono text-[13px] leading-5 font-medium text-ink-muted">
            {p.list.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            data-policy-ui-switch="true"
            aria-label={p.uiSwitchAria}
            onClick={toggleUiLocale}
            className="px-4 py-2 font-mono text-xs"
          >
            {p.uiSwitchLabel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={triggerReload}
            disabled={loading}
            aria-busy={loading || undefined}
            className="px-4 py-2 text-xs"
          >
            {loading ? p.common.refreshing : p.common.refresh}
          </Button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div
          aria-busy="true"
          aria-label={p.list.loadingAria}
          className="flex flex-col gap-3 rounded-nb border-3 border-black bg-white p-5 shadow-nb-lg"
        >
          <div className="h-12 rounded-nb border-2 border-black/30 bg-paper motion-safe:animate-pulse" />
          <div className="h-12 rounded-nb border-2 border-black/30 bg-paper motion-safe:animate-pulse" />
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-nb border-3 border-red bg-error-bg p-5 text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-7 shrink-0 place-items-center rounded-nb border-2 border-black bg-red font-mono text-xs font-bold text-black"
            >
              !
            </span>
            <p className="!m-0 font-body text-sm font-bold text-black">{loadError}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={triggerReload}
            className="px-4 py-2 text-xs"
          >
            {p.common.retry}
          </Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg">
          <div className="hidden lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-black bg-yellow font-mono text-xs leading-[18px] font-bold text-ink">
                  <th scope="col" className="px-5 py-2.5">
                    {p.list.colPolicy}
                  </th>
                  <th scope="col" className="px-5 py-2.5">
                    {p.list.colCurrent}
                  </th>
                  <th scope="col" className="px-5 py-2.5">
                    {p.list.colEffective}
                  </th>
                  <th scope="col" className="px-5 py-2.5">
                    {p.list.colStatus}
                  </th>
                  <th scope="col" className="px-5 py-2.5 text-right">
                    {p.list.colActions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-black">
                {items.map((item) => {
                  const status = resolveStatusBadge(item);
                  const editLabel = resolveEditLabel(item);
                  const versionText = item.published ? `v${item.published.versionNumber}` : '—';
                  const effectiveText = item.published
                    ? formatPolicyDate(item.published.effectiveFrom, uiLocale)
                    : '—';
                  return (
                    <tr key={item.type} className="align-middle hover:bg-paper/45">
                      <td className="px-5 py-3.5 font-body text-base font-bold text-black">
                        {p.types[item.type]}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[13px] font-medium text-black">
                        {versionText}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[13px] font-medium text-black">
                        {effectiveText}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1 font-mono text-[11px] leading-[17px] font-bold text-black ${status.badgeClass}`}
                        >
                          {status.label}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Link
                            href={`/admin/policies/${item.type}`}
                            className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
                          >
                            {editLabel}
                          </Link>
                          {item.published && (
                            <Link
                              href={`/vi/policies/${item.type}`}
                              className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                            >
                              {p.list.actionViewPublic}
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="divide-y-2 divide-black lg:hidden">
            {items.map((item) => {
              const status = resolveStatusBadge(item);
              const editLabel = resolveEditLabel(item);
              const versionText = item.published ? `v${item.published.versionNumber}` : '—';
              const effectiveText = item.published
                ? formatPolicyDate(item.published.effectiveFrom, uiLocale)
                : '—';
              return (
                <article key={item.type} className="flex flex-col gap-2.5 px-4 py-3.5">
                  <h2 className="!m-0 font-body text-[17px] leading-6 font-bold text-black">
                    {p.types[item.type]}
                  </h2>
                  <div>
                    <span
                      className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1 font-mono text-[11px] leading-[17px] font-bold text-black ${status.badgeClass}`}
                    >
                      {status.label}
                    </span>
                  </div>
                  <p className="!m-0 font-mono text-xs leading-[18px] font-medium text-ink-muted">
                    {formatMessage(p.list.mobileMeta, {
                      version: versionText,
                      date: effectiveText,
                    })}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/admin/policies/${item.type}`}
                      className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
                    >
                      {editLabel}
                    </Link>
                    {item.published && (
                      <Link
                        href={`/vi/policies/${item.type}`}
                        className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                      >
                        {p.list.actionViewPublic}
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
