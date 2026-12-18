import type { Locale, Messages } from '@/lib/i18n';
import type { KitchenState } from '@/lib/kitchen/store';
import { groupMatchedRecipes, type MatchedRecipe } from '@/lib/results/match';
import { RecipeCard } from './RecipeCard';

type Props = {
  locale: Locale;
  m: Messages;
  results: readonly MatchedRecipe[];
  kitchen: KitchenState;
  cuisineId: string | null;
  preserveExplicitEmpty?: boolean;
  query?: string | null;
};

function resolveGroupTitle(group: number, groupLabel: string, m: Messages): string {
  switch (group) {
    case 0:
      return m.results.group0Title;
    case 1:
      return m.results.group1Title;
    case 2:
      return m.results.group2Title;
    case 3:
      return m.results.group3Title;
    default:
      return groupLabel;
  }
}

export function ResultGroups({
  locale,
  m,
  results,
  kitchen,
  cuisineId,
  preserveExplicitEmpty = false,
  query = null,
}: Props) {
  const sections = groupMatchedRecipes(results);

  return (
    <div className="flex flex-col gap-8">
      {sections.map((section) => {
        const headingId = `result-group-${section.group}`;
        const title = resolveGroupTitle(section.group, section.groupLabel, m);
        const countLabel =
          section.items.length === 1
            ? m.results.groupCountOne
            : m.results.groupCount.replace('{count}', String(section.items.length));

        return (
          <section
            key={section.group}
            aria-labelledby={headingId}
            data-result-group={section.group}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-center gap-3 border-b-3 border-ink pb-2.5">
              <h2 id={headingId} className="m-0 text-xl md:text-2xl">
                {title}
              </h2>
              {section.group === 0 && (
                <span className="inline-block rounded-full border-2 border-ink bg-green px-2.5 py-0.5 font-body text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
                  {m.results.group0Badge}
                </span>
              )}
              <span className="inline-block rounded-full border-2 border-ink bg-white px-2.5 py-0.5 font-body text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
                {countLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
              {section.items.map((recipe) => (
                <RecipeCard
                  key={recipe.id}
                  locale={locale}
                  m={m}
                  recipe={recipe}
                  kitchen={kitchen}
                  cuisineId={cuisineId}
                  preserveExplicitEmpty={preserveExplicitEmpty}
                  query={query}
                  useKitchen={true}
                  showMissing={true}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
