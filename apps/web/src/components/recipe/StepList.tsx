import type { Locale, Messages } from '@/lib/i18n';
import { sortByPosition, type RecipeStep } from '@/lib/recipe/detail';

type Props = {
  locale: Locale;
  contentLocale: Locale;
  m: Messages;
  steps: readonly RecipeStep[];
};

export function StepList({ locale, contentLocale, m, steps }: Props) {
  const ordered = sortByPosition(steps);
  const countLabel =
    ordered.length === 1
      ? m.recipe.stepsCountOne
      : m.recipe.stepsCount.replace('{count}', String(ordered.length));

  return (
    <section aria-labelledby="recipe-steps-heading" className="flex min-w-0 flex-col gap-4">
      <div lang={locale} className="flex flex-wrap items-center gap-3 border-b-3 border-ink pb-2">
        <h2 id="recipe-steps-heading" className="m-0 text-xl font-extrabold text-ink sm:text-2xl">
          {m.recipe.stepsTitle}
        </h2>
        <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
          {countLabel}
        </span>
      </div>

      <ol
        aria-labelledby="recipe-steps-heading"
        lang={contentLocale}
        className="m-0 flex list-none flex-col gap-3.5 p-0"
      >
        {ordered.map((step, index) => {
          const stepNumber = index + 1;
          return (
            <li
              key={`${step.position}-${stepNumber}`}
              data-step-position={step.position}
              className="flex items-start gap-4 rounded-nb border-3 border-ink bg-white p-4 shadow-nb"
            >
              <span
                lang={locale}
                aria-label={m.recipe.stepLabel.replace('{number}', String(stepNumber))}
                className="grid size-10 shrink-0 place-items-center rounded-nb border-3 border-ink bg-yellow font-display text-lg leading-none font-extrabold text-ink"
              >
                {stepNumber}
              </span>
              <p className="m-0 max-w-[68ch] min-w-0 flex-1 pt-1 text-base leading-relaxed break-words text-ink">
                {step.content}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
