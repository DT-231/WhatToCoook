'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { Button } from '@/components/ui/Button';
import { ensureCsrfHeader, parseMemberApiError, formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import type { Locale, Messages } from '@/lib/i18n';

type Kind = 'like' | 'love' | 'yum' | 'wow';
export type ReactionSummary = { counts: Record<Kind, number>; total: number; mine?: Kind | null };
const kinds: Kind[] = ['like', 'love', 'yum', 'wow'];
export function ReactionBar({ postId, locale, m, initial }: { postId: number; locale: Locale; m: Messages; initial?: ReactionSummary }) {
  const { member } = useMemberSession();
  const pathname = usePathname();
  const [summary, setSummary] = useState<ReactionSummary | undefined>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [login, setLogin] = useState(false);
  const busy = useRef(false);
  const revision = useRef(0);
  const loginHref = `/${locale}/login?next=${encodeURIComponent(pathname ?? `/${locale}/posts/${postId}`)}`;
  useEffect(() => {
    if (!member && initial) return;
    const controller = new AbortController();
    const startedAt = revision.current;
    void fetch(`/api/${member ? 'member' : 'public'}/posts/${postId}/reactions`, { cache: 'no-store', credentials: member ? 'same-origin' : 'omit', signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw await parseMemberApiError(res, locale);
        const value = await res.json() as ReactionSummary;
        if (!controller.signal.aborted && startedAt === revision.current) setSummary(value);
      }).catch((err: unknown) => {
        if (!controller.signal.aborted && startedAt === revision.current) {
          setError(formatMemberErrorMessage(err, locale));
          setLogin(err instanceof MemberApiError && err.status === 401);
        }
      });
    return () => controller.abort();
  }, [postId, member, locale, initial]);
  async function toggle(kind: Kind) {
    if (busy.current) return;
    if (!member) { setLogin(true); return; }
    busy.current = true;
    revision.current++;
    setPending(true);
    setError(null);
    setLogin(false);
    try {
      const csrf = await ensureCsrfHeader(locale, fetch);
      const removing = summary?.mine === kind;
      const res = await fetch(`/api/member/posts/${postId}/reaction`, {
        method: removing ? 'DELETE' : 'PUT', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', [csrf.headerName]: csrf.token },
        body: removing ? undefined : JSON.stringify({ kind }),
      });
      if (!res.ok) throw await parseMemberApiError(res, locale);
      if (removing && summary) {
        setSummary({ counts: { ...summary.counts, [kind]: Math.max(0, summary.counts[kind] - 1) }, total: Math.max(0, summary.total - 1), mine: null });
      } else setSummary(await res.json() as ReactionSummary);
    } catch (err) {
      setError(formatMemberErrorMessage(err, locale));
      setLogin(err instanceof MemberApiError && err.status === 401);
    } finally { busy.current = false; setPending(false); }
  }
  return <div className="flex flex-col gap-2" data-testid={`reactions-${postId}`}>
    <div role="group" aria-label={m.community.reactions.label} className="flex flex-wrap gap-2">
      {kinds.map(kind => <Button key={kind} type="button" variant={summary?.mine === kind ? 'primary' : 'secondary'} className="gap-2" disabled={pending} aria-busy={pending || undefined} aria-pressed={summary?.mine === kind}  onClick={() => void toggle(kind)}>
        {m.community.reactions[kind]} <span aria-hidden="true">{summary?.mine === kind ? '✓ ' : ''}{summary?.counts[kind] ?? 0}</span>
      </Button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {login && <a href={loginHref} className="inline-flex min-h-11 items-center underline">{m.community.reactions.login}</a>}
  </div>;
}
