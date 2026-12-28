'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getMessages } from '@/lib/i18n';
import { isReportPage, reportAdminRequest, type ReportItem } from '@/lib/reports/client';
export const reportStatus = { open: getMessages('vi').reports.admin.open, actioned: getMessages('vi').reports.admin.hidden, dismissed: getMessages('vi').reports.admin.dismissed };
export const contentStatus = (s: string) => ({ hidden: getMessages('vi').reports.admin.hidden, deleted: getMessages('vi').reports.admin.deleted, published: getMessages('vi').reports.admin.published, visible: getMessages('vi').reports.admin.visible })[s] ?? s;
export const visibilityLabel = (s: string) => ({ public: getMessages('vi').reports.admin.public, friends: getMessages('vi').reports.admin.friends, private: getMessages('vi').reports.admin.private })[s] ?? s;
export const reportDate = (s: string) => new Date(s).toLocaleString('vi-VN');
export function AdminReportsClient() {
  const [status, setStatus] = useState<keyof typeof reportStatus>('open'); const [type, setType] = useState('');
  const [items, setItems] = useState<ReportItem[]>([]); const [cursor, setCursor] = useState<string | null>(null); const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [login, setLogin] = useState(false);
  const gen = useRef(0); const controller = useRef<AbortController | null>(null); const busy = useRef(false);
  const load = useCallback(async (next?: string | null) => {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const current = ++gen.current;
    busy.current = true; setLoading(true); setError(''); setLogin(false);
    const query = new URLSearchParams({ status, size: '20' }); if (type) query.set('type', type); if (next) query.set('cursor', next);
    try {
      const page = await reportAdminRequest(`/api/admin/reports?${query}`, isReportPage, { signal: abort.signal });
      if (current !== gen.current || abort.signal.aborted) return;
      setItems(prev => [...new Map([...(next ? prev : []), ...page.items].map(item => [item.id, item])).values()]); setCursor(page.nextCursor); setMore(page.hasMore);
    } catch (err) { if (current === gen.current && !abort.signal.aborted) { setError(getMessages('vi').reports.admin.loadFailed); setLogin(err instanceof AdminApiError && err.status === 401); } }
    finally { if (current === gen.current) { busy.current = false; setLoading(false); } }
  }, [status, type]);
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => { clearTimeout(timer); controller.current?.abort(); }; }, [load]);
  function change() { ++gen.current; controller.current?.abort(); setItems([]); setCursor(null); setMore(false); setLoading(true); }
  return <div className="flex min-w-0 flex-col gap-6"><h1>{getMessages('vi').reports.admin.title}</h1>
    <div role="tablist" aria-label={getMessages('vi').reports.admin.status} className="flex flex-wrap gap-3">{(Object.keys(reportStatus) as (keyof typeof reportStatus)[]).map(s => <Button role="tab" aria-selected={s === status} onKeyDown={e => {
      const tabs = Object.keys(reportStatus) as (keyof typeof reportStatus)[];
      const index = tabs.indexOf(s);
      const next = e.key === 'ArrowRight' ? (index + 1) % tabs.length : e.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (next < 0) return;
      e.preventDefault(); if (s !== tabs[next]) { change(); setStatus(tabs[next]); }
      (e.currentTarget.parentElement?.querySelectorAll('button')[next] as HTMLButtonElement | undefined)?.focus();
    }} key={s} variant={s === status ? 'primary' : 'secondary'} onClick={() => { if (s !== status) { change(); setStatus(s); } }}>{reportStatus[s]}</Button>)}</div>
    <label className="flex flex-wrap items-center gap-3">{getMessages('vi').reports.admin.type}<select className="min-h-11 rounded-nb border-3 border-ink bg-white p-2" value={type} onChange={e => { change(); setType(e.target.value); }}><option value="">{getMessages('vi').reports.admin.all}</option><option value="post">{getMessages('vi').reports.admin.post}</option><option value="comment">{getMessages('vi').reports.admin.comment}</option></select></label>
    {loading && <div aria-busy="true" className="min-h-11 rounded-nb border-3 border-ink bg-paper p-4">{getMessages('vi').reports.admin.loading}</div>}
    {!loading && !error && items.length === 0 && <Card>{getMessages('vi').reports.admin.empty}</Card>}
    <ul className="grid min-w-0 gap-4 md:grid-cols-2">{items.map(item => <li key={item.id} className="min-w-0"><Card className="flex min-w-0 flex-col gap-2 wrap-anywhere"><p>{item.targetType === 'post' ? getMessages('vi').reports.admin.post : getMessages('vi').reports.admin.comment} · {getMessages('vi').reports.reasons[item.reason]}</p><p className="whitespace-pre-wrap wrap-anywhere">{item.target.excerpt}</p><p>{getMessages('vi').reports.admin.author}{' '}{item.target.authorDisplayName || getMessages('vi').reports.admin.deletedAccount}</p><p>{item.reporterCount} {getMessages('vi').reports.admin.pendingReporters}</p><time dateTime={item.createdAt}>{reportDate(item.createdAt)}</time><p>{contentStatus(item.target.contentStatus)} · {visibilityLabel(item.target.visibility)}</p><Link className="inline-flex min-h-11 items-center p-3 underline" href={`/admin/reports/${item.id}`}>{getMessages('vi').reports.admin.detail}{item.id}</Link></Card></li>)}</ul>
    {error && <div role="alert"><p>⚠ {error}</p>{login && <Link className="inline-flex min-h-11 items-center p-3 underline" href={buildAdminLoginHref('/admin/reports', true)}>{getMessages('vi').reports.admin.login}</Link>}<Button onClick={() => void load(cursor)}>{getMessages('vi').reports.admin.retry}</Button></div>}
    {more && <Button aria-disabled={loading} onClick={() => { if (!busy.current) void load(cursor); }}>{getMessages('vi').reports.admin.more}</Button>}
  </div>;
}
