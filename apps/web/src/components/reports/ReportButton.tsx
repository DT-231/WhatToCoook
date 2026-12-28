'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import type { Locale, Messages } from '@/lib/i18n';
import { getMemberPost } from '@/lib/posts/client';
import { MemberApiError } from '@/lib/member/client';
import { noteLength, reasons, submitReport, validNote, type Reason } from '@/lib/reports/client';

export function ReportButton({ type, id, locale, m, mine = false }: { type: 'post' | 'comment'; id: number; locale: Locale; m: Messages; mine?: boolean }) {
  const { member } = useMemberSession(); const pathname = usePathname(); const uid = useId();
  const [open, setOpen] = useState(false); const [note, setNote] = useState(''); const [reason, setReason] = useState<Reason>('spam');
  const [pending, setPending] = useState(false); const busy = useRef(false); const [sent, setSent] = useState(false); const [gone, setGone] = useState(false);
  const [error, setError] = useState(''); const [login, setLogin] = useState(false); const [announcement, setAnnouncement] = useState(''); const [next, setNext] = useState(pathname);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (gone && !open) root.current?.focus(); }, [gone, open]);
  const r = m.reports;
  const [canReportPost, setCanReportPost] = useState(false);
  useEffect(() => {
    if (type !== 'post' || !member || mine) return;
    let active = true;
    void getMemberPost(id, locale).then(post => { if (active) setCanReportPost(!post.isAuthor && post.status === 'published' && post.body !== null); }).catch(() => { if (active) setCanReportPost(false); });
    return () => { active = false; };
  }, [type, id, locale, member, mine]);
  async function send() {
    if (busy.current || sent) return;
    if (!validNote(note)) { setError(r.invalid); return; }
    busy.current = true; setPending(true); setError('');
    try {
      const duplicate = await submitReport(type, id, reason, note, locale);
      setSent(true); setAnnouncement(duplicate ? r.duplicate : r.accepted); setOpen(false);
    } catch (err) {
      if (err instanceof MemberApiError) {
        setLogin(err.status === 401);
        if (err.status === 404) setGone(true);
        setError(err.status === 404 ? r.unavailable : err.status === 401 ? r.login : err.status === 429 ? `${r.later}${err.retryAfterSeconds ? ` (${err.retryAfterSeconds} ${r.seconds})` : ''}` : err.code === 'CANNOT_REPORT_OWN' ? r.own : err.status === 400 ? r.invalid : r.failed);
      } else setError(r.failed);
    } finally { busy.current = false; setPending(false); }
  }
  if (mine || type === 'post' && member && !canReportPost) return null;
  return <div ref={root} tabIndex={-1} className="min-w-0">
    {!gone && <Button data-testid={`report-${type}-${id}`} variant="secondary" aria-disabled={sent} title={sent ? r.accepted : r.title} onClick={() => { if (sent) return; setNext(`${pathname}${window.location.search}`); setOpen(true); }}>{sent ? r.sent : r.title}</Button>}
    <p role="status" className="wrap-anywhere empty:hidden">{announcement}</p>
    <Modal open={open} titleId={`${uid}-title`} title={r.title} closeLabel={r.cancel} onClose={() => { if (!busy.current) setOpen(false); }}>
      {!member ? <a className="inline-flex min-h-11 items-center p-3 underline" href={`/${locale}/login?next=${encodeURIComponent(next)}`}>{r.login}</a> : <form aria-busy={pending} onSubmit={e => { e.preventDefault(); void send(); }} className="flex min-w-0 flex-col gap-3">
        <fieldset><legend className="font-bold">{r.reason}</legend>{reasons.map(value => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3"><input className="size-11" type="radio" name={`${uid}-reason`} value={value} checked={reason === value} onChange={() => { if (!busy.current) setReason(value); }} />{r.reasons[value]}</label>)}</fieldset>
        <label htmlFor={`${uid}-note`}>{r.note}</label><textarea id={`${uid}-note`} value={note} readOnly={pending} aria-describedby={`${uid}-count`} rows={3} className="min-h-11 w-full rounded-nb border-3 border-ink p-3" onChange={e => setNote(e.target.value)} />
        <p id={`${uid}-count`}>{noteLength(note)}/500</p>
        <Button type="submit" aria-disabled={pending || gone} onClick={e => { if (gone) e.preventDefault(); }}>{error ? r.retry : r.send}</Button>
      </form>}
      {member && login && <a className="inline-flex min-h-11 items-center p-3 underline" href={`/${locale}/login?next=${encodeURIComponent(next)}`}>{r.login}</a>}
      {error && <p role="alert" className="wrap-anywhere">⚠ {error}</p>}
      <Button variant="secondary" aria-disabled={pending} onClick={() => { if (!busy.current) setOpen(false); }}>{r.cancel}</Button>
    </Modal>
  </div>;
}
