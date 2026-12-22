'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import type { Locale, Messages } from '@/lib/i18n';

export function AuthPageShell({
  title,
  subtitle,
  cardShadow = 'lg',
  children,
}: {
  title: string;
  subtitle?: string;
  cardShadow?: 'md' | 'lg';
  children: ReactNode;
}) {
  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-5 md:gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
          {title}
        </h1>
        {subtitle && (
          <p className="!m-0 font-body text-base leading-6 text-ink-muted">{subtitle}</p>
        )}
      </div>
      <Card
        className={`flex flex-col gap-3.5 ${cardShadow === 'lg' ? 'shadow-nb-lg' : 'shadow-nb'}`}
      >
        {children}
      </Card>
    </section>
  );
}

export function AuthModeTabs({
  locale,
  active,
  signInLabel,
  signUpLabel,
}: {
  locale: Locale;
  active: 'login' | 'register';
  signInLabel: string;
  signUpLabel: string;
}) {
  const loginActive = active === 'login';
  const baseChip =
    'inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black px-4 py-1 font-mono text-sm leading-[21px] text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link
        href={`/${locale}/login`}
        aria-current={loginActive ? 'page' : undefined}
        className={`${baseChip} ${loginActive ? 'bg-yellow font-bold' : 'bg-white font-medium'}`}
      >
        {signInLabel}
      </Link>
      <Link
        href={`/${locale}/register`}
        aria-current={!loginActive ? 'page' : undefined}
        className={`${baseChip} ${!loginActive ? 'bg-yellow font-bold' : 'bg-white font-medium'}`}
      >
        {signUpLabel}
      </Link>
    </div>
  );
}

export function MemberStatusBanner({
  tone,
  message,
  id,
}: {
  tone: 'error' | 'success' | 'warning';
  message: string;
  id?: string;
}) {
  const boxClass =
    tone === 'error'
      ? 'border-red bg-error-bg'
      : tone === 'warning'
        ? 'border-black bg-yellow'
        : 'border-black bg-green';
  const badgeClass =
    tone === 'error'
      ? 'bg-red'
      : 'bg-white';
  const glyph = tone === 'success' ? '✓' : '!';

  return (
    <div
      id={id}
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-nb border-3 px-3 py-2.5 text-sm leading-[21px] text-black ${boxClass}`}
    >
      <span
        aria-hidden="true"
        className={`grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black font-mono text-[13px] font-bold text-black ${badgeClass}`}
      >
        {glyph}
      </span>
      <p className="!m-0 min-w-0 flex-1 break-words">{message}</p>
    </div>
  );
}

export function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  error,
  hint,
  placeholder,
  autoComplete,
  disabled,
  m,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  placeholder?: string;
  autoComplete?: string;
  disabled?: boolean;
  m: Messages['member']['common'];
}) {
  const [visible, setVisible] = useState(false);
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="font-body text-[15px] leading-[22px] font-bold text-black"
      >
        {label}
      </label>
      <div
        className={`flex min-h-12 w-full items-center gap-1 rounded-nb border-3 bg-white pr-1 shadow-nb-sm focus-within:shadow-nb ${
          error ? 'border-red' : 'border-ink'
        }`}
      >
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          className="min-h-11 min-w-0 flex-1 bg-transparent px-3 py-2 text-base text-black focus:outline-none disabled:cursor-not-allowed disabled:bg-disabled-bg"
        />
        <button
          type="button"
          onClick={() => setVisible((prev) => !prev)}
          disabled={disabled}
          aria-pressed={visible}
          aria-label={visible ? m.hidePasswordAria : m.showPasswordAria}
          className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-nb px-2.5 font-mono text-[13px] font-bold text-black disabled:cursor-not-allowed disabled:text-ink-muted"
        >
          {visible ? m.hidePassword : m.showPassword}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="!m-0 text-[13px] leading-[19px] text-ink-muted">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black"
        >
          ⚠ {error}
        </p>
      )}
    </div>
  );
}

export function useCooldownSeconds() {
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [secondsLeft]);

  return {
    secondsLeft,
    startCooldown: (seconds: number) => {
      if (Number.isFinite(seconds) && seconds > 0) {
        setSecondsLeft(Math.ceil(seconds));
      }
    },
    resetCooldown: () => setSecondsLeft(0),
  };
}

export function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
