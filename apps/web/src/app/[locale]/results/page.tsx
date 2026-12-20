import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CuisineFilter } from '@/components/results/CuisineFilter';
import { RecipeCard } from '@/components/results/RecipeCard';
import { ResultGroups } from '@/components/results/ResultGroups';
import {
  EditKitchenLink,
  ResultsEmptyCard,
  ResultsErrorCard,
  ResultsKitchenSync,
  ResultsSearchControls,
} from '@/components/results/ResultsInteractive';
import { Card } from '@/components/ui/Card';
import { apiGet, apiPost } from '@/lib/api/client';
import { getMessages, isLocale, type Locale } from '@/lib/i18n';
import { orderDefaultSpices, type CatalogIngredient, type PublicCatalog } from '@/lib/kitchen/catalog';
import {
  buildMatchRequest,
  isIngredientLimitExceededError,
  isQueryTooLongError,
  isRecipeQueryTooLong,
  isValidMatchResponse,
  isValidPublicCatalog,
  parseResultsQuery,
  type MatchResponse,
  type RawSearchParams,
  type ResultsErrorKind,
  type ResultsUrlContext,
} from '@/lib/results/match';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<RawSearchParams>;
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale = isLocale(raw) ? raw : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.results.title} · ${m.app.name}`,
    robots: { index: false, follow: true },
  };
}

async function loadResultsData(rawSearch: RawSearchParams): Promise<{
  catalog: PublicCatalog | null;
  match: MatchResponse | null;
  errorKind: ResultsErrorKind | null;
  isEmptyNameQuery: boolean;
}> {
  let catalogData: PublicCatalog | null = null;
  try {
    const fetchedCatalog = await apiGet<PublicCatalog>('/api/public/catalog');
    if (!isValidPublicCatalog(fetchedCatalog)) {
      return { catalog: null, match: null, errorKind: 'load_failed', isEmptyNameQuery: false };
    }
    catalogData = fetchedCatalog;
    const { kitchen, cuisineId, mode, query, useKitchen } = parseResultsQuery(
      rawSearch,
      catalogData,
    );
    if (mode === 'name' && query.length === 0) {
      return { catalog: catalogData, match: null, errorKind: null, isEmptyNameQuery: true };
    }
    const requestBody = buildMatchRequest(kitchen, catalogData, cuisineId, {
      query,
      useKitchen,
    });
    const requireKitchenGroups = !(mode === 'name' && !useKitchen);
    const matchData = await apiPost<MatchResponse>('/api/public/recipes/match', requestBody);
    if (!isValidMatchResponse(matchData, requireKitchenGroups)) {
      return {
        catalog: catalogData,
        match: null,
        errorKind: 'load_failed',
        isEmptyNameQuery: false,
      };
    }
    return {
      catalog: catalogData,
      match: matchData,
      errorKind: null,
      isEmptyNameQuery: false,
    };
  } catch (err) {
    const errorKind: ResultsErrorKind = isIngredientLimitExceededError(err)
      ? 'limit_exceeded'
      : isQueryTooLongError(err)
        ? 'query_too_long'
        : 'load_failed';
    return {
      catalog: catalogData,
      match: null,
      errorKind,
      isEmptyNameQuery: false,
    };
  }
}

export default async function ResultsPage({ params, searchParams }: PageProps) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);
  const rawSearch = (await searchParams) ?? {};

  const { catalog, match, errorKind, isEmptyNameQuery } = await loadResultsData(rawSearch);
  const {
    kitchen,
    rawKitchen,
    cuisineId,
    hasUrlKitchen,
    explicitEmptyKitchen,
    mode,
    query,
    draftQuery,
    useKitchen,
  } = parseResultsQuery(rawSearch, catalog);
  const effectiveKitchen = catalog ? kitchen : rawKitchen;
  const isNameMode = mode === 'name';
  const hasQuery = query.length > 0;
  const isNameOnly = isNameMode && !useKitchen;
  const displayQuery = query.trim();

  const searchContext: ResultsUrlContext = {
    mode,
    query: hasQuery ? query : null,
    useKitchen,
    draftQuery,
  };

  const ingredientById = new Map((catalog?.ingredients ?? []).map((item) => [item.id, item]));
  const selectedItems = effectiveKitchen.selected
    .map((id) => ingredientById.get(id))
    .filter((item): item is CatalogIngredient => Boolean(item));
  const offSet = new Set(effectiveKitchen.off);
  const enabledSpices = catalog
    ? orderDefaultSpices(catalog.ingredients).filter((spice) => !offSet.has(spice.id))
    : [];

  const activeCuisine =
    cuisineId && catalog ? (catalog.cuisines.find((c) => c.id === cuisineId) ?? null) : null;

  const hasError = !catalog || errorKind !== null || (!isEmptyNameQuery && !match);

  const headingTitle = isNameMode
    ? !hasQuery
      ? m.nameSearch.heroTitle
      : isNameOnly
        ? m.nameSearch.nameOnlyTitle.replace('{query}', displayQuery)
        : m.nameSearch.combinedTitle.replace('{query}', displayQuery)
    : m.results.title;

  const subtitle = hasError
    ? m.results.subtitleError
    : isEmptyNameQuery || !match
      ? m.nameSearch.heroSubtitle
      : isNameMode
        ? isNameOnly
          ? match.results.length === 1
            ? m.nameSearch.nameOnlySubtitleCountOne.replace('{query}', displayQuery)
            : m.nameSearch.nameOnlySubtitleCount
                .replace('{count}', String(match.results.length))
                .replace('{query}', displayQuery)
          : match.results.length === 1
            ? m.nameSearch.combinedSubtitleCountOne.replace('{query}', displayQuery)
            : m.nameSearch.combinedSubtitleCount
                .replace('{count}', String(match.results.length))
                .replace('{query}', displayQuery)
        : match.results.length === 1
          ? m.results.subtitleCountOne
          : m.results.subtitleCount.replace('{count}', String(match.results.length));

  const summaryLabel = catalog
    ? m.results.kitchenSummaryLabel
        .replace('{selected}', String(selectedItems.length))
        .replace('{spices}', String(enabledSpices.length))
    : m.results.kitchenSummaryLabelFallback;

  const queryError =
    errorKind === 'query_too_long' || (hasQuery && isRecipeQueryTooLong(query))
      ? m.nameSearch.queryTooLongError
      : null;

  return (
    <div className="flex min-w-0 flex-col gap-6 break-words md:gap-8">
      <ResultsKitchenSync
        locale={locale}
        kitchen={effectiveKitchen}
        hasUrlKitchen={hasUrlKitchen}
        activeCuisineId={cuisineId}
        catalogIngredients={catalog ? catalog.ingredients : null}
        searchContext={searchContext}
      />

      <ResultsSearchControls
        key={`${mode}::${query}::${draftQuery ?? ''}`}
        locale={locale}
        m={m}
        mode={mode}
        query={query}
        draftQuery={draftQuery}
        useKitchen={useKitchen}
        kitchen={effectiveKitchen}
        hasUrlKitchen={hasUrlKitchen}
        preserveExplicitEmpty={explicitEmptyKitchen}
        activeCuisineId={activeCuisine?.id ?? cuisineId}
        catalog={catalog}
        queryError={queryError}
      />

      <section className="flex flex-col gap-1.5">
        <h1 className="m-0 text-2xl leading-tight sm:text-3xl">{headingTitle}</h1>
        <p className="m-0 text-sm font-bold text-ink-muted">{subtitle}</p>
      </section>

      {!isNameMode && (
        <Card className="flex flex-col gap-4 shadow-nb-lg sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <p className="m-0 font-mono text-xs leading-4 font-bold tracking-[0.02em] text-ink-muted uppercase">
              {summaryLabel}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {catalog ? (
                <>
                  {selectedItems.map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center rounded-sm border-2 border-black bg-yellow px-3 py-1 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black shadow-nb-sm"
                    >
                      {item.name[locale]}
                    </span>
                  ))}
                  {enabledSpices.length > 0 && (
                    <span className="inline-flex items-center rounded-sm border-2 border-black bg-paper px-3 py-1 font-mono text-sm leading-snug text-black">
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
                  {rawKitchen.selected.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center rounded-sm border-2 border-black bg-yellow px-3 py-1 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black shadow-nb-sm"
                    >
                      {id}
                    </span>
                  ))}
                  {rawKitchen.selected.length === 0 && (
                    <span className="text-sm text-ink-muted">{m.kitchen.selectedEmpty}</span>
                  )}
                </>
              )}
            </div>
          </div>

          <EditKitchenLink
            locale={locale}
            kitchen={effectiveKitchen}
            hasUrlKitchen={hasUrlKitchen}
            label={m.results.editKitchen}
            preserveExplicitEmpty={explicitEmptyKitchen}
            cuisineId={activeCuisine?.id ?? cuisineId}
            className="w-full shrink-0 sm:w-auto"
          />
        </Card>
      )}

      {hasError ? (
        <ResultsErrorCard
          locale={locale}
          m={m}
          kitchen={effectiveKitchen}
          hasUrlKitchen={hasUrlKitchen}
          errorKind={errorKind ?? 'load_failed'}
          preserveExplicitEmpty={explicitEmptyKitchen}
          activeCuisineId={activeCuisine?.id ?? cuisineId}
          catalogIngredients={catalog ? catalog.ingredients : null}
          searchContext={searchContext}
        />
      ) : isEmptyNameQuery || !match ? (
        <>
          <CuisineFilter
            locale={locale}
            m={m}
            cuisines={catalog.cuisines}
            activeCuisineId={activeCuisine?.id ?? null}
            kitchen={kitchen}
            preserveExplicitEmpty={explicitEmptyKitchen}
            searchContext={searchContext}
          />
          <Card data-empty-query-prompt="true" className="flex flex-col gap-2 shadow-nb-lg">
            <h2 className="m-0 text-xl leading-snug">{m.nameSearch.emptyQueryTitle}</h2>
            <p className="m-0 max-w-[65ch] text-base leading-normal text-ink-muted">
              {m.nameSearch.emptyQueryHint}
            </p>
          </Card>
        </>
      ) : (
        <>
          <CuisineFilter
            locale={locale}
            m={m}
            cuisines={catalog.cuisines}
            activeCuisineId={activeCuisine?.id ?? null}
            kitchen={kitchen}
            preserveExplicitEmpty={explicitEmptyKitchen}
            searchContext={searchContext}
          />

          {match.results.length === 0 ? (
            <ResultsEmptyCard
              locale={locale}
              m={m}
              kitchen={kitchen}
              hasUrlKitchen={hasUrlKitchen}
              activeCuisineId={activeCuisine?.id ?? null}
              activeCuisineName={activeCuisine ? activeCuisine.name[locale] : null}
              preserveExplicitEmpty={explicitEmptyKitchen}
              catalogIngredients={catalog.ingredients}
              searchContext={searchContext}
            />
          ) : isNameOnly ? (
            <section
              aria-label={headingTitle}
              data-name-only-results="true"
              className="flex flex-col gap-5"
            >
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
                {match.results.map((recipe) => (
                  <RecipeCard
                    key={recipe.id}
                    locale={locale}
                    m={m}
                    recipe={recipe}
                    kitchen={kitchen}
                    cuisineId={activeCuisine?.id ?? null}
                    preserveExplicitEmpty={explicitEmptyKitchen}
                    query={query}
                    useKitchen={false}
                    showMissing={false}
                  />
                ))}
              </div>
              <p
                data-name-only-note="true"
                className="m-0 text-sm leading-normal font-bold text-ink-muted"
              >
                {m.nameSearch.nameOnlyNoMissingNote}
              </p>
            </section>
          ) : (
            <>
              {match.quantityNotice && (
                <div
                  data-quantity-notice="true"
                  className="flex items-start gap-3 rounded-nb border-2 border-ink bg-paper px-4 py-3 text-sm leading-normal text-ink"
                >
                  <span
                    aria-hidden="true"
                    className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-xs leading-none font-extrabold text-ink"
                  >
                    i
                  </span>
                  <p className="m-0 min-w-0 flex-1">{m.msg.m10}</p>
                </div>
              )}

              <ResultGroups
                locale={locale}
                m={m}
                results={match.results}
                kitchen={kitchen}
                cuisineId={activeCuisine?.id ?? null}
                preserveExplicitEmpty={explicitEmptyKitchen}
                query={query}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
