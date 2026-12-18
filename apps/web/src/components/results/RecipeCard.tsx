import Link from 'next/link';
import type { Locale, Messages } from '@/lib/i18n';
import type { KitchenState } from '@/lib/kitchen/store';
import { buildRecipeDetailHref, type MatchedRecipe } from '@/lib/results/match';

type Props = {
  locale: Locale;
  m: Messages;
  recipe: MatchedRecipe;
  kitchen: KitchenState;
  cuisineId: string | null;
  preserveExplicitEmpty?: boolean;
  query?: string | null;
  useKitchen?: boolean;
  showMissing?: boolean;
};

export function RecipeCard({
  locale,
  m,
  recipe,
  kitchen,
  cuisineId,
  preserveExplicitEmpty = false,
  query = null,
  useKitchen = true,
  showMissing,
}: Props) {
  const titleId = `recipe-title-${recipe.id}`;
  const cuisineLabel = recipe.cuisine?.name?.[locale]?.trim() || null;
  const shouldShowMissing =
    showMissing ?? (recipe.group !== null && recipe.missingTotal !== null);
  const hasMissingItems =
    shouldShowMissing && (recipe.missingMain.length > 0 || recipe.missingSecondary.length > 0);
  const missingIds = [
    ...recipe.missingMain.map((item) => item.id),
    ...recipe.missingSecondary.map((item) => item.id),
  ];
  const detailHref = buildRecipeDetailHref(locale, recipe.id, {
    kitchen,
    cuisineId,
    missingIds: shouldShowMissing ? missingIds : undefined,
    preserveExplicitEmpty,
    query,
    useKitchen: shouldShowMissing ? useKitchen : false,
  });

  return (
    <article
      aria-labelledby={titleId}
      data-recipe-id={recipe.id}
      data-missing-shown={shouldShowMissing ? 'true' : 'false'}
      className="flex h-full flex-col justify-between gap-4 rounded-nb border-3 border-ink bg-white p-4 shadow-nb-lg md:p-5"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <h3
            id={titleId}
            lang={recipe.language || undefined}
            className="m-0 min-w-0 flex-1 text-lg leading-snug font-extrabold break-words text-ink md:text-xl"
          >
            {recipe.title}
          </h3>
          {shouldShowMissing &&
            (recipe.missingTotal === 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-nb border-2 border-ink bg-green px-2.5 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                <span aria-hidden="true">✓</span>
                <span>{m.results.readyBadge}</span>
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center rounded-nb border-2 border-ink bg-orange px-2.5 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                {m.results.missingCountBadge.replace('{count}', String(recipe.missingTotal ?? 0))}
              </span>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cuisineLabel ? (
            <span className="inline-block rounded-full border-2 border-ink bg-white px-3 py-1 font-body text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
              {cuisineLabel}
            </span>
          ) : (
            <span className="inline-block rounded-full border-2 border-ink bg-paper px-3 py-1 font-body text-xs leading-[normal] font-bold text-ink">
              {m.results.unclassified}
            </span>
          )}
        </div>

        {hasMissingItems && (
          <div className="flex flex-col gap-2 border-t-2 border-ink pt-3">
            <p className="m-0 font-display text-xs leading-[normal] font-bold tracking-wider text-ink-muted uppercase">
              {m.results.missingListLabel}
            </p>
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {recipe.missingMain.map((item) => (
                <li key={`main-${item.id}`} data-missing-role="main" data-ingredient-id={item.id}>
                  <span className="inline-flex flex-wrap items-center gap-1.5 rounded-nb border-2 border-ink bg-yellow px-2.5 py-1 text-sm leading-snug font-bold text-ink">
                    <span aria-hidden="true">✕</span>
                    <span className="break-words">{item.name[locale]}</span>
                    <span className="rounded-full border-2 border-ink bg-white px-1.5 py-0.5 font-display text-xs leading-none font-extrabold uppercase">
                      {m.results.roleMain}
                    </span>
                  </span>
                </li>
              ))}
              {recipe.missingSecondary.map((item) => (
                <li key={`secondary-${item.id}`} data-missing-role="secondary" data-ingredient-id={item.id}>
                  <span className="inline-flex flex-wrap items-center gap-1.5 rounded-nb border-2 border-ink bg-white px-2.5 py-1 text-sm leading-snug text-ink">
                    <span aria-hidden="true">✕</span>
                    <span className="font-bold break-words">{item.name[locale]}</span>
                    <span className="rounded-full border-2 border-ink bg-paper px-1.5 py-0.5 font-display text-xs leading-none font-bold">
                      {m.results.roleSecondary}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <Link
        href={detailHref}
        aria-describedby={titleId}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-nb border-3 border-ink bg-white px-4 py-2.5 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none"
      >
        <span>{m.results.viewRecipe}</span>
        <span aria-hidden="true">→</span>
      </Link>
    </article>
  );
}
