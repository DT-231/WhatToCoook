'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogIngredient } from '@/lib/kitchen/catalog';
import type { KitchenState } from '@/lib/kitchen/store';
import {
  isRecipeQueryTooLong,
  sanitizeRecipeDraft,
  sanitizeRecipeQuery,
  type SearchMode,
} from '@/lib/results/match';
import { EditKitchenLink } from './ResultsInteractive';

function syncDraftQueryInUrl(nextDraft: string, committedQuery: string): void {
  if (typeof window === 'undefined') return;
  const pathname = window.location?.pathname || '';
  if (!pathname) return;
  const bounded = sanitizeRecipeDraft(nextDraft) ?? '';
  const params = new URLSearchParams(window.location.search);
  if (bounded === committedQuery) {
    if (!params.has('dq')) return;
    params.delete('dq');
  } else {
    params.set('dq', bounded);
  }
  const qs = params.toString();
  window.history?.replaceState?.(
    window.history.state,
    '',
    qs ? `${pathname}?${qs}` : pathname,
  );
}

export function SearchModeSwitch({
  m,
  activeMode,
  nameHref,
  kitchenHref,
  onSelectMode,
}: {
  m: Messages;
  activeMode: SearchMode;
  nameHref: string;
  kitchenHref: string;
  onSelectMode: (mode: SearchMode) => void;
}) {
  const nameBtnRef = useRef<HTMLButtonElement>(null);
  const kitchenBtnRef = useRef<HTMLButtonElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, current: SearchMode) => {
    if (
      event.key === 'ArrowRight' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp'
    ) {
      event.preventDefault();
      if (current === 'name') {
        kitchenBtnRef.current?.focus();
      } else {
        nameBtnRef.current?.focus();
      }
    }
  };

  const tabs: Array<{ mode: SearchMode; label: string; href: string }> = [
    { mode: 'name', label: m.nameSearch.tabByName, href: nameHref },
    { mode: 'kitchen', label: m.nameSearch.tabByIngredients, href: kitchenHref },
  ];

  return (
    <div
      role="group"
      aria-label={m.nameSearch.modeGroupLabel}
      className="flex flex-wrap items-center gap-2.5"
    >
      {tabs.map((tab) => {
        const isActive = activeMode === tab.mode;
        return (
          <button
            key={tab.mode}
            ref={tab.mode === 'name' ? nameBtnRef : kitchenBtnRef}
            type="button"
            aria-pressed={isActive}
            data-search-mode={tab.mode}
            data-mode-href={tab.href}
            onKeyDown={(event) => handleKeyDown(event, tab.mode)}
            onClick={() => {
              if (isActive) return;
              onSelectMode(tab.mode);
            }}
            className={[
              'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-nb border-3 border-ink px-4 py-2 font-display text-sm leading-[normal] font-bold text-ink shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) motion-reduce:transition-none',
              isActive
                ? 'bg-yellow'
                : 'bg-white hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)]',
            ].join(' ')}
          >
            {isActive && <span aria-hidden="true">✓</span>}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function NameSearchForm({
  m,
  initialQuery,
  initialDraft = null,
  initialError,
  clearHref,
  isPending = false,
  onDraftChange,
  onSubmitQuery,
  onClearToKitchen,
}: {
  m: Messages;
  initialQuery: string;
  initialDraft?: string | null;
  initialError?: string | null;
  clearHref?: string;
  isPending?: boolean;
  onDraftChange?: (nextDraft: string) => void;
  onSubmitQuery: (query: string) => void;
  onClearToKitchen: () => void;
}) {
  const startDraft =
    initialDraft !== undefined && initialDraft !== null ? initialDraft : initialQuery;
  const [draft, setDraft] = useState(startDraft);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dismissedInitialError, setDismissedInitialError] = useState(
    () =>
      initialDraft !== undefined &&
      initialDraft !== null &&
      !isRecipeQueryTooLong(initialDraft),
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const effectiveError =
    localError ?? (dismissedInitialError ? null : initialError) ?? null;
  const showClear = draft.length > 0 || initialQuery.length > 0;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isRecipeQueryTooLong(draft)) {
      setLocalError(m.nameSearch.queryTooLongError);
      inputRef.current?.focus();
      return;
    }
    const clean = sanitizeRecipeQuery(draft);
    if (!clean) {
      setLocalError(null);
      if (initialQuery.length > 0) {
        setDraft('');
        onClearToKitchen();
      } else {
        inputRef.current?.focus();
      }
      return;
    }
    setLocalError(null);
    onSubmitQuery(clean);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2" noValidate>
      <label
        htmlFor="recipe-name-query"
        className="font-display text-sm leading-[normal] font-bold text-ink"
      >
        {m.nameSearch.inputLabel}
      </label>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
        <div className="flex min-w-0 flex-1 items-stretch gap-2">
          <input
            ref={inputRef}
            id="recipe-name-query"
            name="q"
            type="text"
            value={draft}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              onDraftChange?.(next);
              syncDraftQueryInUrl(next, initialQuery);
              if (!isRecipeQueryTooLong(next)) {
                if (localError) setLocalError(null);
                if (initialError && !dismissedInitialError) {
                  setDismissedInitialError(true);
                }
              }
            }}
            placeholder={m.nameSearch.inputPlaceholder}
            aria-invalid={effectiveError ? true : undefined}
            aria-describedby={effectiveError ? 'recipe-name-query-error' : undefined}
            className={[
              'min-h-11 min-w-0 flex-1 rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-ink focus-visible:shadow-nb',
              effectiveError ? 'border-red' : 'border-ink',
            ].join(' ')}
          />

          {showClear && (
            <button
              type="button"
              aria-label={m.nameSearch.clearKeyword}
              data-clear-keyword="true"
              data-clear-href={clearHref}
              onClick={() => {
                setDraft('');
                onDraftChange?.('');
                setLocalError(null);
                setDismissedInitialError(true);
                onClearToKitchen();
              }}
              className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-white px-3 font-display text-lg leading-none font-extrabold text-ink shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none"
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </div>

        <Button
          type="submit"
          variant="primary"
          aria-busy={isPending || undefined}
          className="w-full shrink-0 sm:w-auto"
        >
          {m.nameSearch.submit}
        </Button>
      </div>

      {effectiveError && (
        <p
          id="recipe-name-query-error"
          role="alert"
          className="m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-1.5 text-sm font-bold text-ink"
        >
          ⚠ {effectiveError}
        </p>
      )}
    </form>
  );
}

export function KitchenCombineCard({
  locale,
  m,
  useKitchen,
  query,
  editQuery,
  cuisineId = null,
  kitchen,
  hasUrlKitchen,
  preserveExplicitEmpty = false,
  selectedItems,
  enabledSpices,
  catalogLoaded,
  toggleHref,
  onToggleUseKitchen,
  onEditKitchen,
}: {
  locale: Locale;
  m: Messages;
  useKitchen: boolean;
  query: string;
  editQuery?: string;
  cuisineId?: string | null;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  preserveExplicitEmpty?: boolean;
  selectedItems: readonly CatalogIngredient[];
  enabledSpices: readonly CatalogIngredient[];
  catalogLoaded: boolean;
  toggleHref?: string;
  onToggleUseKitchen: (next: boolean) => void;
  onEditKitchen?: () => void;
}) {
  const hint =
    useKitchen && query.length > 0
      ? m.nameSearch.useKitchenActiveHint.replace('{query}', query.trim())
      : m.nameSearch.useKitchenIdleHint;

  return (
    <Card className="flex flex-col gap-3.5 shadow-nb-lg">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span
          id="use-kitchen-switch-label"
          className="font-display text-base leading-snug font-extrabold text-ink"
        >
          {m.nameSearch.useKitchenLabel}
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={useKitchen}
          aria-labelledby="use-kitchen-switch-label"
          data-use-kitchen-switch="true"
          data-toggle-href={toggleHref}
          onClick={() => onToggleUseKitchen(!useKitchen)}
          className={[
            'inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2.5 rounded-nb border-3 border-ink px-3 py-1.5 font-display text-sm leading-none font-bold text-ink shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) motion-reduce:transition-none',
            useKitchen ? 'bg-yellow' : 'bg-white hover:shadow-nb',
          ].join(' ')}
        >
          <span
            aria-hidden="true"
            className="inline-flex h-5 w-9 items-center rounded-nb border-2 border-ink bg-paper p-0.5"
          >
            <span
              className={[
                'block size-3.5 rounded-nb bg-ink transition-transform duration-(--dur) ease-(--ease) motion-reduce:transition-none',
                useKitchen ? 'translate-x-3.5' : 'translate-x-0',
              ].join(' ')}
            />
          </span>
          <span>{useKitchen ? m.nameSearch.useKitchenOn : m.nameSearch.useKitchenOff}</span>
        </button>
      </div>

      {useKitchen && (
        <div className="flex flex-col gap-3 border-t-2 border-ink pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {catalogLoaded ? (
              <>
                {selectedItems.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-sm leading-[normal] font-bold text-ink shadow-nb-sm"
                  >
                    {item.name[locale]}
                  </span>
                ))}
                {enabledSpices.length > 0 && (
                  <span className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-3 py-1 text-sm leading-snug text-ink">
                    {m.results.spicesSummary.replace(
                      '{names}',
                      enabledSpices.map((spice) => spice.name[locale]).join(', '),
                    )}
                  </span>
                )}
                {selectedItems.length === 0 && enabledSpices.length === 0 && (
                  <span className="text-sm text-ink-muted">{m.results.noKitchenItems}</span>
                )}
              </>
            ) : (
              <>
                {kitchen.selected.map((id) => (
                  <span
                    key={id}
                    className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-sm leading-[normal] font-bold text-ink shadow-nb-sm"
                  >
                    {id}
                  </span>
                ))}
                {kitchen.selected.length === 0 && (
                  <span className="text-sm text-ink-muted">{m.kitchen.selectedEmpty}</span>
                )}
              </>
            )}
          </div>

          <EditKitchenLink
            locale={locale}
            kitchen={kitchen}
            hasUrlKitchen={hasUrlKitchen}
            label={m.results.editKitchen}
            preserveExplicitEmpty={preserveExplicitEmpty}
            cuisineId={cuisineId}
            query={editQuery ?? query}
            useKitchen={true}
            onNavigate={onEditKitchen}
            className="w-full shrink-0 sm:w-auto"
          />
        </div>
      )}

      <p className="m-0 min-w-0 text-sm leading-snug break-words text-ink-muted">{hint}</p>
    </Card>
  );
}
