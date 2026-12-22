'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import {
  forgotMemberPassword,
  formatMemberErrorMessage,
  MemberApiError,
} from '@/lib/member/client';
import { validateEmailField } from '@/lib/member/validation';
import {
  AuthPageShell,
  formatCountdown,
  MemberStatusBanner,
  useCooldownSeconds,
} from './MemberUiParts';

export function MemberForgotPasswordClient({
  locale,
  m,
}: {
  locale: Locale;
  m: Messages;
}) {
  const mm = m.member;
  const [step, setStep] = useState<'form' | 'sent'>('form');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { secondsLeft, startCooldown } = useCooldownSeconds();

  async function submitResetRequest() {
    if (submitting || secondsLeft > 0) return;
    setSubmitError(null);
    const errEmail = validateEmailField(email, mm.validation);
    setEmailError(errEmail);
    if (errEmail) return;

    setSubmitting(true);
    try {
      await forgotMemberPassword({ email: email.trim(), locale });
      setStep('sent');
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 429 && err.retryAfterSeconds) {
        startCooldown(err.retryAfterSeconds);
      }
      setSubmitError(formatMemberErrorMessage(err, locale));
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitResetRequest();
  }

  if (step === 'sent') {
    const resendLabel = submitting
      ? mm.forgotPassword.resendingButton
      : secondsLeft > 0
        ? formatMessage(mm.forgotPassword.resendCooldown, {
            countdown: formatCountdown(secondsLeft),
          })
        : mm.forgotPassword.resendButton;

    return (
      <AuthPageShell
        title={mm.forgotPassword.sentHeading}
        subtitle={mm.forgotPassword.sentSubtitle}
        cardShadow="md"
      >
        <MemberStatusBanner tone="success" message={mm.forgotPassword.sentBanner} />
        {submitError && <MemberStatusBanner tone="error" message={submitError} />}
        <Button
          type="button"
          variant="secondary"
          disabled={submitting || secondsLeft > 0}
          aria-busy={submitting || undefined}
          onClick={() => void submitResetRequest()}
          className="w-full"
        >
          {resendLabel}
        </Button>
        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-12 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
        >
          {mm.common.backToSignIn}
        </Link>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell
      title={mm.forgotPassword.heading}
      subtitle={mm.forgotPassword.subtitle}
      cardShadow="md"
    >
      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleFormSubmit} noValidate className="flex flex-col gap-3.5">
        <Input
          id="member-forgot-email"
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

        <Button
          type="submit"
          variant="primary"
          disabled={submitting || secondsLeft > 0}
          aria-busy={submitting || undefined}
          className="w-full"
        >
          {submitting ? mm.forgotPassword.submitting : mm.forgotPassword.submit}
        </Button>

        <Link
          href={`/${locale}/login`}
          className="inline-flex min-h-12 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
        >
          {mm.common.backToSignIn}
        </Link>
      </form>
    </AuthPageShell>
  );
}
