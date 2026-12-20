import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { IngredientTable } from '@/components/recipe/IngredientTable';
import { RecipeKitchenSync } from '@/components/recipe/RecipeInteractive';
import { RecipeViewTracker } from '@/components/recipe/RecipeViewTracker';
import { SourceNote } from '@/components/recipe/SourceNote';
import { StepList } from '@/components/recipe/StepList';
import { EditKitchenLink } from '@/components/results/ResultsInteractive';
import { Card } from '@/components/ui/Card';
import { ApiError, apiGet, apiPost } from '@/lib/api/client';
import { getMessages, isLocale, type Locale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import type { KitchenState } from '@/lib/kitchen/store';
import {
  buildCanonicalRecipePath,
  buildRecipeMetaDescription,
  formatServingsLabel,
  isRecipeIdCandidate,
  isValidPublicRecipeDetail,
  parseRecipeDetailSearch,
  pickLocalizedName,
  resolveRecipeContentLocale,
  resolveRecipeMissingSummary,
  type PublicRecipeDetail,
} from '@/lib/recipe/detail';
import {
  buildMatchRequest,
  buildResultsFilterHref,
  isValidMatchResponse,
  isValidPublicCatalog,
  parseResultsQuery,
  type MatchResponse,
  type RawSearchParams,
} from '@/lib/results/match';
import { buildRecipeJsonLd, serializeRecipeJsonLd } from '@/lib/seo/recipeJsonLd';
import { buildAbsoluteUrl, buildCanonicalRecipeUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; id: string }>;
  searchParams?: Promise<RawSearchParams>;
};

type RecipeLookupResult =
  | { kind: 'ok'; recipe: PublicRecipeDetail }
  | { kind: 'not_found' };

const backLinkClass =
  'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none';

const primaryLinkClass =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

// React cache() chỉ gộp generateMetadata + Page trong cùng 1 request SSR; mỗi request vẫn gọi backend cache: 'no-store'.
const loadRecipeDetailResult = cache(async (id: string): Promise<RecipeLookupResult> => {
  if (!isRecipeIdCandidate(id)) {
    return { kind: 'not_found' };
  }
  try {
    const data = await apiGet<unknown>(`/api/public/recipes/${encodeURIComponent(id)}`);
    if (!isValidPublicRecipeDetail(data)) {
      throw new Error('INVALID_RECIPE_DETAIL_PAYLOAD');
    }
    return { kind: 'ok', recipe: data };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return { kind: 'not_found' };
    }
    throw err;
  }
});

// shortcut: finds one recipe in /api/public/recipes/match capped by backend max-results (50 default), upgrade to a single-recipe match endpoint when any cuisine exceeds 50 approved recipes
async function loadBackendMissingForUrlKitchen(
  recipe: PublicRecipeDetail,
  rawSearch: RawSearchParams,
): Promise<{
  kitchen: KitchenState;
  cuisineId: string | null;
  explicitEmptyKitchen: boolean;
  hasMatch: boolean;
  missingIds: string[];
} | null> {
  try {
    const catalog = await apiGet<PublicCatalog>('/api/public/catalog');
    if (!isValidPublicCatalog(catalog)) return null;

    const parsed = parseResultsQuery(rawSearch, catalog);
    const recipeCuisineId =
      recipe.cuisine?.id && catalog.cuisines.some((c) => c.id === recipe.cuisine?.id)
        ? recipe.cuisine.id
        : null;
    const matchReq = buildMatchRequest(parsed.kitchen, catalog, recipeCuisineId);
    const matchData = await apiPost<MatchResponse>('/api/public/recipes/match', matchReq);
    if (!isValidMatchResponse(matchData)) {
      return {
        kitchen: parsed.kitchen,
        cuisineId: parsed.cuisineId,
        explicitEmptyKitchen: parsed.explicitEmptyKitchen,
        hasMatch: false,
        missingIds: [],
      };
    }

    const matched = matchData.results.find((item) => item.id === recipe.id);
    if (!matched) {
      return {
        kitchen: parsed.kitchen,
        cuisineId: parsed.cuisineId,
        explicitEmptyKitchen: parsed.explicitEmptyKitchen,
        hasMatch: false,
        missingIds: [],
      };
    }

    return {
      kitchen: parsed.kitchen,
      cuisineId: parsed.cuisineId,
      explicitEmptyKitchen: parsed.explicitEmptyKitchen,
      hasMatch: true,
      missingIds: [
        ...matched.missingMain.map((item) => item.id),
        ...matched.missingSecondary.map((item) => item.id),
      ],
    };
  } catch {
    // Không làm hỏng trang chi tiết đã tải 200 nếu truy vấn matching phụ gặp lỗi.
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale, id } = await params;
  const locale: Locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  if (!isLocale(rawLocale)) {
    return {
      title: `${m.msg.m04} · ${m.app.name}`,
      description: m.msg.m04,
      robots: { index: false, follow: false },
    };
  }

  try {
    const lookup = await loadRecipeDetailResult(id);
    if (lookup.kind === 'not_found') {
      return {
        title: `${m.msg.m04} · ${m.app.name}`,
        description: m.msg.m04,
        robots: { index: false, follow: false },
      };
    }

    const { recipe } = lookup;
    const canonicalLocale = resolveRecipeContentLocale(recipe.language, locale);
    const canonicalUrl = buildCanonicalRecipeUrl(recipe);
    const description = buildRecipeMetaDescription(recipe, locale, m);

    return {
      title: `${recipe.title} · ${m.app.name}`,
      description,
      alternates: {
        canonical: canonicalUrl,
      },
      openGraph: {
        type: 'article',
        title: recipe.title,
        description,
        url: canonicalUrl,
        siteName: m.app.name,
        locale: canonicalLocale === 'vi' ? 'vi_VN' : 'en_US',
      },
    };
  } catch {
    // Không throw lại trong generateMetadata để ErrorApp của Next 16 không vỡ khi render HTTP 500 + error.tsx.
    return {
      title: `${m.msg.m03} · ${m.app.name}`,
      description: m.msg.m03,
      robots: { index: false, follow: false },
    };
  }
}

export default async function RecipeDetailPage({ params, searchParams }: PageProps) {
  const { locale: rawLocale, id } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const m = getMessages(locale);

  const lookup = await loadRecipeDetailResult(id);
  if (lookup.kind === 'not_found') {
    notFound();
  }

  const { recipe } = lookup;
  const rawSearch = (await searchParams) ?? {};
  const parsedSearch = parseRecipeDetailSearch(rawSearch);

  let effectiveKitchen = parsedSearch.rawKitchen;
  let effectiveCuisineId = parsedSearch.cuisineId;
  let effectiveExplicitEmpty = parsedSearch.explicitEmptyKitchen;
  let hasMatchingContext = !parsedSearch.isNameOnlyContext && parsedSearch.hasMissingParam;
  let backendMissingIds = parsedSearch.urlMissingIds;

  if (
    !parsedSearch.isNameOnlyContext &&
    !parsedSearch.hasMissingParam &&
    parsedSearch.hasUrlKitchen
  ) {
    const resolved = await loadBackendMissingForUrlKitchen(recipe, rawSearch);
    if (resolved) {
      effectiveKitchen = resolved.kitchen;
      effectiveCuisineId = resolved.cuisineId;
      effectiveExplicitEmpty = resolved.explicitEmptyKitchen;
      hasMatchingContext = resolved.hasMatch;
      backendMissingIds = resolved.missingIds;
    }
  }

  const hasNavigationKitchen =
    parsedSearch.hasUrlKitchen ||
    parsedSearch.hasMissingParam ||
    parsedSearch.query.length > 0;
  const contentLocale = resolveRecipeContentLocale(recipe.language, locale);
  const cuisineLabel = pickLocalizedName(recipe.cuisine, locale);
  const servingsLabel = formatServingsLabel(recipe.servings, m);
  const canonicalPath = buildCanonicalRecipePath(recipe, locale);
  const canonicalUrl = buildAbsoluteUrl(canonicalPath);
  const jsonLd = buildRecipeJsonLd(recipe, { canonicalUrl });

  const missingSummary = hasMatchingContext
    ? resolveRecipeMissingSummary(recipe, backendMissingIds, locale)
    : null;

  const resultsHref = buildResultsFilterHref(
    locale,
    effectiveKitchen,
    effectiveCuisineId,
    effectiveExplicitEmpty,
    parsedSearch.query.length > 0
      ? { mode: 'name', query: parsedSearch.query, useKitchen: parsedSearch.useKitchen }
      : undefined,
  );
  const backHref = hasNavigationKitchen ? resultsHref : `/${locale}`;
  const backLabel = hasNavigationKitchen ? m.recipe.backToResults : m.recipe.backToHome;

  const missingHeading =
    missingSummary && missingSummary.missingItems.length > 0
      ? missingSummary.missingItems.length === 1
        ? m.recipe.missingHeadingOne
        : m.recipe.missingHeading.replace('{count}', String(missingSummary.missingItems.length))
      : m.recipe.readyHeading;

  return (
    <article
      lang={contentLocale}
      data-recipe-detail="true"
      data-recipe-id={recipe.id}
      className="flex flex-col gap-6 md:gap-8"
    >
      <script type="application/ld+json">{serializeRecipeJsonLd(jsonLd)}</script>

      <RecipeKitchenSync
        locale={locale}
        recipeId={recipe.id}
        kitchen={effectiveKitchen}
        hasUrlKitchen={parsedSearch.hasUrlKitchen}
        hasMissingParam={parsedSearch.hasMissingParam}
        cuisineId={effectiveCuisineId}
        query={parsedSearch.query || null}
        useKitchen={parsedSearch.useKitchen}
        isNameOnlyContext={parsedSearch.isNameOnlyContext}
      />

      <RecipeViewTracker recipeId={recipe.id} />

      <nav
        lang={locale}
        aria-label={backLabel}
        className="flex flex-wrap items-center gap-3"
      >
        <Link href={backHref} className={backLinkClass}>
          <span aria-hidden="true">←</span>
          <span>{backLabel}</span>
        </Link>
        {hasNavigationKitchen && !parsedSearch.isNameOnlyContext && (
          <span className="text-sm font-bold text-ink-muted">{m.recipe.kitchenPreserved}</span>
        )}
      </nav>

      <header className="flex flex-col gap-3">
        <h1
          lang={contentLocale}
          className="m-0 text-2xl leading-tight font-extrabold break-words text-ink sm:text-3xl"
        >
          {recipe.title}
        </h1>

        <div lang={locale} className="flex flex-wrap items-center gap-2">
          {cuisineLabel ? (
            <span
              data-recipe-cuisine="classified"
              className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink shadow-nb-sm"
            >
              {cuisineLabel}
            </span>
          ) : (
            <span
              data-recipe-cuisine="unclassified"
              className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink"
            >
              {m.results.unclassified}
            </span>
          )}

          <span
            data-recipe-servings={String(recipe.servings)}
            className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink shadow-nb-sm"
          >
            {servingsLabel}
          </span>
        </div>
      </header>

      <div
        lang={locale}
        data-quantity-notice="true"
        className="flex items-start gap-3 rounded-nb border-3 border-ink bg-paper px-4 py-3 text-sm leading-normal text-ink shadow-nb-sm"
      >
        <span
          aria-hidden="true"
          className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-xs leading-none font-extrabold text-ink"
        >
          i
        </span>
        <p className="m-0 min-w-0 flex-1 font-bold">{m.msg.m10}</p>
      </div>

      {missingSummary && (
        <Card
          lang={locale}
          data-missing-summary="true"
          className="flex flex-col gap-3.5 shadow-nb-lg"
        >
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="m-0 text-lg leading-snug font-extrabold text-ink sm:text-xl">
              {missingHeading}
            </h2>
            {missingSummary.missingItems.length > 0 ? (
              <span className="inline-flex items-center rounded-nb border-2 border-ink bg-orange px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                {m.results.missingCountBadge.replace(
                  '{count}',
                  String(missingSummary.missingItems.length),
                )}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-nb border-2 border-ink bg-green px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                <span aria-hidden="true">✓</span>
                <span>{m.results.readyBadge}</span>
              </span>
            )}
          </div>

          {missingSummary.missingItems.length > 0 && (
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
              {missingSummary.missingItems.map((item) => (
                <li
                  key={item.id}
                  data-missing-item={item.id}
                  data-missing-role={item.role}
                >
                  <span
                    className={[
                      'inline-flex flex-wrap items-center gap-1.5 rounded-nb border-2 border-ink px-3 py-1.5 text-sm leading-snug font-bold text-ink',
                      item.role === 'main' ? 'bg-yellow' : 'bg-white',
                    ].join(' ')}
                  >
                    <span aria-hidden="true">✕</span>
                    <span className="break-words">{item.name}</span>
                    <span className="rounded-nb border-2 border-black bg-paper px-1.5 py-0.5 font-mono text-xs leading-none font-bold">
                      {item.role === 'main' ? m.recipe.roleMain : m.recipe.roleSecondary}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {missingSummary.availableItems.length > 0 && (
            <p className="m-0 text-sm leading-normal text-ink">
              <span aria-hidden="true" className="font-bold">
                ✓{' '}
              </span>
              {m.recipe.availableInKitchen.replace(
                '{names}',
                missingSummary.availableItems.map((item) => item.name).join(' · '),
              )}
            </p>
          )}

          <p className="m-0 text-sm leading-normal text-ink-muted">{m.recipe.missingRuleNote}</p>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="lg:col-span-6">
          <IngredientTable
            locale={locale}
            contentLocale={contentLocale}
            m={m}
            ingredients={recipe.ingredients}
            missingIdSet={missingSummary ? missingSummary.missingIdSet : null}
          />
        </div>

        <div className="flex flex-col gap-5 lg:col-span-6">
          <StepList
            locale={locale}
            contentLocale={contentLocale}
            m={m}
            steps={recipe.steps}
          />
          <SourceNote
            locale={locale}
            contentLocale={contentLocale}
            m={m}
            source={recipe.source}
          />
        </div>
      </div>

      <div lang={locale} className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap">
        <Link href={resultsHref} className={`${primaryLinkClass} w-full sm:w-auto`}>
          {m.recipe.findOtherRecipes}
        </Link>
        <EditKitchenLink
          locale={locale}
          kitchen={effectiveKitchen}
          hasUrlKitchen={parsedSearch.hasUrlKitchen}
          label={m.results.editKitchen}
          preserveExplicitEmpty={effectiveExplicitEmpty}
          cuisineId={effectiveCuisineId}
          query={parsedSearch.query || null}
          useKitchen={parsedSearch.query.length > 0 ? true : false}
          className="w-full sm:w-auto"
        />
      </div>
    </article>
  );
}
