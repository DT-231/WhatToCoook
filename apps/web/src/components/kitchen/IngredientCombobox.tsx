'use client';

import Link from 'next/link';
import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import type { Locale, Messages } from '@/lib/i18n';
import {
  hasIngredientText,
  searchCatalogIngredients,
  type CatalogIngredient,
  type IngredientSuggestion,
} from '@/lib/kitchen/catalog';
import { buildSuggestIngredientHref } from '@/lib/suggestions/client';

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
  allowSuggestLink?: boolean;
  onUncommittedChange?: (hasText: boolean) => void;
};

export type ComboboxAddAction =
  | { kind: 'focus_empty' }
  | { kind: 'commit'; ingredient: CatalogIngredient }
  | { kind: 'open_suggestions' };

export function resolveComboboxAddAction(
  hasQuery: boolean,
  suggestions: readonly IngredientSuggestion[],
  showListbox: boolean,
  activeIndex: number,
): ComboboxAddAction {
  if (!hasQuery) return { kind: 'focus_empty' };
  if (showListbox && activeIndex >= 0 && activeIndex < suggestions.length) {
    return { kind: 'commit', ingredient: suggestions[activeIndex].ingredient };
  }
  if (suggestions.length > 0 && suggestions[0].exact) {
    return { kind: 'commit', ingredient: suggestions[0].ingredient };
  }
  return { kind: 'open_suggestions' };
}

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
  allowSuggestLink = false,
  onUncommittedChange,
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
    onUncommittedChange?.(false);
    setQuery('');
    setIsOpen(false);
    setActiveIndex(-1);
  };

  // Nút Thêm chỉ nhận lựa chọn hợp lệ từ catalog (đang highlight hoặc khớp chính xác duy nhất), không nhận chữ tự do.
  const handleAddClick = () => {
    const action = resolveComboboxAddAction(hasQuery, suggestions, showListbox, clampedActiveIndex);
    if (action.kind === 'commit') {
      commitSelection(action.ingredient);
      return;
    }
    if (action.kind === 'open_suggestions') {
      setIsOpen(true);
    }
    inputRef?.current?.focus();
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
      <label
        htmlFor={inputId}
        className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
      >
        {label ?? m.kitchen.searchLabel}
      </label>

      <div className="flex items-center gap-2.5">
        <div className="relative min-w-0 flex-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/figma/icon-search.svg"
            alt=""
            width={16}
            height={16}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          />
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
              onUncommittedChange?.(hasIngredientText(next));
              setIsOpen(hasIngredientText(next));
              setActiveIndex(-1);
            }}
            onFocus={() => {
              if (hasQuery) setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
            className={[
              'min-h-11 w-full rounded-nb border-3 bg-white py-2 pr-3 pl-9 font-mono text-[15px] font-medium tracking-[0.02em] text-black shadow-nb-sm placeholder:text-ink-muted focus-visible:shadow-nb',
              error ? 'border-red' : 'border-ink',
            ].join(' ')}
          />
        </div>

        {isKitchenMode && (
          <button
            type="button"
            data-add-ingredient-button="true"
            onMouseDown={(event) => event.preventDefault()}
            onClick={handleAddClick}
            className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none"
          >
            {m.kitchen.addButton}
          </button>
        )}
      </div>

      {showListbox && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={m.kitchen.suggestionsLabel}
          className="z-20 divide-y-2 divide-black overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb"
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
                  'flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-black',
                  isActive ? 'bg-yellow' : 'bg-white hover:bg-paper',
                ].join(' ')}
              >
                <div className="flex min-w-0 flex-col">
                  <span className="font-mono text-[15px] leading-[normal] font-bold">
                    {isActive ? `✓ ${displayName}` : displayName}
                  </span>
                  {sub && <span className="text-sm leading-snug text-ink-muted">{sub}</span>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {isKitchenMode && item.defaultAvailable && (
                    <span className="rounded-sm border-2 border-black bg-paper px-2 py-0.5 font-mono text-xs leading-[normal] font-bold text-black">
                      {m.kitchen.defaultStapleTag}
                    </span>
                  )}
                  {isKitchenMode && isAlreadyActive && (
                    <span className="rounded-sm border-2 border-black bg-green px-2 py-0.5 font-mono text-xs leading-[normal] font-bold text-black">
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
          className="flex items-start gap-2.5 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-black shadow-nb-sm"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-yellow font-mono text-xs leading-[normal] font-bold text-black"
          >
            !
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="leading-snug">{m.msg.m01}</span>
            {(isKitchenMode || allowSuggestLink) && (
              <Link
                href={buildSuggestIngredientHref(locale, query)}
                onMouseDown={(event) => event.preventDefault()}
                className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
              >
                {m.kitchen.suggestIngredientLink}
              </Link>
            )}
          </div>
        </div>
      )}

      {error && (
        <p id={errorId} className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black">
          ⚠ {error}
        </p>
      )}

      {resolvedHint && (
        <p id={hintId} className="m-0 font-body text-sm leading-[21px] text-ink-muted">
          {resolvedHint}
        </p>
      )}
    </div>
  );
}
