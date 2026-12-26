import { MemberApiError } from '@/lib/member/client';

// Scheduling is separate from React so fake timers exercise the production loop.
export function startCommentPolling(run: (signal: AbortSignal) => Promise<void>, visibility: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document) {
  let stopped = false, inFlight = false, delay = 15000;
  let timer: ReturnType<typeof setTimeout>;
  const controller = new AbortController();
  function schedule() { if (!stopped && !visibility.hidden) timer = setTimeout(poll, delay); }
  async function poll() {
    if (stopped || visibility.hidden || inFlight) return;
    inFlight = true;
    try { await run(controller.signal); delay = 15000; }
    catch (err) { delay = Math.max(Math.min(delay * 2, 60000), err instanceof MemberApiError ? (err.retryAfterSeconds ?? 0) * 1000 : 0); }
    finally { inFlight = false; schedule(); }
  }
  function visible() { clearTimeout(timer); if (!visibility.hidden) void poll(); }
  visibility.addEventListener('visibilitychange', visible);
  schedule();
  return () => { stopped = true; clearTimeout(timer); controller.abort(); visibility.removeEventListener('visibilitychange', visible); };
}

export function createTypingHeartbeat(send: (signal: AbortSignal) => Promise<unknown>, now = Date.now) {
  let controller = new AbortController();
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  function pause() { controller.abort(); controller = new AbortController(); }
  let last = -Infinity, pending = false, stopped = false, pauseUntil = 0, blurredAt = Infinity;
  return { input(body: string) {
    if (stopped || now() - blurredAt > 5000 || now() < pauseUntil || !body.trim() || pending || now() - last < 3000) return;
    last = now(); pending = true;
    void send(controller.signal).catch((err: unknown) => { if (err instanceof MemberApiError && (err.status === 401 || err.status === 429)) pauseUntil = now() + Math.max(3000, (err.retryAfterSeconds ?? 0) * 1000); }).finally(() => { last = now(); pending = false; });
  }, pause, blur() { blurredAt = now(); clearTimeout(blurTimer); blurTimer = setTimeout(pause, 5000); }, focus() { clearTimeout(blurTimer); blurredAt = Infinity; }, stop() { stopped = true; clearTimeout(blurTimer); controller.abort(); } };
}
