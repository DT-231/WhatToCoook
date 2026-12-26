import { afterEach, describe, expect, it, vi } from 'vitest';
import { commentLength, validCommentBody, mergeComments } from './validation';
import { startCommentPolling, createTypingHeartbeat } from './commentPolling';
import type { CommentDto } from './types';
const comment: CommentDto = { id: 1, author: { id: 2, displayName: 'A' }, body: 'a', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', editedAt: null };
afterEach(() => vi.useRealTimers());
describe('comments', () => {
  it('counts code points and rejects whitespace or excess', () => { expect(commentLength('😀')).toBe(1); expect(validCommentBody('  ')).toBe(false); expect(validCommentBody('😀'.repeat(1000))).toBe(true); expect(validCommentBody('a'.repeat(1001))).toBe(false); });
  it('deduplicates retaining latest update', () => { const next = { ...comment, body: 'new', updatedAt: '2026-01-02T00:00:00Z' }; expect(mergeComments([next], [comment])).toEqual([next]); });
  it('polls at 15s, pauses hidden, resumes immediately and backs off', async () => {
    vi.useFakeTimers(); const events = new EventTarget(); const visibility = Object.assign(events, { hidden: false });
    const run = vi.fn().mockResolvedValue(undefined); const stop = startCommentPolling(run, visibility as unknown as Document);
    await vi.advanceTimersByTimeAsync(15000); expect(run).toHaveBeenCalledTimes(1);
    visibility.hidden = true; events.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(60000); expect(run).toHaveBeenCalledTimes(1);
    visibility.hidden = false; run.mockRejectedValueOnce(new Error()); events.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(29999); expect(run).toHaveBeenCalledTimes(2); await vi.advanceTimersByTimeAsync(1); expect(run).toHaveBeenCalledTimes(3); stop();
  });
  it('never overlaps and aborts on cleanup', async () => {
    vi.useFakeTimers(); const events = Object.assign(new EventTarget(), { hidden: false }); let signal: AbortSignal | undefined;
    const run = vi.fn((s: AbortSignal) => { signal = s; return new Promise<void>(() => {}); }); const stop = startCommentPolling(run, events as unknown as Document);
    await vi.advanceTimersByTimeAsync(15000); events.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(60000); expect(run).toHaveBeenCalledTimes(1); stop(); expect(signal?.aborted).toBe(true);
  });
  it('heartbeats only on input, at most once per three seconds', async () => {
    vi.useFakeTimers(); const send = vi.fn().mockResolvedValue(undefined); const heartbeat = createTypingHeartbeat(send);
    heartbeat.input(''); expect(send).not.toHaveBeenCalled(); heartbeat.input('a'); await vi.advanceTimersByTimeAsync(2999); heartbeat.input('b'); expect(send).toHaveBeenCalledTimes(1); await vi.advanceTimersByTimeAsync(1); heartbeat.input('b'); expect(send).toHaveBeenCalledTimes(2); heartbeat.stop(); await vi.advanceTimersByTimeAsync(3000); heartbeat.input('x'); expect(send).toHaveBeenCalledTimes(2);
  });
});

it('validates and formats one, two and several typing names as plain bounded text', async () => {
  const { formatTyping } = await import('@/components/community/Comments');
  const { getMessages } = await import('@/lib/i18n');
  const m = getMessages('en').community.comments;
  expect(formatTyping(0, [], m)).toBe('');
  expect(formatTyping(1, ['A'], m)).toBe('A is typing…');
  expect(formatTyping(2, ['A', 'B'], m)).toBe('A, B are typing…');
  expect(formatTyping(3, ['A', 'B', 'C'], m)).toBe('A, B and 1 other person are typing…');
  expect(formatTyping(4, ['A', 'B', 'C'], m)).toBe('A, B and 2 other people are typing…');
  expect(formatTyping(1, ['x'.repeat(100)], m)).toBe(`${'x'.repeat(24)}… is typing…`);
});

it('handles 304 without parsing and localizes comment validation errors', async () => {
  const { requestComments } = await import('./client');
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"same"' } }));
  try {
    expect(await requestComments('/api/public/posts/1/comments/changes', 'vi', false, (_v): _v is object => false, { etag: '"same"' })).toEqual({ data: null, etag: '"same"' });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit', headers: { 'If-None-Match': '"same"' } });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'COMMENT_EMPTY' }), { status: 400 }));
    await expect(requestComments('/api/public/posts/1/comments', 'vi', false, (_v): _v is object => true)).rejects.toMatchObject({ status: 400, code: 'COMMENT_EMPTY', detail: 'Bình luận không được để trống.' });
  } finally { fetchMock.mockRestore(); }
});

it('updates a queued DTO then removes that same id without stale count', () => {
  let queue = mergeComments([], [comment]);
  queue = mergeComments(queue, [{ ...comment, body: 'edited', updatedAt: '2026-02-01T00:00:00Z' }]);
  expect(queue).toHaveLength(1); expect(queue[0].body).toBe('edited');
  queue = mergeComments(queue, [], new Set([comment.id]));
  expect(queue.length).toBe(0);
});
it('pauses heartbeat on blur, resumes focus, silently pauses 401/429 and stops', async () => {
  const { MemberApiError } = await import('@/lib/member/client');
  for (const status of [401, 429]) {
    vi.useFakeTimers();
    const send = vi.fn().mockRejectedValueOnce(new MemberApiError(status, 'ERROR', 'silent', 10)).mockResolvedValue(undefined);
    const h = createTypingHeartbeat(send); h.input('a'); await vi.advanceTimersByTimeAsync(9999); h.input('b'); expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); h.input('c'); expect(send).toHaveBeenCalledTimes(2);
    h.blur(); await vi.advanceTimersByTimeAsync(5001); h.input('d'); expect(send).toHaveBeenCalledTimes(2);
    h.focus(); h.input('e'); expect(send).toHaveBeenCalledTimes(3); h.stop(); await vi.advanceTimersByTimeAsync(10000); h.input('f'); expect(send).toHaveBeenCalledTimes(3);
  }
});
it('honors seconds and HTTP-date Retry-After in the production polling loop', async () => {
  const { requestComments } = await import('./client');
  for (const date of [false, true]) {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-26T00:00:00Z'));
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 429, headers: { 'Retry-After': date ? new Date(Date.now() + 90000).toUTCString() : '90' } }));
    const events = Object.assign(new EventTarget(), { hidden: false });
    const stop = startCommentPolling(async () => { await requestComments('/comments', 'vi', false, (_v): _v is object => true); }, events as unknown as Document);
    await vi.advanceTimersByTimeAsync(15000); expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(89999); expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect(fetchMock).toHaveBeenCalledTimes(2); stop(); fetchMock.mockRestore();
  }
});
it('does not compress network heartbeats after a delayed CSRF/send completion', async () => {
  vi.useFakeTimers(); let complete!: () => void;
  const send = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve; })).mockResolvedValue(undefined);
  const h = createTypingHeartbeat(send); h.input('a'); await vi.advanceTimersByTimeAsync(10000); h.input('b'); expect(send).toHaveBeenCalledTimes(1);
  complete(); await vi.advanceTimersByTimeAsync(2999); h.input('c'); expect(send).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); h.input('d'); expect(send).toHaveBeenCalledTimes(2); h.stop();
});
it('aborts a pending typing request on send, blur timeout and unmount', async () => {
  vi.useFakeTimers(); const signals: AbortSignal[] = [];
  const send = vi.fn(async (signal: AbortSignal) => { signals.push(signal); });
  const h = createTypingHeartbeat(send); h.input('a'); await vi.advanceTimersByTimeAsync(0); h.pause(); expect(signals[0].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(3000); h.input('b'); h.blur(); await vi.advanceTimersByTimeAsync(5001); expect(signals[1].aborted).toBe(true);
  h.focus(); h.input('c'); h.stop(); expect(signals[2].aborted).toBe(true);
});

it('removes all twelve bidi controls from displayed names without stripping other text', async () => {
  const { formatTyping } = await import('@/components/community/Comments');
  const { getMessages } = await import('@/lib/i18n');
  for (const point of [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]) {
    expect(formatTyping(1, [`A${String.fromCodePoint(point)}B`], getMessages('en').community.comments)).toBe('AB is typing…');
  }
  expect(formatTyping(1, ['<b>\u200b\u200c\u200d</b>'], getMessages('en').community.comments)).toBe('<b>\u200b\u200c\u200d</b> is typing…');
});
