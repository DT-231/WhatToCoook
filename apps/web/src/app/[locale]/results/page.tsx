import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CuisineFilter } from '@/components/results/CuisineFilter';
import { ResultGroups } from '@/components/results/ResultGroups';
import {
  EditKitchenLink,
  ResultsEmptyCard,
  ResultsErrorCard,
  ResultsKitchenSync,
} from '@/components/results/ResultsInteractive';
import { Card } from '@/components/ui/Card';
import { apiGet, apiPost } from '@/lib/api/client';
import { getMessages, isLocale, type Locale } from '@/lib/i18n';
import { orderDefaultSpices, type CatalogIngredient, type PublicCatalog } from '@/lib/kitchen/catalog';
import {
  buildMatchRequest,
  isIngredientLimitExceededError,
  isValidMatchResponse,
  isValidPublicCatalog,
  parseResultsQuery,
  type MatchResponse,
  type RawSearchParams,
  type ResultsErrorKind,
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
}> {
  let catalogData: PublicCatalog | null = null;
  try {
    const fetchedCatalog = await apiGet<PublicCatalog>('/api/public/catalog');
    if (!isValidPublicCatalog(fetchedCatalog)) {
      return { catalog: null, match: null, errorKind: 'load_failed' };
    }
    catalogData = fetchedCatalog;
    const { kitchen, cuisineId } = parseResultsQuery(rawSearch, catalogData);
    const requestBody = buildMatchRequest(kitchen, catalogData, cuisineId);
    const matchData = await apiPost<MatchResponse>('/api/public/recipes/match', requestBody);
    if (!isValidMatchResponse(matchData)) {
      return { catalog: catalogData, match: null, errorKind: 'load_failed' };
    }
    return { catalog: catalogData, match: matchData, errorKind: null };
  } catch (err) {
    return {
      catalog: catalogData,
      match: null,
      errorKind: isIngredientLimitExceededError(err) ? 'limit_exceeded' : 'load_failed',
    };
  }
}

export default async function ResultsPage({ params, searchParams }: PageProps) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);
  const rawSearch = (await searchParams) ?? {};

  const { catalog, match, errorKind } = await loadResultsData(rawSearch);
  const { kitchen, rawKitchen, cuisineId, hasUrlKitchen, explicitEmptyKitchen } = parseResultsQuery(
    rawSearch,
    catalog,
  );
  const effectiveKitchen = catalog ? kitchen : rawKitchen;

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

  const hasError = !catalog || !match || errorKind !== null;
  const subtitle = hasError
    ? m.results.subtitleError
    : match.results.length === 1
      ? m.results.subtitleCountOne
      : m.results.subtitleCount.replace('{count}', String(match.results.length));

  const summaryLabel = catalog
    ? m.results.kitchenSummaryLabel
        .replace('{selected}', String(selectedItems.length))
        .replace('{spices}', String(enabledSpices.length))
    : m.results.kitchenSummaryLabelFallback;

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <ResultsKitchenSync
        locale={locale}
        kitchen={effectiveKitchen}
        hasUrlKitchen={hasUrlKitchen}
        activeCuisineId={cuisineId}
        catalogIngredients={catalog ? catalog.ingredients : null}
      />

      <section className="flex flex-col gap-1.5">
        <h1 className="m-0 text-2xl leading-tight sm:text-3xl">{m.results.title}</h1>
        <p className="m-0 text-sm font-bold text-ink-muted">{subtitle}</p>
      </section>

      <Card className="flex flex-col gap-4 shadow-nb-lg sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <p className="m-0 font-display text-xs leading-[normal] font-bold tracking-wider text-ink-muted uppercase">
            {summaryLabel}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {catalog ? (
              <>
                {selectedItems.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-sm leading-[normal] font-bold text-ink shadow-nb-sm"
                  >
                    {item.name[locale]}
                  </span>
                ))}
                {enabledSpices.length > 0 && (
                  <span className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-3 py-1 text-sm leading-snug text-ink">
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
                    className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-sm leading-[normal] font-bold text-ink shadow-nb-sm"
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
          className="w-full shrink-0 sm:w-auto"
        />
      </Card>

      {hasError ? (
        <ResultsErrorCard
          locale={locale}
          m={m}
          kitchen={effectiveKitchen}
          hasUrlKitchen={hasUrlKitchen}
          errorKind={errorKind ?? 'load_failed'}
          preserveExplicitEmpty={explicitEmptyKitchen}
        />
      ) : (
        <>
          <CuisineFilter
            locale={locale}
            m={m}
            cuisines={catalog.cuisines}
            activeCuisineId={activeCuisine?.id ?? null}
            kitchen={kitchen}
            preserveExplicitEmpty={explicitEmptyKitchen}
          />

          {match.results.length === 0 ? (
            <ResultsEmptyCard
              locale={locale}
              m={m}
              kitchen={kitchen}
              hasUrlKitchen={hasUrlKitchen}
              activeCuisineName={activeCuisine ? activeCuisine.name[locale] : null}
              preserveExplicitEmpty={explicitEmptyKitchen}
            />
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
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
