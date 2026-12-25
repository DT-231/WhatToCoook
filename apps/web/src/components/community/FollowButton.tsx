'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import type { MemberRelationDto } from '@/lib/community/types';
import { followMember, getMemberRelation, unfollowMember } from '@/lib/community/client';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';

type Props = {
  locale: Locale;
  m: Messages;
  targetMemberId: number;
  targetDisplayName: string;
  initialRelation?: MemberRelationDto | null;
  knownSelf?: boolean;
  onRelationChange?: (next: MemberRelationDto) => void;
};

export function FollowButton({
  locale,
  m,
  targetMemberId,
  targetDisplayName,
  initialRelation,
  knownSelf = false,
  onRelationChange,
}: Props) {
  const router = useRouter();
  const pathname = usePathname() ?? `/${locale}`;
  const { member } = useMemberSession();
  const mf = m.community.follow;

  const hasControlledRelation = initialRelation !== undefined;
  const [fetchedRelation, setFetchedRelation] = useState<MemberRelationDto | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [relationExpired, setRelationExpired] = useState(false);
  const [relationRetry, setRelationRetry] = useState(0);
  const redirectToLogin = useCallback((expired: boolean) => {
    const currentSearch = typeof window !== 'undefined' ? window.location.search : '';
    const nextUrl = `${pathname}${currentSearch}`;
    router.push(`/${locale}/login?next=${encodeURIComponent(nextUrl)}${expired ? '&expired=1' : ''}`);
  }, [locale, pathname, router]);
  const inFlightRef = useRef(false);
  const fetchGenRef = useRef(0);

  const relation = hasControlledRelation ? initialRelation : fetchedRelation;

  useEffect(() => {
    if (knownSelf || !member || hasControlledRelation) {
      return;
    }
    const gen = ++fetchGenRef.current;
    const controller = new AbortController();
    void getMemberRelation(targetMemberId, locale, fetch, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || gen !== fetchGenRef.current) return;
        setFetchedRelation(res);
        setError(null);
        setRelationExpired(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || gen !== fetchGenRef.current) return;
        setFetchedRelation(null);
        if (err instanceof MemberApiError && err.status === 401) {
          setRelationExpired(true);
          setError(m.member.login.expiredNotice);
          return;
        }
        setError(formatMemberErrorMessage(err, locale));
      });
    return () => {
      controller.abort();
    };
  }, [knownSelf, member, hasControlledRelation, targetMemberId, locale, relationRetry, m.member.login.expiredNotice]);

  if (knownSelf) {
    return null;
  }

  // Khách chưa đăng nhập: hiện nút "+ Theo dõi", bấm sẽ mời đăng nhập rồi quay lại.
  if (!member) {
    return (
      <button
        type="button"
        data-testid={`follow-btn-${targetMemberId}`}
        data-follow-state="guest"
        aria-pressed={false}
        aria-label={formatMessage(mf.followAria, { name: targetDisplayName })}
        onClick={() => redirectToLogin(false)}
        className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-[13px] font-bold whitespace-nowrap text-black shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none"
      >
        {mf.follow}
      </button>
    );
  }

  // Thành viên đang tải quan hệ hoặc là chính mình -> không hiện nhầm nút Follow.
  if (!relation || relation.self) {
    return error && !relation ? (
      <div role="alert" data-testid={`follow-error-${targetMemberId}`} className="flex flex-col items-start gap-2">
        <p className="!m-0 font-body text-sm text-ink">{error}</p>
        {relationExpired && (
          <a className="inline-flex min-h-11 items-center underline" href={`/${locale}/login?next=${encodeURIComponent(`${pathname}${typeof window !== 'undefined' ? window.location.search : ''}`)}&expired=1`}>
            {m.nav.signIn}
          </a>
        )}
        <Button type="button" onClick={() => {
          setError(null);
          setRelationRetry((value) => value + 1);
        }}>
          {m.common.retry}
        </Button>
      </div>
    ) : null;
  }

  const stateKind = relation.mutual ? 'friends' : relation.following ? 'following' : 'none';
  const buttonLabel = pending
    ? mf.updating
    : relation.mutual
      ? mf.friends
      : relation.following
        ? mf.following
        : mf.follow;
  const buttonAriaLabel = pending
    ? formatMessage(mf.updatingAria, { name: targetDisplayName })
    : relation.mutual
      ? formatMessage(mf.friendsAria, { name: targetDisplayName })
      : relation.following
        ? formatMessage(mf.followingAria, { name: targetDisplayName })
        : formatMessage(mf.followAria, { name: targetDisplayName });
  const fillClass = relation.mutual
    ? 'bg-lavender'
    : relation.following
      ? 'bg-yellow'
      : 'bg-orange';

  async function handleToggleFollow() {
    if (pending || inFlightRef.current || !relation || relation.self) return;
    inFlightRef.current = true;
    const previous = relation;
    setPending(true);
    setError(null);

    try {
      if (previous.following) {
        await unfollowMember(targetMemberId, locale);
      } else {
        await followMember(targetMemberId, locale);
      }
      const latest = await getMemberRelation(targetMemberId, locale);
      if (!hasControlledRelation) {
        setFetchedRelation(latest);
      }
      onRelationChange?.(latest);
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 401) {
        redirectToLogin(true);
        return;
      }
      if (err instanceof MemberApiError && err.code === 'CANNOT_FOLLOW_SELF') {
        const selfRel: MemberRelationDto = {
          following: false,
          followedBy: false,
          mutual: false,
          self: true,
        };
        if (!hasControlledRelation) {
          setFetchedRelation(selfRel);
        }
        onRelationChange?.(selfRel);
        return;
      }
      // Không lạc quan sai: giữ nguyên trạng thái cũ khi lỗi và hiển thị thông báo.
      if (!hasControlledRelation) {
        setFetchedRelation(previous);
      }
      setError(formatMemberErrorMessage(err, locale));
    } finally {
      inFlightRef.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <button
        type="button"
        data-testid={`follow-btn-${targetMemberId}`}
        data-follow-state={stateKind}
        disabled={pending}
        aria-busy={pending || undefined}
        aria-pressed={relation.following}
        aria-label={buttonAriaLabel}
        onClick={() => void handleToggleFollow()}
        className={`inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black px-4 py-2 font-mono text-[13px] font-bold whitespace-nowrap text-black shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) enabled:hover:shadow-nb-hover enabled:active:shadow-nb-none motion-safe:enabled:hover:[transform:translate(-2px,-2px)] motion-safe:enabled:active:[transform:translate(2px,2px)] motion-reduce:transition-none disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted disabled:shadow-none ${fillClass}`}
      >
        {buttonLabel}
      </button>

      {error && (
        <p
          role="alert"
          data-testid={`follow-error-${targetMemberId}`}
          className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-1.5 font-body text-xs font-semibold text-ink"
        >
          ⚠ {error}
        </p>
      )}
    </div>
  );
}
