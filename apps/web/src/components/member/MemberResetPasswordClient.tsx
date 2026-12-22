'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import type { Locale, Messages } from '@/lib/i18n';
import {
  formatMemberErrorMessage,
  MemberApiError,
  resetMemberPassword,
} from '@/lib/member/client';
import { extractAndClearFragmentToken } from '@/lib/member/tokenFragment';
import {
  validateConfirmPasswordField,
  validateNewPasswordField,
} from '@/lib/member/validation';
import { useMemberSession } from './MemberSessionProvider';
import {
  AuthPageShell,
  MemberStatusBanner,
  PasswordField,
} from './MemberUiParts';

type ResetStage = 'checking' | 'form' | 'success' | 'invalid';

export function MemberResetPasswordClient({
  locale,
  m,
}: {
  locale: Locale;
  m: Messages;
}) {
  const mm = m.member;
  const { setMember } = useMemberSession();
  const [stage, setStage] = useState<ResetStage>('checking');
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const extractedOnceRef = useRef(false);
  const extractedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!extractedOnceRef.current) {
      extractedOnceRef.current = true;
      extractedTokenRef.current = extractAndClearFragmentToken();
    }
    const applyToken = (extracted: string | null) => {
      if (extracted) {
        setToken(extracted);
        setPassword('');
        setConfirmPassword('');
        setPasswordError(undefined);
        setConfirmError(undefined);
        setSubmitError(null);
        setStage('form');
      } else {
        setStage('invalid');
      }
    };
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) applyToken(extractedTokenRef.current);
    });
    const onHashChange = () => {
      const nextToken = extractAndClearFragmentToken();
      if (nextToken) {
        extractedTokenRef.current = nextToken;
        applyToken(nextToken);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !token) return;
    setSubmitError(null);

    const errPass = validateNewPasswordField(password, mm.validation);
    const errConfirm = validateConfirmPasswordField(password, confirmPassword, mm.validation);
    setPasswordError(errPass);
    setConfirmError(errConfirm);
    if (errPass || errConfirm) return;

    setSubmitting(true);
    try {
      await resetMemberPassword({ token, password, locale });
      setToken(null);
      setPassword('');
      setConfirmPassword('');
      setMember(null);
      setStage('success');
    } catch (err) {
      if (err instanceof MemberApiError) {
        if (err.code === 'INVALID_OR_EXPIRED_LINK') {
          setToken(null);
          setPassword('');
          setConfirmPassword('');
          setStage('invalid');
          return;
        }
        if (err.code === 'PASSWORD_COMPROMISED') {
          setPasswordError(mm.validation.passwordCompromised);
          return;
        }
        if (err.status === 400 && err.errors.some((f) => f.field === 'password')) {
          setPasswordError(err.detail);
          return;
        }
      }
      setSubmitError(formatMemberErrorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  if (stage === 'success') {
    return (
      <AuthPageShell title={mm.resetPassword.successHeading} cardShadow="md">
        <MemberStatusBanner tone="success" message={mm.resetPassword.successBody} />
        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-12 w-full items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
        >
          {mm.common.goSignIn}
        </Link>
      </AuthPageShell>
    );
  }

  if (stage === 'invalid' || stage === 'checking') {
    return (
      <AuthPageShell
        title={stage === 'checking' ? mm.resetPassword.heading : mm.resetPassword.invalidHeading}
        cardShadow="md"
      >
        {stage === 'invalid' && (
          <>
            <MemberStatusBanner tone="error" message={mm.resetPassword.invalidBody} />
            <Link
              href={`/${locale}/forgot-password`}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
            >
              {mm.resetPassword.requestNewLink}
            </Link>
          </>
        )}
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell title={mm.resetPassword.heading} subtitle={mm.resetPassword.subtitle}>
      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
        <PasswordField
          id="reset-new-password"
          name="password"
          label={mm.common.newPasswordLabel}
          placeholder={mm.common.passwordPlaceholder}
          hint={mm.resetPassword.passwordHint}
          autoComplete="new-password"
          value={password}
          onChange={(val) => {
            setPassword(val);
            if (passwordError) setPasswordError(undefined);
          }}
          error={passwordError}
          disabled={submitting}
          m={mm.common}
        />

        <PasswordField
          id="reset-confirm-password"
          name="confirmPassword"
          label={mm.common.confirmPasswordLabel}
          placeholder={mm.common.confirmPasswordPlaceholder}
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(val) => {
            setConfirmPassword(val);
            if (confirmError) setConfirmError(undefined);
          }}
          error={confirmError}
          disabled={submitting}
          m={mm.common}
        />

        <Button
          type="submit"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="w-full"
        >
          {submitting ? mm.resetPassword.submitting : mm.resetPassword.submit}
        </Button>
      </form>
    </AuthPageShell>
  );
}
