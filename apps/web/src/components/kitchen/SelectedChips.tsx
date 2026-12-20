'use client';

import { useEffect, useRef } from 'react';
import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogIngredient } from '@/lib/kitchen/catalog';

export type ChipRemoveFocusTarget = { kind: 'chip'; id: string } | { kind: 'combobox' };

export function resolveChipRemoveFocus(
  items: readonly Pick<CatalogIngredient, 'id'>[],
  removedIndex: number,
): ChipRemoveFocusTarget {
  const nextItem = items[removedIndex + 1] ?? items[removedIndex - 1];
  return nextItem ? { kind: 'chip', id: nextItem.id } : { kind: 'combobox' };
}

type Props = {
  locale: Locale;
  m: Messages;
  items: readonly CatalogIngredient[];
  onRemove: (ingredientId: string) => void;
  onFocusCombobox?: () => void;
};

export function SelectedChips({ locale, m, items, onRemove, onFocusCombobox }: Props) {
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusRef = useRef<ChipRemoveFocusTarget | null>(null);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    if (target.kind === 'combobox') {
      onFocusCombobox?.();
    } else {
      chipRefs.current.get(target.id)?.focus();
    }
  }, [items, onFocusCombobox]);

  return (
    <div className="flex flex-col gap-3">
      <h3 className="m-0 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black">
        {m.kitchen.selectedTitle}
      </h3>
      {items.length === 0 ? (
        <p className="m-0 rounded-nb border-2 border-black bg-paper px-3.5 py-3 font-body text-sm leading-[21px] text-ink-muted">
          {m.kitchen.selectedEmpty}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {items.map((item, index) => {
            const label = item.name[locale];
            const removeAriaLabel = m.kitchen.removeChip.replace('{name}', label);
            return (
              <li key={item.id}>
                <button
                  ref={(el) => {
                    if (el) chipRefs.current.set(item.id, el);
                    else chipRefs.current.delete(item.id);
                  }}
                  type="button"
                  aria-label={removeAriaLabel}
                  onClick={() => {
                    pendingFocusRef.current = resolveChipRemoveFocus(items, index);
                    onRemove(item.id);
                  }}
                  className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-sm border-2 border-black bg-yellow px-3 py-2 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none"
                >
                  <span>{label}</span>
                  <span aria-hidden="true" className="whitespace-pre">
                    {'  ×'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
