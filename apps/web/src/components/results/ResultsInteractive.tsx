'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogIngredient } from '@/lib/kitchen/catalog';
import {
  readKitchenStorage,
  reconcileKitchenWithCatalog,
  updateKitchenStore,
  writeKitchenStorage,
  type KitchenState,
} from '@/lib/kitchen/store';
import {
  buildKitchenHref,
  buildResultsFilterHref,
  type ResultsErrorKind,
} from '@/lib/results/match';

const linkButtonBase =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-white px-5 py-2.5 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

export function ResultsKitchenSync({
  locale,
  kitchen,
  hasUrlKitchen,
  activeCuisineId,
  catalogIngredients,
}: {
  locale: Locale;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  activeCuisineId: string | null;
  catalogIngredients: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[] | null;
}) {
  const router = useRouter();

  useEffect(() => {
    if (hasUrlKitchen) {
      updateKitchenStore(() => kitchen);
      return;
    }
    if (!catalogIngredients) return;
    const stored = reconcileKitchenWithCatalog(readKitchenStorage(), catalogIngredients);
    if (stored.selected.length > 0 || stored.off.length > 0) {
      router.replace(buildResultsFilterHref(locale, stored, activeCuisineId));
    }
  }, [locale, kitchen, hasUrlKitchen, activeCuisineId, catalogIngredients, router]);

  return null;
}

export function EditKitchenLink({
  locale,
  kitchen,
  hasUrlKitchen,
  label,
  preserveExplicitEmpty = false,
  className,
}: {
  locale: Locale;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  label: string;
  preserveExplicitEmpty?: boolean;
  className?: string;
}) {
  const href = buildKitchenHref(locale, kitchen, preserveExplicitEmpty);
  return (
    <Link
      href={href}
      onClick={() => {
        if (hasUrlKitchen) {
          writeKitchenStorage(kitchen);
        }
      }}
      className={[linkButtonBase, className].filter(Boolean).join(' ')}
    >
      {label}
    </Link>
  );
}

export function ResultsEmptyCard({
  locale,
  m,
  kitchen,
  hasUrlKitchen,
  activeCuisineName,
  preserveExplicitEmpty = false,
}: {
  locale: Locale;
  m: Messages;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  activeCuisineName: string | null;
  preserveExplicitEmpty?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const clearHref = buildResultsFilterHref(locale, kitchen, null, preserveExplicitEmpty);
  const hint = activeCuisineName
    ? m.results.emptyFilteredHint.replace('{cuisine}', activeCuisineName)
    : m.results.emptyAllHint;

  return (
    <Card
      className="flex flex-col items-center gap-4 shadow-nb-lg"
      aria-busy={isPending || undefined}
      data-empty-kind={activeCuisineName ? 'filtered' : 'all'}
    >
      <EmptyState message={m.msg.m02} />
      <p className="m-0 max-w-[60ch] text-center text-base leading-normal text-ink-muted">{hint}</p>
      <div className="flex w-full flex-col justify-center gap-3 pb-4 sm:w-auto sm:flex-row">
        {activeCuisineName && (
          <Button
            variant="primary"
            data-clear-filter-href={clearHref}
            onClick={() => startTransition(() => router.push(clearHref))}
          >
            {m.results.clearFilter}
          </Button>
        )}
        <EditKitchenLink
          locale={locale}
          kitchen={kitchen}
          hasUrlKitchen={hasUrlKitchen}
          label={m.results.editKitchen}
          preserveExplicitEmpty={preserveExplicitEmpty}
        />
      </div>
    </Card>
  );
}

export function ResultsErrorCard({
  locale,
  m,
  kitchen,
  hasUrlKitchen,
  errorKind = 'load_failed',
  preserveExplicitEmpty = false,
}: {
  locale: Locale;
  m: Messages;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  errorKind?: ResultsErrorKind;
  preserveExplicitEmpty?: boolean;
}) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();
  const isLimitExceeded = errorKind === 'limit_exceeded';

  return (
    <Card
      className="flex flex-col items-center gap-4 shadow-nb-lg"
      aria-busy={isRefreshing || undefined}
      data-error-kind={errorKind}
    >
      <ErrorState
        message={isLimitExceeded ? m.results.limitExceededError : m.msg.m03}
        retryLabel={isLimitExceeded ? undefined : m.common.retry}
        onRetry={isLimitExceeded ? undefined : () => startTransition(() => router.refresh())}
      />
      {!isLimitExceeded && (
        <p className="m-0 max-w-[60ch] text-center text-sm leading-normal text-ink-muted">
          {m.results.errorHint}
        </p>
      )}
      <div className="pb-4">
        <EditKitchenLink
          locale={locale}
          kitchen={kitchen}
          hasUrlKitchen={hasUrlKitchen}
          label={m.results.editKitchen}
          preserveExplicitEmpty={preserveExplicitEmpty}
        />
      </div>
    </Card>
  );
}
