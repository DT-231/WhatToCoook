'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { Locale, Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, logoutMember } from '@/lib/member/client';
import type { MemberDeleteResponse, MemberProfile } from '@/lib/member/types';
import { DeleteAccountModal } from './DeleteAccountModal';
import { useMemberSession } from './MemberSessionProvider';
import { AuthPageShell, MemberStatusBanner } from './MemberUiParts';

type AccountOutcome =
  | { kind: 'active' }
  | { kind: 'deleted'; notificationSent: boolean }
  | { kind: 'uncertain' };

export function MemberAccountClient({
  locale,
  m,
  initialProfile,
}: {
  locale: Locale;
  m: Messages;
  initialProfile: MemberProfile;
}) {
  const router = useRouter();
  const { setMember } = useMemberSession();
  const mm = m.member;

  const [profile, setProfile] = useState<MemberProfile | null>(initialProfile);
  const [outcome, setOutcome] = useState<AccountOutcome>({ kind: 'active' });
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  async function handleLogout() {
    if (loggingOut) return;
    setLogoutError(null);
    setLoggingOut(true);
    try {
      await logoutMember(locale);
      setProfile(null);
      setMember(null);
      router.push(`/${locale}/login`);
      router.refresh();
    } catch (err) {
      setLogoutError(formatMemberErrorMessage(err, locale));
      setLoggingOut(false);
    }
  }

  function handleDeleted(result: MemberDeleteResponse) {
    setDeleteModalOpen(false);
    setProfile(null);
    setMember(null);
    setOutcome({ kind: 'deleted', notificationSent: result.notificationSent });
  }

  function handleSessionUncertain() {
    setDeleteModalOpen(false);
    setProfile(null);
    setMember(null);
    setOutcome({ kind: 'uncertain' });
  }

  if (outcome.kind === 'deleted') {
    return (
      <AuthPageShell title={mm.account.deleteSuccessHeading} cardShadow="md">
        {outcome.notificationSent ? (
          <MemberStatusBanner tone="success" message={mm.account.deleteSuccessBody} />
        ) : (
          <MemberStatusBanner tone="warning" message={mm.account.deleteMailFailedWarning} />
        )}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
          >
            {mm.common.goHome}
          </Link>
          <Link
            href={`/${locale}/login`}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
          >
            {mm.common.goSignIn}
          </Link>
        </div>
      </AuthPageShell>
    );
  }

  if (outcome.kind === 'uncertain') {
    return (
      <AuthPageShell title={mm.account.heading} cardShadow="md">
        <MemberStatusBanner tone="warning" message={mm.account.deleteSessionUncertain} />
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link
            href={`/${locale}/login`}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
          >
            {mm.common.goSignIn}
          </Link>
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
          >
            {mm.common.goHome}
          </Link>
        </div>
      </AuthPageShell>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
          {mm.account.heading}
        </h1>
        <p className="!m-0 font-body text-base leading-6 text-ink-muted">
          {mm.account.subtitle}
        </p>
      </div>

      <Card className="flex flex-col gap-4 shadow-nb">
        <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
          {mm.account.profileCardTitle}
        </h2>

        {logoutError && <MemberStatusBanner tone="error" message={logoutError} />}

        <div className="flex flex-col gap-1.5">
          <span className="font-body text-[15px] leading-[22px] font-bold text-black">
            {mm.common.displayNameReadonlyLabel}
          </span>
          <div
            data-testid="member-account-display-name"
            className="flex min-h-12 items-center rounded-nb border-3 border-ink bg-paper px-3 py-2.5 font-body text-base break-words text-black"
          >
            {profile?.displayName ?? ''}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="font-body text-[15px] leading-[22px] font-bold text-black">
            {mm.common.emailReadonlyLabel}
          </span>
          <div
            data-testid="member-account-email"
            className="flex min-h-12 items-center rounded-nb border-3 border-ink bg-paper px-3 py-2.5 font-body text-base break-all text-ink-muted"
          >
            {profile?.email ?? ''}
          </div>
          <p className="!m-0 text-[13px] leading-[19px] text-ink-muted">
            {mm.account.privateNote}
          </p>
        </div>

        <div className="flex flex-col gap-3 pt-1 sm:flex-row">
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none"
          >
            {mm.common.goHome}
          </Link>
          <Link
            href={`/${locale}/suggestions`}
            data-testid="member-account-suggestions"
            className="inline-flex min-h-12 flex-1 items-center justify-center rounded-nb border-3 border-black bg-yellow px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none"
          >
            {m.nav.mySuggestions}
          </Link>
          <Button
            type="button"
            variant="secondary"
            disabled={loggingOut}
            aria-busy={loggingOut || undefined}
            onClick={handleLogout}
            className="flex-1"
          >
            {loggingOut ? mm.account.signingOut : mm.account.signOut}
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-3.5 shadow-nb-sm">
        <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
          {mm.account.dangerCardTitle}
        </h2>
        <p className="!m-0 font-body text-[15px] leading-[22px] text-ink-muted">
          {mm.account.dangerDescription}
        </p>
        <Button
          type="button"
          variant="danger"
          onClick={() => setDeleteModalOpen(true)}
          className="w-full"
        >
          {mm.account.openDeleteModal}
        </Button>
      </Card>

      <DeleteAccountModal
        open={deleteModalOpen}
        locale={locale}
        m={m}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={handleDeleted}
        onSessionUncertain={handleSessionUncertain}
      />
    </section>
  );
}
