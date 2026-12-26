'use client';
import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import type { CommentChanges, CommentDto, CommentPage } from '@/lib/community/types';
import { requestComments } from '@/lib/community/client';
import { isCommentChanges, isCommentPage, mergeComments } from '@/lib/community/validation';
import { startCommentPolling } from '@/lib/community/commentPolling';
import { MemberApiError, formatMemberErrorMessage } from '@/lib/member/client';

export function useComments(postId: number, locale: Locale, member: boolean, initial?: CommentPage | null) {
  const [page, setPage] = useState<CommentPage | null>(initial ?? null);
  const [login, setLogin] = useState(false);
  const [queued, setQueued] = useState<CommentDto[]>([]);
  const [typing, setTyping] = useState<CommentChanges['typing']>({ count: 0, names: [] });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const removedIds = useRef(new Set<number>());
  const revision = useRef(0);
  const token = useRef(initial?.syncToken ?? '');
  const items = useRef(initial?.items ?? []);
  const queuedRef = useRef<CommentDto[]>([]);
  const prefix = `/api/${member ? 'member' : 'public'}/posts/${postId}/comments`;
  function update(next: CommentDto[]) { items.current = next; setPage(p => p ? { ...p, items: next } : p); }
  useEffect(() => {
    function fail(err: unknown) { setLogin(err instanceof MemberApiError && err.status === 401); setError(formatMemberErrorMessage(err, locale)); }
    let etag: string | undefined;
    const controller = new AbortController();
    async function first(signal: AbortSignal) {
      const started = revision.current;
      const { data } = await requestComments(prefix, locale, member, isCommentPage, { signal });
      if (signal.aborted || started !== revision.current || !data) return;
      token.current = data.syncToken; items.current = data.items; queuedRef.current = []; setQueued([]); setPage(data); setError(null);
    }
    async function poll(signal: AbortSignal) {
      const started = revision.current;
      try {
        if (!token.current) { await first(signal); return; }
        const result = await requestComments(`${prefix}/changes?since=${encodeURIComponent(token.current)}`, locale, member, isCommentChanges, { signal, etag });
        if (signal.aborted || started !== revision.current) return;
        etag = result.etag ?? etag;
        setError(null);
        if (!result.data) return;
        const data = result.data;
        if (data.resync) { await first(signal); etag = undefined; return; }
        token.current = data.syncToken; setTyping(data.typing);
        const removed = new Set(data.changes.filter(c => 'status' in c).map(c => c.id));
        removed.forEach(id => removedIds.current.add(id));
        const changed = data.changes.filter((c): c is CommentDto => !('status' in c));
        const nearEnd = (end.current?.getBoundingClientRect().bottom ?? Infinity) <= window.innerHeight + 120;
        const known = new Set(items.current.map(c => c.id));
        const fresh = changed.filter(c => !known.has(c.id));
        const nextQueue = mergeComments(queuedRef.current, nearEnd ? [] : fresh, removed);
        if (nearEnd) { update(mergeComments(items.current.filter(c => !removed.has(c.id)), [...nextQueue, ...changed])); queuedRef.current = []; setQueued([]); }
        else { update(mergeComments(items.current.filter(c => !removed.has(c.id)), changed.filter(c => known.has(c.id)))); queuedRef.current = nextQueue; setQueued(nextQueue); }
      } catch (err) { if (!signal.aborted) fail(err); throw err; }
    }
    void first(controller.signal).catch(err => { if (!controller.signal.aborted) fail(err); });
    const stop = startCommentPolling(poll);
    return () => { controller.abort(); stop(); };
  // Endpoint identity owns the polling lifetime.
  }, [prefix, locale, member, initial]);
  async function more() {
    if (loading) return;
    setLoading(true);
    try {
      const { data } = await requestComments(`${prefix}${!error && page?.nextCursor ? `?cursor=${encodeURIComponent(page.nextCursor)}` : ''}`, locale, member, isCommentPage);
      if (data) { token.current ||= data.syncToken; const merged = mergeComments(items.current, data.items).filter(c => !removedIds.current.has(c.id)); items.current = merged; queuedRef.current = queuedRef.current.filter(q => !merged.some(c => c.id === q.id)); setQueued(queuedRef.current); setPage({ ...data, items: merged }); setError(null); }
    } catch (err) { setError(formatMemberErrorMessage(err, locale)); }
    finally { setLoading(false); }
  }
  return { page, queued, newCount: queued.length, login, typing, error, loading, endRef: end, more, upsert: (c: CommentDto) => { revision.current++; update(mergeComments(items.current, [c])); }, remove: (id: number) => { revision.current++; update(items.current.filter(c => c.id !== id)); }, reveal() { update(mergeComments(items.current, queuedRef.current)); queuedRef.current = []; setQueued([]); requestAnimationFrame(() => end.current?.scrollIntoView({ behavior: 'instant', block: 'end' })); } };
}
