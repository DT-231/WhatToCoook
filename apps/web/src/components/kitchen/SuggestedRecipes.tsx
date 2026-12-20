'use client';

import { useRef, useState } from 'react';
import {
  cuisineChipClassName,
  handleRovingGroupKeyDown,
} from '@/components/results/CuisineFilter';
import { RecipeCard } from '@/components/results/RecipeCard';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import type { KitchenState } from '@/lib/kitchen/store';
import type { MatchedRecipe } from '@/lib/results/match';

export const SUGGESTIONS_PAGE_SIZE = 4;

/** Lọc và cắt danh sách gợi ý từ công thức đã public theo nhóm ẩm thực và số lượng đang mở. */
export function filterSuggestedRecipes(
  suggestions: readonly MatchedRecipe[],
  cuisineId: string | null,
  visibleCount = SUGGESTIONS_PAGE_SIZE,
): {
  filtered: MatchedRecipe[];
  visible: MatchedRecipe[];
  hasMore: boolean;
} {
  const filtered = cuisineId
    ? suggestions.filter((recipe) => recipe.cuisine?.id === cuisineId)
    : [...suggestions];
  const safeCount = Math.max(SUGGESTIONS_PAGE_SIZE, visibleCount);
  const visible = filtered.slice(0, safeCount);
  return {
    filtered,
    visible,
    hasMore: filtered.length > visible.length,
  };
}

type Props = {
  locale: Locale;
  m: Messages;
  cuisines: readonly CatalogRef[];
  suggestions: readonly MatchedRecipe[];
  kitchen: KitchenState;
};

export function SuggestedRecipes({ locale, m, cuisines, suggestions, kitchen }: Props) {
  const [selectedCuisineId, setSelectedCuisineId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState<number>(SUGGESTIONS_PAGE_SIZE);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  if (suggestions.length === 0) {
    return null;
  }

  const options = [
    { id: null as string | null, key: 'all', label: m.results.cuisineAll },
    ...cuisines.map((cuisine) => ({
      id: cuisine.id,
      key: cuisine.id,
      label: cuisine.name[locale],
    })),
  ];

  const { visible, hasMore } = filterSuggestedRecipes(suggestions, selectedCuisineId, visibleCount);

  return (
    <section
      aria-labelledby="suggested-recipes-heading"
      data-suggested-recipes="true"
      className="flex flex-col gap-4 md:gap-6"
    >
      <div className="flex items-end justify-between border-b-3 border-black">
        <h2
          id="suggested-recipes-heading"
          className="m-0 inline-flex items-center border-t-3 border-r-3 border-l-3 border-black bg-yellow px-4 py-2 font-body text-[18px] leading-[1.2] font-bold text-black shadow-nb-sm md:text-[22px]"
        >
          {m.suggestions.title}
        </h2>
        <p className="m-0 hidden pb-2 font-mono text-xs leading-4 font-medium tracking-[0.02em] text-ink-muted uppercase md:block">
          {m.suggestions.note}
        </p>
      </div>

      <div
        role="group"
        aria-label={m.results.cuisineFilterLabel}
        className="flex flex-wrap gap-2.5 md:gap-3"
      >
        {options.map((option, index) => {
          const isActive = option.id === selectedCuisineId;
          return (
            <button
              key={option.key}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              aria-pressed={isActive}
              data-suggestion-cuisine={option.key}
              onKeyDown={(event) =>
                handleRovingGroupKeyDown(event, index, options.length, buttonRefs.current)
              }
              onClick={() => {
                setSelectedCuisineId(option.id);
                setVisibleCount(SUGGESTIONS_PAGE_SIZE);
              }}
              className={cuisineChipClassName(isActive)}
            >
              {isActive && <span aria-hidden="true">✓</span>}
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>

      {visible.length === 0 ? (
        <Card className="shadow-nb-lg">
          <EmptyState message={m.msg.m02} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-4 lg:gap-6">
          {visible.map((recipe) => (
            <RecipeCard
              key={recipe.id}
              locale={locale}
              m={m}
              recipe={recipe}
              kitchen={kitchen}
              cuisineId={selectedCuisineId}
              showMissing={false}
            />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            data-suggestions-load-more="true"
            onClick={() => setVisibleCount((count) => count + SUGGESTIONS_PAGE_SIZE)}
            className="px-8 py-3 font-medium"
          >
            {m.suggestions.loadMore}
          </Button>
        </div>
      )}
    </section>
  );
}
