'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import {
  KitchenCombineCard,
  NameSearchForm,
  SearchModeSwitch,
} from '@/components/results/NameSearchControls';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorState } from '@/components/ui/ErrorState';
import { Tag } from '@/components/ui/Tag';
import type { Locale, Messages } from '@/lib/i18n';
import { orderDefaultSpices, type CatalogIngredient, type PublicCatalog } from '@/lib/kitchen/catalog';
import {
  ALLOW_SEARCH_WITHOUT_CUSTOM_INGREDIENTS,
  addIngredientToKitchen,
  getKitchenServerSnapshot,
  getKitchenSnapshot,
  hasKitchenUrlParams,
  reconcileKitchenWithCatalog,
  removeIngredientFromKitchen,
  subscribeKitchenStore,
  toggleDefaultSpice,
  updateKitchenStore,
  writeKitchenStorage,
  type KitchenState,
} from '@/lib/kitchen/store';
import {
  buildHomeSearchHref,
  buildResultsFilterHref,
  parseHomeSearchQuery,
  sanitizeRecipeQuery,
  type SearchMode,
} from '@/lib/results/match';
import { DefaultSpices } from './DefaultSpices';
import { IngredientCombobox } from './IngredientCombobox';
import { SelectedChips } from './SelectedChips';

type Props = {
  locale: Locale;
  m: Messages;
  catalog: PublicCatalog | null;
  initialMode?: SearchMode;
  initialQuery?: string;
  initialDraft?: string | null;
  initialUseKitchen?: boolean;
  initialCuisineId?: string | null;
};

export function KitchenPicker({
  locale,
  m,
  catalog,
  initialMode = 'kitchen',
  initialQuery = '',
  initialDraft = null,
  initialUseKitchen = false,
  initialCuisineId = null,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [mode, setMode] = useState<SearchMode>(initialMode);
  const [useKitchenInName, setUseKitchenInName] = useState<boolean>(initialUseKitchen);
  const [editingCombinedSearch, setEditingCombinedSearch] = useState<boolean>(
    initialMode === 'kitchen' && initialUseKitchen,
  );
  const [committedQuery, setCommittedQuery] = useState<string>(initialQuery);
  const [draftQuery, setDraftQuery] = useState<string>(
    initialDraft !== undefined && initialDraft !== null ? initialDraft : initialQuery,
  );
  const comboboxInputRef = useRef<HTMLInputElement>(null);
  const focusCombobox = useCallback(() => {
    comboboxInputRef.current?.focus();
  }, []);
  const rawKitchen = useSyncExternalStore(subscribeKitchenStore, getKitchenSnapshot, getKitchenServerSnapshot);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const parsed = parseHomeSearchQuery(window.location.search, catalog);
      setMode(parsed.mode);
      setUseKitchenInName(parsed.useKitchen);
      setEditingCombinedSearch(parsed.mode === 'kitchen' && parsed.useKitchen);
      setCommittedQuery(parsed.query);
      setDraftQuery(parsed.draftQuery !== null ? parsed.draftQuery : parsed.query);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [catalog]);

  const kitchen = useMemo(
    () => (catalog ? reconcileKitchenWithCatalog(rawKitchen, catalog.ingredients) : rawKitchen),
    [rawKitchen, catalog],
  );

  const ingredientById = useMemo(
    () => new Map((catalog?.ingredients ?? []).map((item) => [item.id, item])),
    [catalog],
  );

  const defaultSpices = useMemo(
    () => (catalog ? orderDefaultSpices(catalog.ingredients) : []),
    [catalog],
  );

  const selectedItems = useMemo(
    () =>
      kitchen.selected
        .map((id) => ingredientById.get(id))
        .filter((item): item is CatalogIngredient => Boolean(item && !item.defaultAvailable)),
    [kitchen.selected, ingredientById],
  );

  const selectedIds = useMemo(() => new Set(selectedItems.map((item) => item.id)), [selectedItems]);
  const offIds = useMemo(() => new Set(kitchen.off), [kitchen.off]);
  const enabledSpices = useMemo(
    () => defaultSpices.filter((spice) => !offIds.has(spice.id)),
    [defaultSpices, offIds],
  );

  const syncHomeUrl = (
    nextMode: SearchMode,
    nextUseKitchen: boolean,
    nextCommitted = committedQuery,
    nextDraft = draftQuery,
    historyMethod: 'replace' | 'push' = 'replace',
  ) => {
    if (typeof window === 'undefined') return;
    const href = buildHomeSearchHref(locale, {
      mode: nextMode,
      useKitchen: nextUseKitchen,
      cuisineId: initialCuisineId,
      query: nextCommitted || null,
      draftQuery: nextDraft !== nextCommitted ? nextDraft : null,
    });
    if (historyMethod === 'push') {
      window.history?.pushState?.(window.history.state, '', href);
    } else {
      window.history?.replaceState?.(window.history.state, '', href);
    }
  };

  const applyKitchenChange = (updater: (prev: KitchenState) => KitchenState) => {
    if (!catalog) return;
    updateKitchenStore((prev) => reconcileKitchenWithCatalog(updater(prev), catalog.ingredients));
    if (typeof window !== 'undefined' && hasKitchenUrlParams(window.location.search)) {
      const params = new URLSearchParams(window.location.search);
      params.delete('i');
      params.delete('off');
      const remaining = params.toString();
      window.history?.replaceState?.(
        window.history.state,
        '',
        remaining ? `${window.location.pathname}?${remaining}` : window.location.pathname,
      );
    }
  };

  const activeNameQuery = sanitizeRecipeQuery(draftQuery);
  const resultsHref =
    editingCombinedSearch && activeNameQuery.length > 0
      ? buildResultsFilterHref(locale, kitchen, initialCuisineId, false, {
          mode: 'name',
          query: activeNameQuery,
          useKitchen: true,
        })
      : buildResultsFilterHref(locale, kitchen, initialCuisineId);
  const homeNameHref = buildHomeSearchHref(locale, {
    mode: 'name',
    useKitchen: useKitchenInName,
    cuisineId: initialCuisineId,
    query: committedQuery || null,
    draftQuery: draftQuery !== committedQuery ? draftQuery : null,
  });
  const homeKitchenHref = buildHomeSearchHref(locale, {
    mode: 'kitchen',
    cuisineId: initialCuisineId,
  });
  const canSubmit = ALLOW_SEARCH_WITHOUT_CUSTOM_INGREDIENTS || selectedItems.length > 0;

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <section className="flex flex-col items-start gap-4">
        <h1 className="m-0 flex flex-col items-start gap-2 text-2xl leading-tight sm:text-3xl">
          <span>{m.kitchen.heroLead}</span>
          <span className="inline-block -rotate-2 rounded-nb border-3 border-ink bg-orange px-3.5 py-1 shadow-nb">
            {m.kitchen.heroSticker}
          </span>
        </h1>
        <p className="m-0 max-w-[65ch] rounded-nb border-3 border-ink bg-white px-4 py-3 text-base text-ink shadow-nb-sm">
          {m.kitchen.heroSubtitle}
        </p>
      </section>

      <SearchModeSwitch
        m={m}
        activeMode={mode}
        nameHref={homeNameHref}
        kitchenHref={homeKitchenHref}
        onSelectMode={(nextMode) => {
          setMode(nextMode);
          if (nextMode === 'kitchen') {
            setEditingCombinedSearch(false);
            syncHomeUrl('kitchen', false, '', '');
          } else {
            syncHomeUrl('name', useKitchenInName);
          }
        }}
      />

      {mode === 'name' ? (
        <div className="flex flex-col gap-5">
          <Card className="shadow-nb-lg">
            <NameSearchForm
              key={committedQuery}
              m={m}
              initialQuery={committedQuery}
              initialDraft={draftQuery}
              clearHref={buildHomeSearchHref(locale, {
                mode: 'kitchen',
                cuisineId: initialCuisineId,
              })}
              isPending={isPending}
              onDraftChange={setDraftQuery}
              onSubmitQuery={(query) => {
                writeKitchenStorage(kitchen);
                const targetHref = buildResultsFilterHref(
                  locale,
                  kitchen,
                  initialCuisineId,
                  false,
                  { mode: 'name', query, useKitchen: useKitchenInName },
                );
                startTransition(() => router.push(targetHref));
              }}
              onClearToKitchen={() => {
                setEditingCombinedSearch(false);
                setCommittedQuery('');
                setDraftQuery('');
                setUseKitchenInName(false);
                setMode('kitchen');
                syncHomeUrl('kitchen', false, '', '');
              }}
            />
          </Card>

          <KitchenCombineCard
            locale={locale}
            m={m}
            useKitchen={useKitchenInName}
            query=""
            editQuery={activeNameQuery}
            cuisineId={initialCuisineId}
            kitchen={kitchen}
            hasUrlKitchen={false}
            selectedItems={selectedItems}
            enabledSpices={enabledSpices}
            catalogLoaded={Boolean(catalog)}
            onToggleUseKitchen={(next) => {
              setUseKitchenInName(next);
              syncHomeUrl('name', next);
            }}
            onEditKitchen={() => {
              setEditingCombinedSearch(true);
              setMode('kitchen');
              syncHomeUrl('kitchen', true, committedQuery, draftQuery, 'push');
            }}
          />

          <Card data-empty-query-prompt="true" className="flex flex-col gap-2 shadow-nb-lg">
            <h2 className="m-0 text-xl leading-snug">{m.nameSearch.emptyQueryTitle}</h2>
            <p className="m-0 max-w-[65ch] text-base leading-normal text-ink-muted">
              {m.nameSearch.emptyQueryHint}
            </p>
          </Card>
        </div>
      ) : !catalog ? (
        <Card className="shadow-nb-lg" aria-busy={isPending || undefined}>
          <ErrorState
            message={m.msg.m03}
            retryLabel={m.common.retry}
            onRetry={() => startTransition(() => router.refresh())}
          />
        </Card>
      ) : (
        <Card className="flex flex-col gap-5 shadow-nb-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink pb-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="m-0 text-xl">{m.kitchen.title}</h2>
              <Tag>{m.kitchen.selectedCount.replace('{count}', String(selectedItems.length))}</Tag>
            </div>
            <span className="text-sm font-bold text-ink-muted">{m.kitchen.noAccount}</span>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
            <div className="flex flex-col gap-4">
              <IngredientCombobox
                locale={locale}
                m={m}
                ingredients={catalog.ingredients}
                selectedIds={selectedIds}
                offIds={offIds}
                inputRef={comboboxInputRef}
                onSelect={(ingredient) => applyKitchenChange((prev) => addIngredientToKitchen(prev, ingredient))}
              />
              <SelectedChips
                locale={locale}
                m={m}
                items={selectedItems}
                onRemove={(id) => applyKitchenChange((prev) => removeIngredientFromKitchen(prev, id))}
                onFocusCombobox={focusCombobox}
              />
            </div>

            <DefaultSpices
              locale={locale}
              m={m}
              spices={defaultSpices}
              offIds={offIds}
              onToggle={(id) => applyKitchenChange((prev) => toggleDefaultSpice(prev, id))}
            />
          </div>

          <div className="flex flex-col gap-3 border-t-2 border-ink pt-4 sm:flex-row sm:items-center sm:justify-between">
            <Button
              variant="primary"
              disabled={!canSubmit}
              data-results-href={resultsHref}
              onClick={() => {
                writeKitchenStorage(kitchen);
                router.push(resultsHref);
              }}
              className="w-full sm:w-auto"
            >
              {m.kitchen.submit}
            </Button>
            <p className="m-0 max-w-[60ch] text-sm leading-snug text-ink-muted">{m.msg.m10}</p>
          </div>
        </Card>
      )}
    </div>
  );
}
