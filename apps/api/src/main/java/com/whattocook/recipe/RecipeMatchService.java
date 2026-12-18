package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.UNKNOWN_CUISINE;

import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.Cuisine;
import com.whattocook.catalog.Ingredient;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.recipe.MatchingController.MatchResponse;
import com.whattocook.recipe.MatchingController.MatchedRecipeDto;
import com.whattocook.recipe.MatchingService.Candidate;
import com.whattocook.recipe.MatchingService.Match;
import com.whattocook.recipe.MatchingService.TitleCandidate;
import com.whattocook.recipe.RecipeRepository.PublicRecipeSummaryRow;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecipeMatchService {

    private final RecipeRepository recipes;
    private final CuisineRepository cuisines;
    private final IngredientRepository ingredients;
    private final boolean optionalCountsAsMissing;

    public RecipeMatchService(
            RecipeRepository recipes,
            CuisineRepository cuisines,
            IngredientRepository ingredients,
            @Value("${whattocook.matching.optional-counts-as-missing:false}") boolean optionalCountsAsMissing) {
        this.recipes = recipes;
        this.cuisines = cuisines;
        this.ingredients = ingredients;
        this.optionalCountsAsMissing = optionalCountsAsMissing;
    }

    // shortcut: batch-loads approved recipe summaries (or by cuisine) to rank by normalized title in memory, move pre-filtering to indexed SQL column when approved recipes > 1000
    @Transactional(readOnly = true)
    public MatchResponse searchByName(String query, String cuisineId, int limit) {
        if (cuisineId != null) {
            requireCuisine(cuisineId);
        }

        List<PublicRecipeSummaryRow> rows = (cuisineId == null)
                ? recipes.findPublicSummariesByStatus(RecipeStatus.APPROVED)
                : recipes.findPublicSummariesByStatusAndCuisineId(RecipeStatus.APPROVED, cuisineId);

        List<TitleCandidate> candidates = new ArrayList<>(rows.size());
        Map<String, PublicRecipeSummaryRow> rowsById = new HashMap<>(rows.size());
        for (PublicRecipeSummaryRow row : rows) {
            candidates.add(new TitleCandidate(row.getId(), row.getTitle()));
            rowsById.put(row.getId(), row);
        }

        List<String> rankedIds = MatchingService.rankByName(candidates, query, limit);
        List<MatchedRecipeDto> results = new ArrayList<>(rankedIds.size());
        for (String id : rankedIds) {
            PublicRecipeSummaryRow row = Objects.requireNonNull(rowsById.get(id));
            RefDto cuisineDto = new RefDto(
                    row.getCuisineId(), new Name(row.getCuisineNameVi(), row.getCuisineNameEn()));
            results.add(new MatchedRecipeDto(
                    row.getId(),
                    row.getTitle(),
                    row.getLanguage(),
                    cuisineDto,
                    null,
                    null,
                    List.of(),
                    List.of(),
                    null));
        }

        return new MatchResponse(List.copyOf(results), List.of(), false);
    }

    // shortcut: batch-loads approved recipes (or by cuisine) to rank in memory, move pre-filtering to SQL when approved recipes > 1000
    @Transactional(readOnly = true)
    public MatchResponse match(List<String> available, String cuisineId, int limit) {
        return matchWithKitchen(null, available, cuisineId, limit);
    }

    @Transactional(readOnly = true)
    public MatchResponse matchByNameAndKitchen(
            String query, List<String> available, String cuisineId, int limit) {
        return matchWithKitchen(Objects.requireNonNull(query, "query"), available, cuisineId, limit);
    }

    private Cuisine requireCuisine(String cuisineId) {
        return cuisines.findById(cuisineId)
                .orElseThrow(() -> MatchingController.validationFailed(List.of(
                        new FieldError("cuisineId", UNKNOWN_CUISINE, "Nhóm ẩm thực không tồn tại"))));
    }

    private MatchResponse matchWithKitchen(
            String queryOrNull, List<String> available, String cuisineId, int limit) {
        Cuisine filteredCuisine = (cuisineId == null) ? null : requireCuisine(cuisineId);

        List<Recipe> approved = (cuisineId == null)
                ? recipes.findAllByStatusWithIngredients(RecipeStatus.APPROVED)
                : recipes.findAllByStatusAndCuisineIdWithIngredients(RecipeStatus.APPROVED, cuisineId);

        Set<String> distinctAvailable = new LinkedHashSet<>(available);
        List<Candidate> candidates = new ArrayList<>(approved.size());
        Map<String, Recipe> recipesById = new HashMap<>(approved.size());
        for (Recipe r : approved) {
            candidates.add(new Candidate(r.getId(), r.getTitle(), r.getIngredients()));
            recipesById.put(r.getId(), r);
        }

        List<Match> matches = (queryOrNull == null)
                ? MatchingService.rank(candidates, distinctAvailable, limit, optionalCountsAsMissing)
                : MatchingService.rankByNameAndKitchen(
                        candidates, queryOrNull, distinctAvailable, limit, optionalCountsAsMissing);

        Map<String, RefDto> cuisinesById;
        if (filteredCuisine != null) {
            cuisinesById = Map.of(
                    filteredCuisine.getId(),
                    new RefDto(
                            filteredCuisine.getId(),
                            new Name(filteredCuisine.getNameVi(), filteredCuisine.getNameEn())));
        } else if (matches.isEmpty()) {
            cuisinesById = Map.of();
        } else {
            Set<String> neededCuisineIds = new HashSet<>();
            for (Match m : matches) {
                neededCuisineIds.add(recipesById.get(m.recipeId()).getCuisineId());
            }
            Map<String, RefDto> map = new HashMap<>(neededCuisineIds.size());
            for (Cuisine c : cuisines.findAllById(neededCuisineIds)) {
                map.put(c.getId(), new RefDto(c.getId(), new Name(c.getNameVi(), c.getNameEn())));
            }
            cuisinesById = map;
        }

        Set<String> lookupIngredientIds = new HashSet<>(distinctAvailable);
        for (Match m : matches) {
            lookupIngredientIds.addAll(m.missingMain());
            lookupIngredientIds.addAll(m.missingSecondary());
        }

        Map<String, RefDto> ingredientsById;
        if (lookupIngredientIds.isEmpty()) {
            ingredientsById = Map.of();
        } else {
            Map<String, RefDto> map = new HashMap<>(lookupIngredientIds.size());
            for (Ingredient ing : ingredients.findAllById(lookupIngredientIds)) {
                map.put(ing.getId(), new RefDto(ing.getId(), new Name(ing.getNameVi(), ing.getNameEn())));
            }
            ingredientsById = map;
        }

        List<String> ignoredIds = new ArrayList<>();
        for (String id : distinctAvailable) {
            if (!ingredientsById.containsKey(id)) {
                ignoredIds.add(id);
            }
        }

        List<MatchedRecipeDto> results = new ArrayList<>(matches.size());
        for (Match m : matches) {
            Recipe r = recipesById.get(m.recipeId());
            List<RefDto> missingMain = m.missingMain().stream()
                    .map(id -> Objects.requireNonNull(ingredientsById.get(id), () -> "Missing ingredient " + id))
                    .toList();
            List<RefDto> missingSecondary = m.missingSecondary().stream()
                    .map(id -> Objects.requireNonNull(ingredientsById.get(id), () -> "Missing ingredient " + id))
                    .toList();
            RefDto cuisineDto = Objects.requireNonNull(
                    cuisinesById.get(r.getCuisineId()), () -> "Missing cuisine " + r.getCuisineId());
            results.add(new MatchedRecipeDto(
                    r.getId(),
                    r.getTitle(),
                    r.getLanguage(),
                    cuisineDto,
                    m.group(),
                    m.groupLabel(),
                    missingMain,
                    missingSecondary,
                    m.missingTotal()));
        }

        return new MatchResponse(List.copyOf(results), List.copyOf(ignoredIds), true);
    }
}
