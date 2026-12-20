import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { Card } from './Card';

export type ErrorLinkAction = {
  href: string;
  label: string;
};

export type ErrorButtonAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
};

type Props = {
  symbol: '?' | '!';
  title: string;
  description: string;
  hint?: string;
  errorKind?: '404' | '403' | 'temporary';
  retryLabel?: string;
  retryDisabled?: boolean;
  onRetry?: () => void;
  primaryLink?: ErrorLinkAction;
  secondaryLink?: ErrorLinkAction;
  secondaryButton?: ErrorButtonAction;
  ariaBusy?: boolean;
  children?: ReactNode;
} & Record<`data-${string}`, string | undefined>;

const primaryLinkClass =
  'inline-flex min-h-12 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm leading-[21px] font-bold tracking-[0.02em] text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

const secondaryLinkClass =
  'inline-flex min-h-12 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm leading-[21px] font-bold tracking-[0.02em] text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none';

export function ErrorPageTemplate({
  symbol,
  title,
  description,
  hint,
  errorKind,
  retryLabel,
  retryDisabled,
  onRetry,
  primaryLink,
  secondaryLink,
  secondaryButton,
  ariaBusy,
  children,
  ...dataProps
}: Props) {
  return (
    <Card
      role="alert"
      aria-busy={ariaBusy || retryDisabled || undefined}
      data-error-template="true"
      data-error-kind={errorKind}
      className="mx-auto flex w-full max-w-[1000px] flex-col items-start gap-4 px-4 py-5 shadow-nb-lg lg:flex-row lg:gap-7 lg:p-7"
      {...dataProps}
    >
      <div
        aria-hidden="true"
        className="grid min-w-22 shrink-0 place-items-center rounded-nb border-3 border-red bg-error-bg px-5 py-4 font-mono text-[56px] leading-[64px] font-bold text-black shadow-nb lg:size-40 lg:p-0"
      >
        {symbol}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h1 className="m-0 font-display text-[24px] leading-[30px] font-extrabold break-words text-black lg:text-[30px] lg:leading-[38px]">
          {title}
        </h1>

        <p className="m-0 font-body text-base leading-6 break-words text-ink-muted">
          {description}
        </p>

        {hint && (
          <p className="m-0 font-body text-sm leading-5 break-words text-ink-muted">{hint}</p>
        )}

        <div className="flex flex-wrap items-start gap-2.5 pt-1">
          {onRetry && retryLabel && (
            <Button
              variant="primary"
              disabled={retryDisabled}
              onClick={onRetry}
              className="min-h-12 px-5 py-2.5 text-sm leading-[21px]"
            >
              {retryLabel}
            </Button>
          )}

          {primaryLink && (
            <Link href={primaryLink.href} className={primaryLinkClass}>
              {primaryLink.label}
            </Link>
          )}

          {secondaryLink && (
            <Link href={secondaryLink.href} className={secondaryLinkClass}>
              {secondaryLink.label}
            </Link>
          )}

          {secondaryButton && (
            <Button
              variant="secondary"
              disabled={secondaryButton.disabled}
              aria-busy={secondaryButton.busy || undefined}
              onClick={secondaryButton.onClick}
              className="min-h-12 px-5 py-2.5 text-sm leading-[21px]"
            >
              {secondaryButton.label}
            </Button>
          )}
        </div>

        {children}
      </div>
    </Card>
  );
}
