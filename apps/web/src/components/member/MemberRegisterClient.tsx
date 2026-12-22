'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import {
  formatMemberErrorMessage,
  MemberApiError,
  registerMember,
  resendMemberVerification,
} from '@/lib/member/client';
import {
  normalizeDisplayNameT04,
  validateDisplayNameField,
  validateEmailField,
} from '@/lib/member/validation';
import {
  AuthModeTabs,
  AuthPageShell,
  formatCountdown,
  MemberStatusBanner,
  useCooldownSeconds,
} from './MemberUiParts';

export function MemberRegisterClient({
  locale,
  m,
}: {
  locale: Locale;
  m: Messages;
}) {
  const mm = m.member;
  const [step, setStep] = useState<'form' | 'wait'>('form');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [displayNameError, setDisplayNameError] = useState<string | undefined>();
  const [emailError, setEmailError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const { secondsLeft, startCooldown, resetCooldown } = useCooldownSeconds();

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);

    const errName = validateDisplayNameField(displayName, mm.validation);
    const errEmail = validateEmailField(email, mm.validation);
    setDisplayNameError(errName);
    setEmailError(errEmail);
    if (errName || errEmail) return;

    setSubmitting(true);
    try {
      await registerMember({
        email: email.trim(),
        displayName: normalizeDisplayNameT04(displayName),
        locale,
      });
      setResendMessage(null);
      setResendError(null);
      resetCooldown();
      setStep('wait');
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 400) {
        const nameViolation = err.errors.find((f) => f.field === 'displayName');
        const emailViolation = err.errors.find((f) => f.field === 'email');
        if (nameViolation) setDisplayNameError(mm.validation.displayNameInvalid);
        if (emailViolation) setEmailError(mm.validation.emailInvalid);
        if (!nameViolation && !emailViolation) {
          setSubmitError(formatMemberErrorMessage(err, locale));
        }
      } else {
        setSubmitError(formatMemberErrorMessage(err, locale));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResend() {
    if (resending || secondsLeft > 0) return;
    setResendError(null);
    setResendMessage(null);
    setResending(true);
    try {
      await resendMemberVerification({ email: email.trim(), locale });
      setResendMessage(mm.register.resendSuccess);
    } catch (err) {
      if (err instanceof MemberApiError && err.status === 429 && err.retryAfterSeconds) {
        startCooldown(err.retryAfterSeconds);
      }
      setResendError(formatMemberErrorMessage(err, locale));
    } finally {
      setResending(false);
    }
  }

  if (step === 'wait') {
    const resendLabel = resending
      ? mm.register.resendingButton
      : secondsLeft > 0
        ? formatMessage(mm.register.resendCooldown, {
            countdown: formatCountdown(secondsLeft),
          })
        : mm.register.resendButton;

    return (
      <AuthPageShell
        title={mm.register.waitHeading}
        subtitle={mm.register.waitSubtitle}
      >
        <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
          {mm.register.waitCardTitle}
        </h2>
        <MemberStatusBanner tone="success" message={mm.register.waitBody} />
        <p className="!m-0 font-body text-[15px] leading-[22px] text-ink-muted">
          {mm.register.waitSpamHint}
        </p>

        {resendMessage && <MemberStatusBanner tone="success" message={resendMessage} />}
        {resendError && <MemberStatusBanner tone="error" message={resendError} />}

        <Button
          type="button"
          variant="secondary"
          disabled={resending || secondsLeft > 0}
          aria-busy={resending || undefined}
          onClick={handleResend}
          className="w-full"
        >
          {resendLabel}
        </Button>

        <Button
          type="button"
          variant="secondary"
          disabled={resending}
          onClick={() => {
            setStep('form');
            setResendError(null);
            setResendMessage(null);
          }}
          className="w-full"
        >
          {mm.register.changeEmail}
        </Button>
      </AuthPageShell>
    );
  }

  return (
    <AuthPageShell title={mm.register.heading} subtitle={mm.register.subtitle}>
      <AuthModeTabs
        locale={locale}
        active="register"
        signInLabel={mm.register.tabSignIn}
        signUpLabel={mm.register.tabSignUp}
      />

      {submitError && <MemberStatusBanner tone="error" message={submitError} />}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-1">
          <Input
            id="member-register-name"
            name="displayName"
            type="text"
            autoComplete="nickname"
            label={mm.common.displayNameLabel}
            placeholder={mm.common.displayNamePlaceholder}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (displayNameError) setDisplayNameError(undefined);
            }}
            error={displayNameError}
            disabled={submitting}
          />
          <p className="!m-0 text-[13px] leading-[19px] text-ink-muted">
            {mm.register.displayNameHint}
          </p>
        </div>

        <Input
          id="member-register-email"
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
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="w-full"
        >
          {submitting ? mm.register.submitting : mm.register.submit}
        </Button>
      </form>
    </AuthPageShell>
  );
}
