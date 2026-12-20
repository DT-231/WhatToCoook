'use client';

import { useRouter } from 'next/navigation';
import { useRef, useTransition, type KeyboardEvent } from 'react';
import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import type { KitchenState } from '@/lib/kitchen/store';
import {
  buildResultsFilterHref,
  sanitizeRecipeDraft,
  type ResultsUrlContext,
} from '@/lib/results/match';

type Props = {
  locale: Locale;
  m: Messages;
  cuisines: readonly CatalogRef[];
  activeCuisineId: string | null;
  kitchen: KitchenState;
  preserveExplicitEmpty?: boolean;
  searchContext?: ResultsUrlContext;
};

export function cuisineChipClassName(isActive: boolean): string {
  return [
    'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-sm border-2 border-black px-4 py-2 font-mono text-[15px] leading-[normal] tracking-[0.02em] text-black shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) motion-reduce:transition-none',
    isActive
      ? 'bg-yellow font-bold'
      : 'bg-white font-medium hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)]',
  ].join(' ');
}

export function handleRovingGroupKeyDown(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  total: number,
  buttons: readonly (HTMLButtonElement | null)[],
): void {
  if (total <= 1) return;
  let nextIndex: number | null = null;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIndex = (index + 1) % total;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIndex = (index - 1 + total) % total;
  } else if (event.key === 'Home') {
    nextIndex = 0;
  } else if (event.key === 'End') {
    nextIndex = total - 1;
  }
  if (nextIndex !== null) {
    event.preventDefault();
    buttons[nextIndex]?.focus();
  }
}

export function CuisineFilter({
  locale,
  m,
  cuisines,
  activeCuisineId,
  kitchen,
  preserveExplicitEmpty = false,
  searchContext,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const options = [
    {
      id: null as string | null,
      key: 'all',
      label: m.results.cuisineAll,
      href: buildResultsFilterHref(locale, kitchen, null, preserveExplicitEmpty, searchContext),
    },
    ...cuisines.map((cuisine) => ({
      id: cuisine.id,
      key: cuisine.id,
      label: cuisine.name[locale],
      href: buildResultsFilterHref(
        locale,
        kitchen,
        cuisine.id,
        preserveExplicitEmpty,
        searchContext,
      ),
    })),
  ];

  return (
    <section
      aria-labelledby="cuisine-filter-heading"
      aria-busy={isPending || undefined}
      className="flex flex-col gap-2.5"
    >
      <h2
        id="cuisine-filter-heading"
        className="m-0 font-mono text-xs leading-[normal] font-bold tracking-[0.02em] text-ink-muted uppercase"
      >
        {m.results.cuisineFilterLabel}
      </h2>

      <div role="group" aria-labelledby="cuisine-filter-heading" className="flex flex-wrap gap-2.5">
        {options.map((option, index) => {
          const isActive = option.id === activeCuisineId;
          return (
            <button
              key={option.key}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              aria-pressed={isActive}
              data-cuisine-id={option.key}
              data-filter-href={option.href}
              onKeyDown={(event) =>
                handleRovingGroupKeyDown(event, index, options.length, buttonRefs.current)
              }
              onClick={() => {
                if (isActive) return;
                let targetHref = option.href;
                if (typeof window !== 'undefined' && searchContext?.mode === 'name') {
                  const liveParams = new URLSearchParams(window.location.search);
                  if (liveParams.has('dq')) {
                    targetHref = buildResultsFilterHref(
                      locale,
                      kitchen,
                      option.id,
                      preserveExplicitEmpty,
                      { ...searchContext, draftQuery: sanitizeRecipeDraft(liveParams.get('dq')) },
                    );
                  }
                }
                startTransition(() => router.push(targetHref));
              }}
              className={cuisineChipClassName(isActive)}
            >
              {isActive && <span aria-hidden="true">✓</span>}
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
