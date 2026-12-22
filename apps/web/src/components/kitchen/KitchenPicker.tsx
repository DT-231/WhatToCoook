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
  type MatchedRecipe,
  type SearchMode,
} from '@/lib/results/match';
import { DefaultSpices } from './DefaultSpices';
import { IngredientCombobox } from './IngredientCombobox';
import { SelectedChips } from './SelectedChips';
import { SuggestedRecipes } from './SuggestedRecipes';

// Cropped hero <img> actual rendered width inside the stage:
// - 768-1023px (tablet): 181.82% of 676px inner frame (~1229px)
// - 1024-1279px (desktop before max-w-[1280px]): scales linearly from ~586px at 1024px to ~761px at 1280px
// - >=1280px (desktop at max-w-[1280px]): 161.29% of 472px inner frame (~761px)
const HERO_IMAGE_SIZES =
  '(min-width: 1280px) 761px, (min-width: 1024px) calc(68.19vw - 112px), 1229px';
const HERO_AVIF_SRCSET = '/figma/hero-salad-384.avif 384w, /figma/hero-salad-512.avif 512w';
const HERO_WEBP_SRCSET = '/figma/hero-salad-384.webp 384w, /figma/hero-salad-512.webp 512w';
const HERO_PLACEHOLDER_SRC = '/figma/hero-placeholder.svg';

type Props = {
  locale: Locale;
  m: Messages;
  catalog: PublicCatalog | null;
  suggestions?: readonly MatchedRecipe[];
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
  suggestions = [],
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
    <div className="flex flex-col gap-5 md:gap-12">
      <section className="flex flex-col gap-8 overflow-hidden lg:grid lg:grid-cols-[minmax(0,652fr)_minmax(0,516fr)] lg:items-center lg:gap-12">
        <div className="flex flex-col items-start gap-6">
          <h1 className="m-0 flex flex-col items-start gap-1.5 text-[28px] leading-[34px] font-extrabold text-black md:gap-2 md:text-[38px] md:leading-[46px] lg:text-[44px] lg:leading-[52px]">
            <span>{m.kitchen.heroLead}</span>
            <span className="flex items-start pt-1 pr-2 pb-2 pl-1">
              <span className="flex min-h-[53.869px] items-center justify-center md:min-h-[67.502px] lg:min-h-[74.475px]">
                <span className="inline-flex max-w-full -rotate-2 items-center rounded-nb border-3 border-black bg-orange px-4 py-1 text-black shadow-nb">
                  {m.kitchen.heroSticker}
                </span>
              </span>
            </span>
          </h1>

          <p className="m-0 hidden w-full rounded-nb border-3 border-black bg-white px-4 py-3 font-body text-base leading-6 text-black md:block">
            {m.kitchen.heroSubtitle}
          </p>

          <a
            href="#kitchen-picker"
            onClick={(event) => {
              event.preventDefault();
              if (mode !== 'kitchen') {
                setMode('kitchen');
                setEditingCombinedSearch(false);
                syncHomeUrl('kitchen', false, '', '');
              }
              document.getElementById('kitchen-picker')?.scrollIntoView?.({ behavior: 'auto' });
              window.setTimeout(() => focusCombobox(), 0);
            }}
            className="hidden min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-8 py-4 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb-lg transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none md:inline-flex"
          >
            {m.kitchen.heroCta}
          </a>
        </div>

        <div className="relative hidden h-[300px] w-full max-w-[720px] md:block lg:h-[391px] lg:max-w-[516px]">
          <div
            aria-hidden="true"
            className="absolute top-[-2.08px] left-[26px] flex h-[285.921px] w-[698.723px] items-center justify-center lg:top-[20px] lg:left-[-11.46px] lg:h-[401.984px] lg:w-[515.614px]"
          >
            <div className="flex-none -rotate-2 lg:rotate-5">
              <div className="h-[262px] w-[690px] rounded-nb border-3 border-black bg-hero-red lg:h-[361px] lg:w-[486px]" />
            </div>
          </div>
          <div className="relative h-[278px] w-[calc(100%-22px)] max-w-[698px] overflow-hidden rounded-nb border-3 border-black bg-white p-2 shadow-nb-lg lg:h-[369px] lg:w-[95.7%] lg:max-w-[494px]">
            <div className="relative h-full w-full overflow-hidden">
              <picture>
                <source media="(min-width: 768px)" type="image/avif" srcSet={HERO_AVIF_SRCSET} sizes={HERO_IMAGE_SIZES} />
                <source media="(min-width: 768px)" type="image/webp" srcSet={HERO_WEBP_SRCSET} sizes={HERO_IMAGE_SIZES} />
                <img
                  src={HERO_PLACEHOLDER_SRC}
                  alt={m.kitchen.heroPhotoAlt}
                  width={512}
                  height={382}
                  decoding="async"
                  fetchPriority="high"
                  className="absolute top-[-100.45%] left-[-19.09%] h-[358.21%] w-[181.82%] max-w-none lg:top-[-23.66%] lg:left-[-14.52%] lg:h-[163.69%] lg:w-[161.29%]"
                />
              </picture>
            </div>
          </div>
        </div>
      </section>

      <div id="kitchen-picker" className="flex flex-col gap-5 md:gap-12">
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
          <Card className="flex flex-col gap-3.5 p-4 shadow-nb-lg md:gap-[18px] md:p-6">
            <div className="flex flex-col gap-2 border-b-2 border-black pb-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="m-0 font-body text-[22px] leading-[28px] font-bold text-black">
                  {m.kitchen.title}
                </h2>
                <Tag>{m.kitchen.selectedCount.replace('{count}', String(selectedItems.length))}</Tag>
              </div>
              <span className="font-mono text-[15px] leading-[normal] font-medium tracking-[0.02em] text-ink-muted">
                {m.kitchen.noAccount}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,555fr)_minmax(0,583fr)] lg:items-start lg:gap-6">
              <div className="flex flex-col gap-3">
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

            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <Button
                variant="primary"
                disabled={!canSubmit}
                data-results-href={resultsHref}
                onClick={() => {
                  writeKitchenStorage(kitchen);
                  router.push(resultsHref);
                }}
                className="w-full md:w-auto"
              >
                {m.kitchen.submit}
              </Button>
              <p className="m-0 max-w-[620px] font-body text-sm leading-[21px] text-ink-muted">
                {m.msg.m10}
              </p>
            </div>
          </Card>
        )}
      </div>

      {catalog && suggestions.length > 0 && (
        <SuggestedRecipes
          locale={locale}
          m={m}
          cuisines={catalog.cuisines}
          suggestions={suggestions}
          kitchen={kitchen}
        />
      )}
    </div>
  );
}
