'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import type { Locale, Messages } from '@/lib/i18n';
import {
  orderDefaultSpices,
  type CatalogIngredient,
  type PublicCatalog,
} from '@/lib/kitchen/catalog';
import {
  getKitchenServerSnapshot,
  getKitchenSnapshot,
  readKitchenStorage,
  reconcileKitchenWithCatalog,
  subscribeKitchenStore,
  updateKitchenStore,
  writeKitchenStorage,
  type KitchenState,
} from '@/lib/kitchen/store';
import {
  buildKitchenHref,
  buildResultsFilterHref,
  sanitizeRecipeQuery,
  type ResultsErrorKind,
  type ResultsUrlContext,
  type SearchMode,
} from '@/lib/results/match';
import { KitchenCombineCard, NameSearchForm, SearchModeSwitch } from './NameSearchControls';

const linkButtonBase =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

function useEffectiveResultsKitchen(
  urlKitchen: KitchenState,
  hasUrlKitchen: boolean,
  catalogIngredients: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[] | null,
): KitchenState {
  const storedRaw = useSyncExternalStore(
    subscribeKitchenStore,
    getKitchenSnapshot,
    getKitchenServerSnapshot,
  );
  return useMemo(() => {
    if (hasUrlKitchen) return urlKitchen;
    return catalogIngredients
      ? reconcileKitchenWithCatalog(storedRaw, catalogIngredients)
      : storedRaw;
  }, [hasUrlKitchen, urlKitchen, storedRaw, catalogIngredients]);
}

export function ResultsKitchenSync({
  locale,
  kitchen,
  hasUrlKitchen,
  activeCuisineId,
  catalogIngredients,
  searchContext,
}: {
  locale: Locale;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  activeCuisineId: string | null;
  catalogIngredients: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[] | null;
  searchContext?: ResultsUrlContext;
}) {
  const router = useRouter();
  const mode = searchContext?.mode ?? 'kitchen';
  const query = searchContext?.query ?? null;
  const useKitchen = searchContext?.useKitchen ?? true;
  const draftQuery = searchContext?.draftQuery ?? null;

  useEffect(() => {
    if (hasUrlKitchen) {
      updateKitchenStore(() => kitchen);
      return;
    }
    if (mode === 'name' && !useKitchen) {
      return;
    }
    if (!catalogIngredients) return;
    const stored = reconcileKitchenWithCatalog(readKitchenStorage(), catalogIngredients);
    if (stored.selected.length > 0 || stored.off.length > 0) {
      router.replace(
        buildResultsFilterHref(locale, stored, activeCuisineId, false, {
          mode,
          query,
          useKitchen,
          draftQuery,
        }),
      );
    }
  }, [
    locale,
    kitchen,
    hasUrlKitchen,
    activeCuisineId,
    catalogIngredients,
    mode,
    query,
    useKitchen,
    draftQuery,
    router,
  ]);

  return null;
}

export function ResultsSearchControls({
  locale,
  m,
  mode,
  query,
  draftQuery = null,
  useKitchen,
  kitchen,
  hasUrlKitchen,
  preserveExplicitEmpty = false,
  activeCuisineId,
  catalog,
  queryError = null,
}: {
  locale: Locale;
  m: Messages;
  mode: SearchMode;
  query: string;
  draftQuery?: string | null;
  useKitchen: boolean;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  preserveExplicitEmpty?: boolean;
  activeCuisineId: string | null;
  catalog: PublicCatalog | null;
  queryError?: string | null;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [liveDraft, setLiveDraft] = useState<string>(
    draftQuery !== undefined && draftQuery !== null ? draftQuery : query,
  );
  const liveKitchen = useEffectiveResultsKitchen(
    kitchen,
    hasUrlKitchen,
    catalog ? catalog.ingredients : null,
  );

  const ingredientById = useMemo(
    () => new Map((catalog?.ingredients ?? []).map((item) => [item.id, item])),
    [catalog],
  );
  const selectedItems = useMemo(
    () =>
      liveKitchen.selected
        .map((id) => ingredientById.get(id))
        .filter((item): item is CatalogIngredient => Boolean(item && !item.defaultAvailable)),
    [liveKitchen.selected, ingredientById],
  );
  const enabledSpices = useMemo(() => {
    if (!catalog) return [];
    const offSet = new Set(liveKitchen.off);
    return orderDefaultSpices(catalog.ingredients).filter((spice) => !offSet.has(spice.id));
  }, [catalog, liveKitchen.off]);

  const effectiveEditQuery = sanitizeRecipeQuery(liveDraft);
  const activeDraftOverride = liveDraft !== query ? liveDraft : null;

  const kitchenModeHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    activeCuisineId,
    preserveExplicitEmpty,
    { mode: 'kitchen' },
  );
  const nameModeHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    activeCuisineId,
    preserveExplicitEmpty,
    { mode: 'name', query: query || null, useKitchen, draftQuery: activeDraftOverride },
  );
  const toggleUseKitchenHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    activeCuisineId,
    preserveExplicitEmpty,
    {
      mode: 'name',
      query: query || null,
      useKitchen: !useKitchen,
      draftQuery: activeDraftOverride,
    },
  );

  const handleClearToKitchen = () => {
    startTransition(() => router.push(kitchenModeHref));
  };

  return (
    <div className="flex flex-col gap-5">
      <SearchModeSwitch
        m={m}
        activeMode={mode}
        nameHref={nameModeHref}
        kitchenHref={kitchenModeHref}
        onSelectMode={(nextMode) => {
          const targetHref = nextMode === 'name' ? nameModeHref : kitchenModeHref;
          startTransition(() => router.push(targetHref));
        }}
      />

      {mode === 'name' && (
        <>
          <Card className="shadow-nb-lg">
            <NameSearchForm
              key={`${query}::${draftQuery ?? ''}`}
              m={m}
              initialQuery={query}
              initialDraft={draftQuery}
              initialError={queryError}
              clearHref={kitchenModeHref}
              isPending={isPending}
              onDraftChange={setLiveDraft}
              onSubmitQuery={(nextQuery) => {
                const targetHref = buildResultsFilterHref(
                  locale,
                  liveKitchen,
                  activeCuisineId,
                  preserveExplicitEmpty,
                  { mode: 'name', query: nextQuery, useKitchen },
                );
                startTransition(() => router.push(targetHref));
              }}
              onClearToKitchen={handleClearToKitchen}
            />
          </Card>

          <KitchenCombineCard
            locale={locale}
            m={m}
            useKitchen={useKitchen}
            query={query}
            editQuery={effectiveEditQuery}
            cuisineId={activeCuisineId}
            kitchen={liveKitchen}
            hasUrlKitchen={hasUrlKitchen}
            preserveExplicitEmpty={preserveExplicitEmpty}
            selectedItems={selectedItems}
            enabledSpices={enabledSpices}
            catalogLoaded={Boolean(catalog)}
            toggleHref={toggleUseKitchenHref}
            onToggleUseKitchen={(nextUseKitchen) => {
              const targetHref = buildResultsFilterHref(
                locale,
                liveKitchen,
                activeCuisineId,
                preserveExplicitEmpty,
                {
                  mode: 'name',
                  query: query || null,
                  useKitchen: nextUseKitchen,
                  draftQuery: activeDraftOverride,
                },
              );
              startTransition(() => router.push(targetHref));
            }}
          />
        </>
      )}
    </div>
  );
}

export function EditKitchenLink({
  locale,
  kitchen,
  hasUrlKitchen,
  label,
  preserveExplicitEmpty = false,
  cuisineId = null,
  query = null,
  useKitchen = false,
  onNavigate,
  className,
}: {
  locale: Locale;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  label: string;
  preserveExplicitEmpty?: boolean;
  cuisineId?: string | null;
  query?: string | null;
  useKitchen?: boolean;
  onNavigate?: () => void;
  className?: string;
}) {
  const href = buildKitchenHref(locale, kitchen, preserveExplicitEmpty, {
    includeKitchenParams: hasUrlKitchen,
    cuisineId,
    query,
    useKitchen,
  });
  return (
    <Link
      href={href}
      onClick={(event) => {
        if (hasUrlKitchen) {
          writeKitchenStorage(kitchen);
        }
        if (
          onNavigate &&
          event &&
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault();
          onNavigate();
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
  activeCuisineId = null,
  activeCuisineName,
  preserveExplicitEmpty = false,
  catalogIngredients = null,
  searchContext,
}: {
  locale: Locale;
  m: Messages;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  activeCuisineId?: string | null;
  activeCuisineName: string | null;
  preserveExplicitEmpty?: boolean;
  catalogIngredients?: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[] | null;
  searchContext?: ResultsUrlContext;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const liveKitchen = useEffectiveResultsKitchen(kitchen, hasUrlKitchen, catalogIngredients);
  const query = searchContext?.query ?? '';
  const isNameSearch = (searchContext?.mode ?? 'kitchen') === 'name' && query.length > 0;
  const clearFilterHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    null,
    preserveExplicitEmpty,
    searchContext,
  );
  const clearKeywordHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    activeCuisineId,
    preserveExplicitEmpty,
    { mode: 'kitchen' },
  );

  const hint = isNameSearch
    ? activeCuisineName
      ? m.nameSearch.noMatchFilteredHint
          .replace('{cuisine}', activeCuisineName)
          .replace('{query}', query.trim())
      : m.nameSearch.noMatchHint.replace('{query}', query.trim())
    : activeCuisineName
      ? m.results.emptyFilteredHint.replace('{cuisine}', activeCuisineName)
      : m.results.emptyAllHint;

  return (
    <Card
      className="flex flex-col items-center gap-4 shadow-nb-lg"
      aria-busy={isPending || undefined}
      data-empty-kind={activeCuisineName ? 'filtered' : 'all'}
    >
      <EmptyState message={m.msg.m02} />
      <p className="m-0 w-full max-w-[60ch] text-center text-base leading-normal break-words text-ink-muted">{hint}</p>
      <div className="flex w-full flex-col justify-center gap-3 pb-4 sm:w-auto sm:flex-row sm:flex-wrap">
        {activeCuisineName && (
          <Button
            variant="primary"
            data-clear-filter-href={clearFilterHref}
            onClick={() => startTransition(() => router.push(clearFilterHref))}
          >
            {m.results.clearFilter}
          </Button>
        )}
        {isNameSearch && (
          <Button
            variant={activeCuisineName ? 'secondary' : 'primary'}
            data-clear-keyword-action="true"
            data-clear-href={clearKeywordHref}
            onClick={() => startTransition(() => router.push(clearKeywordHref))}
          >
            {m.nameSearch.clearKeyword}
          </Button>
        )}
        {(!isNameSearch || searchContext?.useKitchen) && (
          <EditKitchenLink
            locale={locale}
            kitchen={liveKitchen}
            hasUrlKitchen={hasUrlKitchen}
            label={m.results.editKitchen}
            preserveExplicitEmpty={preserveExplicitEmpty}
            cuisineId={activeCuisineId}
            query={isNameSearch ? query : null}
            useKitchen={isNameSearch ? Boolean(searchContext?.useKitchen) : false}
          />
        )}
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
  activeCuisineId = null,
  catalogIngredients = null,
  searchContext,
}: {
  locale: Locale;
  m: Messages;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  errorKind?: ResultsErrorKind;
  preserveExplicitEmpty?: boolean;
  activeCuisineId?: string | null;
  catalogIngredients?: readonly Pick<CatalogIngredient, 'id' | 'defaultAvailable'>[] | null;
  searchContext?: ResultsUrlContext;
}) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();
  const liveKitchen = useEffectiveResultsKitchen(kitchen, hasUrlKitchen, catalogIngredients);
  const isLimitExceeded = errorKind === 'limit_exceeded';
  const isQueryTooLong = errorKind === 'query_too_long';
  const isValidationError = isLimitExceeded || isQueryTooLong;
  const isNameMode = (searchContext?.mode ?? 'kitchen') === 'name';
  const clearKeywordHref = buildResultsFilterHref(
    locale,
    liveKitchen,
    activeCuisineId,
    preserveExplicitEmpty,
    { mode: 'kitchen' },
  );

  const errorMessage = isLimitExceeded
    ? m.results.limitExceededError
    : isQueryTooLong
      ? m.nameSearch.queryTooLongError
      : m.msg.m03;

  return (
    <Card
      className="flex flex-col items-center gap-4 shadow-nb-lg"
      aria-busy={isRefreshing || undefined}
      data-error-kind={errorKind}
    >
      <ErrorState
        message={errorMessage}
        retryLabel={isValidationError ? undefined : m.common.retry}
        onRetry={isValidationError ? undefined : () => startTransition(() => router.refresh())}
      />
      {!isValidationError && (
        <p className="m-0 max-w-[60ch] text-center text-sm leading-normal text-ink-muted">
          {isNameMode ? m.nameSearch.errorHint : m.results.errorHint}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-3 pb-4">
        {isNameMode && (
          <Button
            variant="secondary"
            data-clear-keyword-action="true"
            data-clear-href={clearKeywordHref}
            onClick={() => startTransition(() => router.push(clearKeywordHref))}
          >
            {m.nameSearch.clearKeyword}
          </Button>
        )}
        <EditKitchenLink
          locale={locale}
          kitchen={liveKitchen}
          hasUrlKitchen={hasUrlKitchen}
          label={m.results.editKitchen}
          preserveExplicitEmpty={preserveExplicitEmpty}
          cuisineId={activeCuisineId}
          query={isNameMode ? (searchContext?.query ?? null) : null}
          useKitchen={
            isNameMode
              ? Boolean(searchContext?.useKitchen || (searchContext?.query ?? '').length > 0)
              : false
          }
        />
      </div>
    </Card>
  );
}
