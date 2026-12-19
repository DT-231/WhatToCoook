'use client';

import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Locale, Messages } from '@/lib/i18n';
import {
  hasIngredientText,
  searchCatalogIngredients,
  type CatalogIngredient,
  type IngredientSuggestion,
} from '@/lib/kitchen/catalog';

type Props = {
  locale: Locale;
  m: Messages;
  ingredients: readonly CatalogIngredient[];
  selectedIds?: ReadonlySet<string>;
  offIds?: ReadonlySet<string>;
  onSelect: (ingredient: CatalogIngredient) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  mode?: 'kitchen' | 'catalog';
  inputId?: string;
  label?: string;
  placeholder?: string;
  hint?: string | null;
  error?: string;
};

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

export function IngredientCombobox({
  locale,
  m,
  ingredients,
  selectedIds = EMPTY_ID_SET,
  offIds = EMPTY_ID_SET,
  onSelect,
  inputRef,
  mode = 'kitchen',
  inputId: customInputId,
  label,
  placeholder,
  hint,
  error,
}: Props) {
  const baseId = useId();
  const inputId = customInputId ?? `${baseId}-input`;
  const hintId = `${baseId}-hint`;
  const errorId = `${inputId}-error`;
  const listboxId = `${baseId}-listbox`;
  const isKitchenMode = mode === 'kitchen';
  const resolvedHint = hint === undefined ? (isKitchenMode ? m.kitchen.searchHint : null) : hint;

  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const hasQuery = hasIngredientText(query);
  const suggestions = useMemo(
    () => (hasQuery ? searchCatalogIngredients(ingredients, query, locale) : []),
    [ingredients, query, locale, hasQuery],
  );

  const showListbox = isOpen && hasQuery && suggestions.length > 0;
  const showNoResult = isOpen && hasQuery && suggestions.length === 0;
  const clampedActiveIndex =
    showListbox && activeIndex >= 0 && activeIndex < suggestions.length ? activeIndex : -1;
  const activeOptionId = clampedActiveIndex >= 0 ? `${listboxId}-opt-${clampedActiveIndex}` : undefined;

  const commitSelection = (ingredient: CatalogIngredient) => {
    onSelect(ingredient);
    setQuery('');
    setIsOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (!hasQuery || suggestions.length === 0) return;
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(0);
      } else {
        setActiveIndex((prev) => (prev + 1 >= suggestions.length || prev < 0 ? 0 : prev + 1));
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      if (!hasQuery || suggestions.length === 0) return;
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(suggestions.length - 1);
      } else {
        setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === 'Enter') {
      if (!hasQuery) return;
      event.preventDefault();
      if (showListbox && clampedActiveIndex >= 0) {
        commitSelection(suggestions[clampedActiveIndex].ingredient);
        return;
      }
      // Chỉ chọn thẳng khi từ khóa khớp chính xác 100% sau chuẩn hóa; từ khóa mơ hồ như "cà" giữ danh sách để chọn.
      if (suggestions.length > 0 && suggestions[0].exact) {
        commitSelection(suggestions[0].ingredient);
        return;
      }
      setIsOpen(true);
      return;
    }

    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        setIsOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  const secondaryLabel = (hit: IngredientSuggestion): string | null => {
    const displayName = hit.ingredient.name[locale];
    if (hit.matchedBy === 'alias' || hit.matchedBy !== locale) {
      return `${hit.matchedText} → ${displayName}`;
    }
    return null;
  };

  return (
    <div
      className="relative flex flex-col gap-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }}
    >
      <label htmlFor={inputId} className="font-display text-sm leading-[normal] font-bold text-ink">
        {label ?? m.kitchen.searchLabel}
      </label>

      <div className="relative">
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="18"
          height="18"
          className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink"
          fill="none"
        >
          <circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" strokeWidth="2.5" />
          <path d="M13 13L17.5 17.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          value={query}
          placeholder={placeholder ?? m.kitchen.searchPlaceholder}
          aria-autocomplete="list"
          aria-expanded={showListbox}
          aria-controls={showListbox ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [resolvedHint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') ||
            undefined
          }
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            setIsOpen(hasIngredientText(next));
            setActiveIndex(-1);
          }}
          onFocus={() => {
            if (hasQuery) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className={[
            'min-h-11 w-full rounded-nb border-3 bg-white py-3 pr-3.5 pl-10 text-base text-ink shadow-nb-sm placeholder:text-ink-muted focus-visible:shadow-nb',
            error ? 'border-red' : 'border-ink',
          ].join(' ')}
        />
      </div>

      {showListbox && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={m.kitchen.suggestionsLabel}
          className="z-20 divide-y-2 divide-ink overflow-hidden rounded-nb border-3 border-ink bg-white shadow-nb"
        >
          {suggestions.map((hit, idx) => {
            const isActive = idx === clampedActiveIndex;
            const item = hit.ingredient;
            const displayName = item.name[locale];
            const sub = secondaryLabel(hit);
            const isAlreadyActive = item.defaultAvailable ? !offIds.has(item.id) : selectedIds.has(item.id);

            return (
              <li
                key={item.id}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isActive}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => commitSelection(item)}
                className={[
                  'flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-ink',
                  isActive ? 'bg-yellow' : 'bg-white hover:bg-paper',
                ].join(' ')}
              >
                <div className="flex min-w-0 flex-col">
                  <span className="font-display text-base leading-[normal] font-bold">
                    {isActive ? `✓ ${displayName}` : displayName}
                  </span>
                  {sub && <span className="text-sm leading-snug text-ink-muted">{sub}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {isKitchenMode && item.defaultAvailable && (
                    <span className="rounded-full border-2 border-ink bg-paper px-2 py-0.5 font-display text-xs leading-[normal] font-bold text-ink">
                      {m.kitchen.defaultStapleTag}
                    </span>
                  )}
                  {isKitchenMode && isAlreadyActive && (
                    <span className="rounded-full border-2 border-ink bg-green px-2 py-0.5 font-display text-xs leading-[normal] font-bold text-ink">
                      ✓ {m.kitchen.alreadySelected}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {showNoResult && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-white px-3 py-2.5 text-sm text-ink shadow-nb-sm"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-xs leading-[normal] font-extrabold text-ink"
          >
            !
          </span>
          <span className="leading-snug">{m.msg.m01}</span>
        </div>
      )}

      {error && (
        <p id={errorId} className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink">
          ⚠ {error}
        </p>
      )}

      {resolvedHint && (
        <p id={hintId} className="m-0 text-sm leading-snug text-ink-muted">
          {resolvedHint}
        </p>
      )}
    </div>
  );
}
