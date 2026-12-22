'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import {
  confirmMemberVerification,
  formatMemberErrorMessage,
  MemberApiError,
  resendMemberVerification,
} from '@/lib/member/client';
import { extractAndClearFragmentToken } from '@/lib/member/tokenFragment';
import {
  validateConfirmPasswordField,
  validateEmailField,
  validateNewPasswordField,
} from '@/lib/member/validation';
import {
  AuthPageShell,
  formatCountdown,
  MemberStatusBanner,
  PasswordField,
  useCooldownSeconds,
} from './MemberUiParts';

type VerifyStage = 'checking' | 'form' | 'success' | 'invalid';

export function MemberVerifyEmailClient({
  locale,
  m,
}: {
  locale: Locale;
  m: Messages;
}) {
  const mm = m.member;
  const [stage, setStage] = useState<VerifyStage>('checking');
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [confirmError, setConfirmError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [resendEmail, setResendEmail] = useState('');
  const [resendEmailError, setResendEmailError] = useState<string | undefined>();
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const { secondsLeft, startCooldown } = useCooldownSeconds();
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

  async function handleConfirmSubmit(e: FormEvent<HTMLFormElement>) {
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
      await confirmMemberVerification({ token, password, locale });
      setToken(null);
      setPassword('');
      setConfirmPassword('');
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

  async function handleResendSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (resending || secondsLeft > 0) return;
    setResendStatus(null);
    setResendError(null);

    const errEmail = validateEmailField(resendEmail, mm.validation);
    setResendEmailError(errEmail);
    if (errEmail) return;

    setResending(true);
    try {
      await resendMemberVerification({ email: resendEmail.trim(), locale });
      setResendStatus(mm.verifyEmail.resendAccepted);
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 429 && err.retryAfterSeconds) {
        startCooldown(err.retryAfterSeconds);
      }
      setResendError(formatMemberErrorMessage(err, locale));
    } finally {
      setResending(false);
    }
  }

  if (stage === 'success') {
    return (
      <AuthPageShell title={mm.verifyEmail.successHeading} cardShadow="md">
        <MemberStatusBanner tone="success" message={mm.verifyEmail.successBody} />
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
    const resendLabel = resending
      ? mm.verifyEmail.resending
      : secondsLeft > 0
        ? formatMessage(mm.register.resendCooldown, {
            countdown: formatCountdown(secondsLeft),
          })
        : mm.verifyEmail.resendSubmit;

    return (
      <AuthPageShell
        title={stage === 'checking' ? mm.verifyEmail.heading : mm.verifyEmail.invalidHeading}
        cardShadow="md"
      >
        {stage === 'invalid' && (
          <>
            <MemberStatusBanner tone="error" message={mm.verifyEmail.invalidBody} />
            <form onSubmit={handleResendSubmit} noValidate className="flex flex-col gap-3.5 pt-1">
              <h2 className="!m-0 font-display text-lg font-bold text-black">
                {mm.verifyEmail.resendHeading}
              </h2>
              {resendStatus && <MemberStatusBanner tone="success" message={resendStatus} />}
              {resendError && <MemberStatusBanner tone="error" message={resendError} />}
              <Input
                id="verify-resend-email"
                name="email"
                type="email"
                autoComplete="email"
                label={mm.common.emailLabel}
                placeholder={mm.common.emailPlaceholder}
                value={resendEmail}
                onChange={(e) => {
                  setResendEmail(e.target.value);
                  if (resendEmailError) setResendEmailError(undefined);
                }}
                error={resendEmailError}
                disabled={resending}
              />
              <Button
                type="submit"
                disabled={resending || secondsLeft > 0}
                aria-busy={resending || undefined}
                className="w-full"
              >
                {resendLabel}
              </Button>
            </form>
            <Link
              href={`/${locale}/login`}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
            >
              {mm.common.backToSignIn}
            </Link>
          </>
        )}
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell title={mm.verifyEmail.heading} subtitle={mm.verifyEmail.subtitle}>
      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleConfirmSubmit} noValidate className="flex flex-col gap-3.5">
        <PasswordField
          id="verify-new-password"
          name="password"
          label={mm.common.newPasswordLabel}
          placeholder={mm.common.passwordPlaceholder}
          hint={mm.verifyEmail.passwordHint}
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
          id="verify-confirm-password"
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
          {submitting ? mm.verifyEmail.submitting : mm.verifyEmail.submit}
        </Button>
      </form>
    </AuthPageShell>
  );
}
