import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import {
  pickLocalizedName,
  sortByPosition,
  type RecipeIngredientLine,
} from '@/lib/recipe/detail';

type Props = {
  locale: Locale;
  contentLocale: Locale;
  m: Messages;
  ingredients: readonly RecipeIngredientLine[];
  missingIdSet: ReadonlySet<string> | null;
  onSuggestLine?: (line: RecipeIngredientLine) => void;
};

type RowStatus = 'have' | 'missing' | 'optional';

function resolveRowStatus(
  line: RecipeIngredientLine,
  missingIdSet: ReadonlySet<string>,
): RowStatus {
  if (missingIdSet.has(line.ingredient.id)) return 'missing';
  if (line.optional) return 'optional';
  return 'have';
}

export function IngredientTable({
  locale,
  contentLocale,
  m,
  ingredients,
  missingIdSet,
  onSuggestLine,
}: Props) {
  const ordered = sortByPosition(ingredients);
  const hasMatching = missingIdSet !== null;
  const hasSuggest = Boolean(onSuggestLine);
  const countLabel =
    ordered.length === 1
      ? m.recipe.ingredientsCountOne
      : m.recipe.ingredientsCount.replace('{count}', String(ordered.length));

  return (
    <section
      aria-labelledby="recipe-ingredients-heading"
      lang={locale}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-center gap-3 border-b-3 border-black pb-2">
        <h2 id="recipe-ingredients-heading" className="m-0 font-body text-[22px] leading-[28px] font-bold text-black">
          {m.recipe.ingredientsTitle}
        </h2>
        <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-1 font-mono text-xs leading-4 font-medium tracking-[0.02em] text-black">
          {countLabel}
        </span>
      </div>

      <div className="overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb">
        <div
          aria-hidden="true"
          className={[
            'hidden border-b-2 border-black bg-paper px-4 py-2.5 font-mono text-xs leading-4 font-bold tracking-[0.02em] text-ink-muted uppercase sm:grid sm:items-center sm:gap-3',
            hasMatching
              ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem_6.5rem_7.25rem] lg:grid-cols-[minmax(0,1fr)_6.5rem_5.25rem_6rem] xl:grid-cols-[minmax(0,1fr)_9.5rem_6.5rem_7.25rem]'
              : hasSuggest
                ? 'sm:grid-cols-[minmax(0,1fr)_9rem_auto_auto]'
                : 'sm:grid-cols-[minmax(0,1fr)_10.5rem_auto]',
          ].join(' ')}
        >
          <span>{m.recipe.colIngredient}</span>
          <span>{m.recipe.colAmount}</span>
          <span>{m.recipe.colRole}</span>
          {hasMatching && <span>{m.recipe.colStatus}</span>}
          {!hasMatching && hasSuggest && <span>{m.quantitySuggestions.colAction}</span>}
        </div>

        <ul
          aria-labelledby="recipe-ingredients-heading"
          className="m-0 list-none divide-y-2 divide-black p-0"
        >
          {ordered.map((line) => {
            const ingredientLabel = pickLocalizedName(line.ingredient, locale) ?? line.ingredient.id;
            const unitLabel = line.unit ? pickLocalizedName(line.unit, locale) : null;
            const isMain = line.role === 'main';
            const rowStatus = hasMatching ? resolveRowStatus(line, missingIdSet) : null;
            const showOptionalInRole = line.optional && (!hasMatching || rowStatus === 'missing');

            return (
              <li
                key={`${line.position}-${line.ingredient.id}`}
                data-ingredient-id={line.ingredient.id}
                data-ingredient-role={isMain ? 'main' : 'secondary'}
                data-ingredient-optional={line.optional ? 'true' : 'false'}
                data-ingredient-status={rowStatus ?? undefined}
                className={[
                  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3',
                  hasMatching
                    ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem_6.5rem_7.25rem] lg:grid-cols-[minmax(0,1fr)_6.5rem_5.25rem_6rem] xl:grid-cols-[minmax(0,1fr)_9.5rem_6.5rem_7.25rem]'
                    : hasSuggest
                      ? 'sm:grid-cols-[minmax(0,1fr)_9rem_auto_auto]'
                      : 'sm:grid-cols-[minmax(0,1fr)_10.5rem_auto]',
                ].join(' ')}
              >
                <span className="col-start-1 row-start-1 min-w-0 text-base leading-snug font-bold break-words text-ink">
                  {ingredientLabel}
                </span>

                <span className="col-start-1 row-start-2 min-w-0 font-body text-sm leading-snug font-bold break-words text-ink sm:col-start-2 sm:row-start-1">
                  <span data-amount-text="" lang={contentLocale}>
                    {line.amountText}
                  </span>
                  {unitLabel ? (
                    <>
                      {' '}
                      <span data-unit-label="">{unitLabel}</span>
                    </>
                  ) : null}
                </span>

                <span
                  className={[
                    'flex flex-wrap items-center gap-1.5',
                    hasMatching
                      ? 'col-start-2 row-start-2 justify-self-end sm:col-start-3 sm:row-start-1 sm:justify-self-start'
                      : 'col-start-2 row-span-2 row-start-1 self-center justify-self-end sm:col-start-3 sm:row-span-1 sm:justify-self-end',
                  ].join(' ')}
                >
                  {isMain ? (
                    <span className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-2.5 py-0.5 font-display text-xs leading-[normal] font-extrabold text-ink uppercase">
                      {m.recipe.roleMain}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-2.5 py-0.5 font-display text-xs leading-[normal] font-bold text-ink">
                      {m.recipe.roleSecondary}
                    </span>
                  )}
                  {showOptionalInRole && (
                    <span className="inline-flex items-center gap-1 rounded-nb border-2 border-ink bg-paper px-2.5 py-0.5 font-display text-xs leading-[normal] font-bold text-ink">
                      <span aria-hidden="true">○</span>
                      <span>{m.recipe.roleOptional}</span>
                    </span>
                  )}
                </span>

                {rowStatus && (
                  <span className="col-start-2 row-start-1 justify-self-end sm:col-start-4 sm:justify-self-start">
                    {rowStatus === 'have' && (
                      <span className="inline-flex items-center gap-1 rounded-nb border-2 border-ink bg-green px-2.5 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                        <span aria-hidden="true">✓</span>
                        <span>{m.recipe.statusHave}</span>
                      </span>
                    )}
                    {rowStatus === 'missing' && (
                      <span className="inline-flex items-center gap-1 rounded-nb border-2 border-ink bg-orange px-2.5 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                        <span aria-hidden="true">✕</span>
                        <span>{m.recipe.statusMissing}</span>
                      </span>
                    )}
                    {rowStatus === 'optional' && (
                      <span className="inline-flex items-center gap-1 rounded-nb border-2 border-ink bg-white px-2.5 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                        <span aria-hidden="true">○</span>
                        <span>{m.recipe.statusOptional}</span>
                      </span>
                    )}
                  </span>
                )}
                {onSuggestLine && (
                  <div className="col-span-2 row-start-3 justify-self-start pt-1 sm:col-span-1 sm:col-start-4 sm:row-start-1 sm:justify-self-end sm:pt-0">
                    <button
                      type="button"
                      data-testid={`suggest-quantity-line-${line.position}`}
                      aria-label={formatMessage(m.quantitySuggestions.suggestLineAria, {
                        ingredient: ingredientLabel,
                      })}
                      onClick={() => onSuggestLine(line)}
                      className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3 py-1.5 font-mono text-xs font-bold text-black shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow motion-reduce:transition-none"
                    >
                      {m.quantitySuggestions.suggestLineButton}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
