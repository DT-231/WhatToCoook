'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import type { Locale, Messages } from '@/lib/i18n';
import {
  formatMemberErrorMessage,
  getMemberMe,
  loginMember,
} from '@/lib/member/client';
import { sanitizeMemberNextPath } from '@/lib/member/tokenFragment';
import { validateEmailField } from '@/lib/member/validation';
import { useMemberSession } from './MemberSessionProvider';
import {
  AuthModeTabs,
  AuthPageShell,
  MemberStatusBanner,
  PasswordField,
} from './MemberUiParts';

export function MemberLoginClient({
  locale,
  m,
  nextPath,
  initialExpired = false,
}: {
  locale: Locale;
  m: Messages;
  nextPath?: string | string[];
  initialExpired?: boolean;
}) {
  const router = useRouter();
  const { setMember } = useMemberSession();
  const mm = m.member;
  const safeNext = sanitizeMemberNextPath(nextPath, locale);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    const errEmail = validateEmailField(email, mm.validation);
    const errPassword = password.length === 0 ? mm.validation.passwordRequired : undefined;
    setEmailError(errEmail);
    setPasswordError(errPassword);
    if (errEmail || errPassword) return;

    setSubmitting(true);
    try {
      await loginMember({ email: email.trim(), password, locale });
      try {
        const profile = await getMemberMe(locale);
        setMember(profile);
      } catch {
        // Bỏ qua nếu /me lỗi tạm thời; trang đích SSR sẽ kiểm tra phiên thật.
      }
      setPassword('');
      router.push(safeNext);
      router.refresh();
    } catch (err) {
      setSubmitError(formatMemberErrorMessage(err, locale));
      setSubmitting(false);
    }
  }

  return (
    <AuthPageShell title={mm.login.heading} subtitle={mm.login.subtitle}>
      <AuthModeTabs
        locale={locale}
        active="login"
        signInLabel={mm.login.tabSignIn}
        signUpLabel={mm.login.tabSignUp}
      />

      {initialExpired && !submitError && (
        <MemberStatusBanner tone="warning" message={mm.login.expiredNotice} />
      )}

      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
        <Input
          id="member-login-email"
          name="email"
          type="email"
          autoComplete="email"
          label={mm.common.emailLabel}
          placeholder={mm.common.emailPlaceholder}
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (emailError) setEmailError(undefined);
          }}
          error={emailError}
          disabled={submitting}
        />

        <PasswordField
          id="member-login-password"
          name="password"
          label={mm.common.passwordLabel}
          placeholder={mm.common.passwordPlaceholder}
          autoComplete="current-password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (passwordError) setPasswordError(undefined);
          }}
          error={passwordError}
          disabled={submitting}
          m={mm.common}
        />

        <div className="flex items-center justify-end">
          <Link
            href={`/${locale}/forgot-password`}
            className="inline-flex min-h-11 items-center font-body text-[15px] font-bold text-black underline"
          >
            {mm.login.forgotLink}
          </Link>
        </div>

        <Button
          type="submit"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="w-full"
        >
          {submitting ? mm.login.submitting : mm.login.submit}
        </Button>
      </form>
    </AuthPageShell>
  );
}
