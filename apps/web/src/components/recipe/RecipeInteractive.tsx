'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import type { Locale } from '@/lib/i18n';
import {
  readKitchenStorage,
  updateKitchenStore,
  type KitchenState,
} from '@/lib/kitchen/store';
import { buildRecipeDetailHref } from '@/lib/results/match';

export function RecipeKitchenSync({
  locale,
  recipeId,
  kitchen,
  hasUrlKitchen,
  hasMissingParam,
  cuisineId,
  query = null,
  useKitchen = true,
  isNameOnlyContext = false,
}: {
  locale: Locale;
  recipeId: string;
  kitchen: KitchenState;
  hasUrlKitchen: boolean;
  hasMissingParam: boolean;
  cuisineId: string | null;
  query?: string | null;
  useKitchen?: boolean;
  isNameOnlyContext?: boolean;
}) {
  const router = useRouter();

  useEffect(() => {
    if (hasUrlKitchen) {
      updateKitchenStore(() => kitchen);
      return;
    }
    if (hasMissingParam || isNameOnlyContext) {
      return;
    }
    const stored = readKitchenStorage();
    if (stored.selected.length > 0 || stored.off.length > 0) {
      router.replace(
        buildRecipeDetailHref(locale, recipeId, {
          kitchen: stored,
          cuisineId,
          query,
          useKitchen,
        }),
      );
    }
  }, [
    locale,
    recipeId,
    kitchen,
    hasUrlKitchen,
    hasMissingParam,
    cuisineId,
    query,
    useKitchen,
    isNameOnlyContext,
    router,
  ]);

  return null;
}
