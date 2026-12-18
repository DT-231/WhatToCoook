'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { getMessages, isLocale } from '@/lib/i18n';

const secondaryLinkClass =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-white px-5 py-3 font-display text-base leading-[normal] font-bold text-ink no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

export default function RecipeError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale: rawLocale } = useParams<{ locale: string }>();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleRetry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  return (
    <Card
      role="alert"
      aria-busy={isPending || undefined}
      data-recipe-error="true"
      className="mx-auto flex max-w-[960px] flex-col gap-6 p-6 shadow-nb-lg sm:flex-row sm:items-start md:p-8"
    >
      <div
        aria-hidden="true"
        className="grid size-24 shrink-0 place-items-center rounded-nb border-3 border-red bg-error-bg font-display text-2xl leading-none font-extrabold text-ink shadow-nb sm:size-32 sm:text-3xl"
      >
        !
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h1 className="m-0 text-2xl leading-tight font-extrabold text-ink sm:text-3xl">
          {m.recipe.errorTitle}
        </h1>
        <p className="m-0 text-base leading-normal font-bold text-ink">{m.msg.m03}</p>
        <p className="m-0 max-w-[62ch] text-sm leading-normal text-ink-muted">
          {m.recipe.errorHint}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button variant="primary" disabled={isPending} onClick={handleRetry}>
            {m.common.retry}
          </Button>
          <Link href={`/${locale}`} className={secondaryLinkClass}>
            {m.recipe.goHome}
          </Link>
        </div>
      </div>
    </Card>
  );
}
