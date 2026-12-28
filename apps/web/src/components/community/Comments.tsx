'use client';
import { ReportButton } from '@/components/reports/ReportButton';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { requestComments } from '@/lib/community/client';
import { isComment, validCommentBody, commentLength } from '@/lib/community/validation';
import { createTypingHeartbeat } from '@/lib/community/commentPolling';
import type { CommentDto, CommentPage } from '@/lib/community/types';
import { MemberApiError, formatMemberErrorMessage } from '@/lib/member/client';
import { useComments } from './useComments';

function displayName(name: string, limit = Infinity) {
  const points = Array.from(name).filter(c => { const n = c.codePointAt(0)!; return !(n === 0x061c || n === 0x200e || n === 0x200f || n >= 0x202a && n <= 0x202e || n >= 0x2066 && n <= 0x2069); });
  return points.slice(0, limit).join('') + (points.length > limit ? '…' : '');
}
export function formatTyping(count: number, names: string[], m: Messages['community']['comments']) {
  const shown = names.slice(0, 2).map(n => displayName(n, 24)).join(', ');
  if (!count) return '';
  return formatMessage(count > 2 ? (count === 3 ? m.typingOther : m.typingOthers) : count === 1 ? m.typingOne : m.typingTwo, { names: shown, count: count - 2 });
}
function CommentForm({ id, initial = '', m, submit, cancel, typing }: { id: string; initial?: string; locale: Locale; m: Messages; submit: (body: string) => Promise<boolean>; cancel?: () => void; typing?: (signal: AbortSignal) => Promise<unknown> }) {
  const [body, setBody] = useState(initial); const [pending, setPending] = useState(false); const busy = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null); const restore = useRef(false);
  useEffect(() => { if (!pending && restore.current) { restore.current = false; textarea.current?.focus(); } }, [pending]);
  const heartbeat = useRef<ReturnType<typeof createTypingHeartbeat> | null>(null);
  const sendTyping = useRef(typing);
  useEffect(() => { sendTyping.current = typing; });
  useEffect(() => { heartbeat.current = createTypingHeartbeat(signal => sendTyping.current?.(signal) ?? Promise.resolve()); return () => heartbeat.current?.stop(); }, []);
  async function send() { if (busy.current || !validCommentBody(body)) return; restore.current = !!textarea.current?.form?.contains(document.activeElement); busy.current = true; setPending(true); heartbeat.current?.pause(); try { if (await submit(body)) setBody(''); } finally { busy.current = false; setPending(false); } }
  const c = m.community.comments;
  return <form onSubmit={e => { e.preventDefault(); void send(); }} className="flex flex-col gap-3" onKeyDown={e => { if (e.key === 'Escape') cancel?.(); }}>
    <label htmlFor={id} className="font-bold">{cancel ? c.edit : c.write}</label>
    <textarea ref={textarea} onFocus={() => heartbeat.current?.focus()} onBlur={() => heartbeat.current?.blur()} id={id} value={body} rows={3} readOnly={pending} aria-busy={pending || undefined} aria-describedby={`${id}-count`} className="w-full min-w-0 rounded-nb border-3 border-ink bg-white p-3 text-ink" onChange={e => { setBody(e.target.value); heartbeat.current?.input(e.target.value); }} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
    <p id={`${id}-count`}>{commentLength(body)}/1000</p>
    <div className="flex flex-wrap gap-3"><Button type="submit" disabled={pending || !validCommentBody(body)} aria-busy={pending || undefined}>{cancel ? c.save : c.send}</Button>{cancel && <Button type="button" variant="secondary" onClick={cancel}>{c.cancel}</Button>}</div>
  </form>;
}
export function Comments({ postId, locale, m, initial }: { postId: number; locale: Locale; m: Messages; initial?: CommentPage | null }) {
  const { member } = useMemberSession(); const pathname = usePathname(); const { endRef, ...state } = useComments(postId, locale, !!member, initial);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const tick = () => setNow(Date.now()); const timer = setInterval(tick, 60000); queueMicrotask(tick); return () => clearInterval(timer); }, []);
  const focusTarget = useRef<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const c = m.community.comments;
  const [editing, setEditing] = useState<number | null>(null); const [deleting, setDeleting] = useState<number | null>(null); const [pending, setPending] = useState(false); const busy = useRef(false);
  useEffect(() => { if (!pending && editing === null && deleting === null && focusTarget.current) { document.getElementById(focusTarget.current)?.focus(); focusTarget.current = null; } });
  const [error, setError] = useState<string | null>(null); const [login, setLogin] = useState(false);
  const [search, setSearch] = useState('');
  useEffect(() => { queueMicrotask(() => setSearch(window.location.search)); }, []);
  const loginHref = `/${locale}/login?next=${encodeURIComponent(`${pathname}${search}`)}`;
  async function mutate(body?: string, id?: number, remove = false) {
    if (busy.current) return false; busy.current = true; setPending(true); setError(null); setLogin(false);
    try {
      const { data } = await requestComments(id ? `/api/member/comments/${id}` : `/api/member/posts/${postId}/comments`, locale, true, isComment, { method: remove ? 'DELETE' : id ? 'PATCH' : 'POST', body: remove ? undefined : JSON.stringify({ body }) });
      if (remove && id) { state.remove(id); focusTarget.current = member ? 'new-comment' : 'comments-heading'; } else if (data) { state.upsert(data); if (id) focusTarget.current = `comment-edit-${id}`; }
      setEditing(null); setDeleting(null); return true;
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 404 && id) { state.remove(id); setEditing(null); setDeleting(null); }
      setLogin(err instanceof MemberApiError && err.status === 401); setError(formatMemberErrorMessage(err, locale)); return false;
    } finally { busy.current = false; setPending(false); }
  }
  const typingText = formatTyping(state.typing.count, state.typing.names, c);
  const typingActive = !!state.typing.count;
  // Announce only the empty → active transition; visible names may change silently.
  const announced = useRef(false); const [typingAnnouncement, setTypingAnnouncement] = useState('');
  useEffect(() => { queueMicrotask(() => { if (typingActive && !announced.current) setTypingAnnouncement(typingText); if (!typingActive) setTypingAnnouncement(''); announced.current = typingActive; }); }, [typingActive, typingText]);
  return <Card className="flex min-w-0 flex-col gap-4 [&_p]:!m-0 [&_h2]:!m-0" data-testid="comments">
    <h2 id="comments-heading" ref={headingRef} tabIndex={-1} className="font-display text-2xl font-extrabold">{c.title}</h2>
    {(!state.page || state.loading) && <div className="min-h-12 rounded-nb border-3 border-ink bg-paper p-3" aria-busy="true">{c.loading}</div>}
    {state.page?.items.length === 0 && <p>{c.empty}</p>}
    <ol className="flex min-w-0 flex-col gap-4">{state.page?.items.map((comment: CommentDto) => <li key={comment.id} data-comment-id={comment.id} className="min-w-0 rounded-nb border-3 border-ink bg-paper p-4">
      <p className="min-w-0 max-w-full font-bold wrap-anywhere"><span className="min-w-0 max-w-full wrap-anywhere [unicode-bidi:isolate]">{displayName(comment.author.displayName)}</span> {member && comment.mine && <span>{c.you}</span>}</p>
      <time dateTime={comment.createdAt}>{now === null ? comment.createdAt : new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.max(0, Math.round((now - Date.parse(comment.createdAt)) / 60000)), 'minute')}</time> {comment.editedAt && <span>{c.edited}</span>}
      {editing === comment.id ? <CommentForm id={`edit-${comment.id}`} initial={comment.body} locale={locale} m={m} submit={body => mutate(body, comment.id)} cancel={() => { focusTarget.current = `comment-edit-${comment.id}`; setEditing(null); }} /> : <p className="whitespace-pre-wrap wrap-anywhere">{comment.body}</p>}
      {member && comment.mine && editing !== comment.id && <div className="flex flex-wrap gap-3"><Button type="button" variant="secondary" id={`comment-edit-${comment.id}`} onClick={() => setEditing(comment.id)}>{c.edit}</Button><Button type="button" variant="secondary" onClick={() => setDeleting(comment.id)}>{c.delete}</Button></div>}
      {(!member || comment.mine === false) && <ReportButton type="comment" id={comment.id} locale={locale} m={m} mine={!!comment.mine} />}
    </li>)}</ol>
    <div ref={endRef} />
    {state.queued.length > 0 && <Button onClick={state.reveal}>{formatMessage(c.newComments, { count: state.queued.length })}</Button>}
    <p className="empty:hidden" aria-live="polite">{state.newCount ? formatMessage(c.newComments, { count: state.newCount }) : ''}</p>
    {state.page?.hasMore ? <Button disabled={state.loading} onClick={() => void state.more()}>{c.more}</Button> : state.page && <p>{c.end}</p>}
    {state.error && <div role="alert"><p>{state.error}</p>{state.login && <a className="inline-flex min-h-11 items-center px-6 py-3 underline" href={loginHref}>{c.login}</a>}<Button onClick={() => void state.more()}>{m.common.retry}</Button></div>}
    <p className="min-w-0 max-w-full wrap-anywhere [unicode-bidi:isolate] empty:hidden">{typingText}</p><p className="sr-only" aria-live="polite">{typingAnnouncement}</p>
    {member ? <CommentForm id="new-comment" locale={locale} m={m} submit={body => mutate(body)} typing={signal => requestComments(`/api/member/posts/${postId}/typing`, locale, true, isComment, { method: 'POST', body: '{}', signal })} /> : <a className="inline-flex min-h-11 items-center px-6 py-3 underline" href={loginHref}>{c.login}</a>}
    {error && <p role="alert">⚠ {error}</p>}{login && <a className="inline-flex min-h-11 items-center px-6 py-3 underline" href={loginHref}>{c.login}</a>}
    <Modal open={deleting !== null} titleId="delete-comment-title" title={c.confirmDelete} onClose={() => { if (!pending) setDeleting(null); }} closeLabel={c.cancel}><Button disabled={pending} aria-busy={pending || undefined} onClick={() => void mutate(undefined, deleting!, true)}>{c.delete}</Button><Button variant="secondary" disabled={pending} onClick={() => setDeleting(null)}>{c.cancel}</Button></Modal>
  </Card>;
}
