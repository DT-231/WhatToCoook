'use client';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AdminModal } from './AdminModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getMessages } from '@/lib/i18n';
import { isReportDetail, isEmpty, noteLength, reportAdminRequest, validNote, type ReportDetail } from '@/lib/reports/client';
import { contentStatus, reportDate, reportStatus, visibilityLabel } from './AdminReportsClient';
export function AdminReportDetailClient({ id }: { id: string }) {
  const [data, setData] = useState<ReportDetail | null>(null); const [error, setError] = useState(''); const [login, setLogin] = useState(false); const [loading, setLoading] = useState(true);
  const [decision, setDecision] = useState<'hide' | 'dismiss'>('hide'); const [note, setNote] = useState(''); const [unhideNote, setUnhideNote] = useState('');
  const [modal, setModal] = useState<'hide' | 'unhide' | null>(null); const [pending, setPending] = useState(false); const busy = useRef(false); const [message, setMessage] = useState(''); const uid = useId();
  const heading = useRef<HTMLHeadingElement>(null); const restore = useRef(false);
  useEffect(() => { if (!pending && restore.current) { restore.current = false; heading.current?.focus(); } }, [pending]);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try { const detail = await reportAdminRequest(`/api/admin/reports/${encodeURIComponent(id)}`, isReportDetail, { signal }); if (!signal?.aborted) setData(detail); }
    catch (err) { if (!signal?.aborted) { setError(err instanceof AdminApiError && err.status === 404 ? getMessages('vi').reports.admin.missing : getMessages('vi').reports.admin.detailLoadFailed); setLogin(err instanceof AdminApiError && err.status === 401); if (err instanceof AdminApiError && err.status === 404) setData(null); } }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [id]);
  useEffect(() => { const abort = new AbortController(); const timer = setTimeout(() => void load(abort.signal), 0); return () => { clearTimeout(timer); abort.abort(); }; }, [load]);
  async function act(unhide = false) {
    if (busy.current || !data) return;
    const text = unhide ? unhideNote : note;
    if (!validNote(text, unhide || decision === 'hide')) { setError(getMessages('vi').reports.admin.invalidNote); return; }
    busy.current = true; setPending(true); setError(''); setMessage('');
    const t = data.report.target;
    try {
      await reportAdminRequest(unhide ? `/api/admin/${data.report.targetType === 'post' ? 'posts' : 'comments'}/${data.report.targetType === 'post' ? t.postId : t.commentId}/unhide` : `/api/admin/reports/${encodeURIComponent(id)}/decision`, isEmpty, { body: unhide ? { note: text } : { decision, note: text } });
      setMessage(unhide ? getMessages('vi').reports.admin.unhidden : getMessages('vi').reports.admin.saved); setModal(null); restore.current = true; await load();
    } catch (err) {
      setLogin(err instanceof AdminApiError && err.status === 401);
      if (err instanceof AdminApiError && err.status === 409) { setError(unhide ? getMessages('vi').reports.admin.notHidden : getMessages('vi').reports.admin.alreadyDecided); setModal(null); restore.current = true; await load(); }
      else { if (err instanceof AdminApiError && err.status === 404) { setData(null); setModal(null); restore.current = true; } setError(err instanceof AdminApiError && err.status === 404 ? getMessages('vi').reports.admin.missing : getMessages('vi').reports.admin.saveFailed); }
    } finally { busy.current = false; setPending(false); }
  }
  const reasons = getMessages('vi').reports.reasons;
  const errorBlock = error && <div role="alert" className="wrap-anywhere"><p>⚠ {error}</p>{login && <Link className="inline-flex min-h-11 items-center p-3 underline" href={buildAdminLoginHref(`/admin/reports/${id}`, true)}>{getMessages('vi').reports.admin.login}</Link>}</div>;
  return <div className="flex min-w-0 flex-col gap-5 wrap-anywhere"><Link href="/admin/reports" className="inline-flex min-h-11 items-center p-3 underline">{getMessages('vi').reports.admin.back}</Link><h1 ref={heading} tabIndex={-1}>{getMessages('vi').reports.admin.detailTitle}</h1>
    {loading && <p aria-busy="true">{getMessages('vi').reports.admin.loadingDetail}</p>}{!modal && errorBlock}<p role="status" className="empty:hidden">{message}</p>
    {data && <><Card className="min-w-0"><h2>{getMessages('vi').reports.admin.content}</h2><p>{data.report.target.authorDisplayName || getMessages('vi').reports.admin.deletedAccount} · {visibilityLabel(data.report.target.visibility)} · {contentStatus(data.report.target.contentStatus)}</p><p>{reportStatus[data.report.status]}</p><p className="whitespace-pre-wrap wrap-anywhere">{data.body}</p></Card>
      <Card className="min-w-0"><h2>{getMessages('vi').reports.admin.reports}</h2><ul>{data.reports.map(r => <li key={r.id} className="min-w-0 border-b-2 border-ink py-4"><p>{r.reporter?.displayName || getMessages('vi').reports.admin.deletedAccount}</p><p>{reasons[r.reason]}</p><p className="whitespace-pre-wrap wrap-anywhere">{r.note}</p><time dateTime={r.createdAt}>{reportDate(r.createdAt)}</time></li>)}</ul></Card>
      <Card className="min-w-0"><h2>{getMessages('vi').reports.admin.history}</h2>{data.decisions.length === 0 && <p>{getMessages('vi').reports.admin.noDecisions}</p>}{data.decisions.map((d,i) => <div key={i} className="py-3"><p>{d.actor} · {d.action} · {reportDate(d.createdAt)}</p><p className="whitespace-pre-wrap wrap-anywhere">{d.detail}</p></div>)}</Card>
      {data.report.status === 'open' && <Card><form aria-busy={pending} className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (busy.current) return; if (!validNote(note, decision === 'hide')) { setError(getMessages('vi').reports.admin.invalidNote); return; } if (decision === 'hide') setModal('hide'); else void act(); }}><fieldset><legend>{getMessages('vi').reports.admin.decision}</legend>{(['hide','dismiss'] as const).map(d => <label key={d} className="flex min-h-11 items-center gap-3"><input className="size-11" type="radio" name="decision" checked={decision === d} onChange={() => { if (!busy.current) setDecision(d); }} />{d === 'hide' ? getMessages('vi').reports.admin.hide : getMessages('vi').reports.admin.dismissed}</label>)}</fieldset><label htmlFor={`${uid}-note`}>{getMessages('vi').reports.admin.reason}{decision === 'hide' ? getMessages('vi').reports.admin.required : getMessages('vi').reports.admin.optional}</label><textarea id={`${uid}-note`} value={note} readOnly={pending} aria-describedby={`${uid}-count`} onChange={e => setNote(e.target.value)} className="w-full rounded-nb border-3 border-ink p-3" /><p id={`${uid}-count`}>{noteLength(note)}/500</p><Button type="submit" aria-disabled={pending}>{getMessages('vi').reports.admin.save}</Button></form></Card>}
      {data.report.target.contentStatus === 'hidden' && <Button aria-disabled={pending} onClick={() => { if (!busy.current) setModal('unhide'); }}>{getMessages('vi').reports.admin.unhide}</Button>}
    </>}
    {!data && !loading && <Button onClick={() => { setError(''); void load(); }}>{getMessages('vi').reports.admin.retry}</Button>}
    <AdminModal open={modal !== null} titleId={`${uid}-confirm`} title={modal === 'unhide' ? getMessages('vi').reports.admin.unhideTitle : getMessages('vi').reports.admin.confirmHide} onClose={() => { if (!busy.current) setModal(null); }}>
      {modal === 'unhide' && <><label htmlFor={`${uid}-unhide`}>{getMessages('vi').reports.admin.unhideReason}</label><textarea id={`${uid}-unhide`} aria-describedby={`${uid}-unhide-count`} readOnly={pending} value={unhideNote} onChange={e => setUnhideNote(e.target.value)} className="w-full rounded-nb border-3 border-ink p-3" /><p id={`${uid}-unhide-count`}>{noteLength(unhideNote)}/500</p></>}
      {errorBlock}<Button aria-busy={pending} aria-disabled={pending} onClick={() => void act(modal === 'unhide')}>{getMessages('vi').reports.admin.confirm}</Button><Button variant="secondary" aria-disabled={pending} onClick={() => { if (!busy.current) setModal(null); }}>{getMessages('vi').reports.admin.cancel}</Button>
    </AdminModal>
  </div>;
}
