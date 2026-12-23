package com.whattocook.recipe;

import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.recipe.RecipePublicController.IngredientLineDto;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import com.whattocook.recipe.RecipePublicController.RecipeIdDto;
import com.whattocook.recipe.RecipePublicController.SourceDto;
import com.whattocook.recipe.RecipePublicController.StepDto;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicRecipeHeaderRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RecipePublicService {

    private final RecipeRepository recipes;

    public RecipePublicService(RecipeRepository recipes) {
        this.recipes = recipes;
    }

    // shortcut: returns all approved recipe IDs in one response for T21 sitemap (MVP 20-50 recipes), add pagination/sitemap-index when approved recipes > 5000
    @Transactional(readOnly = true)
    public List<RecipeIdDto> getApprovedIds() {
        return recipes.findApprovedIds(RecipeStatus.APPROVED).stream()
                .map(row -> new RecipeIdDto(row.getId()))
                .toList();
    }

    public static boolean isLookupCandidate(String id) {
        return NameNormalizer.hasText(id)
                && id.indexOf('\0') < 0
                && id.codePointCount(0, id.length()) <= RecipeValidator.MAX_ID_LENGTH;
    }

    // Giữ cùng một MVCC snapshot xuyên 3 câu SELECT header/ingredients/steps khi PO đồng thời sửa/rút/xóa món.
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RecipeDetailDto getApprovedRecipe(String id) {
        if (!isLookupCandidate(id)) {
            throw RecipePublicController.recipeNotFound();
        }

        PublicRecipeHeaderRow header = recipes
                .findPublicHeaderByIdAndStatus(id, RecipeStatus.APPROVED)
                .orElseThrow(RecipePublicController::recipeNotFound);

        List<PublicIngredientLineRow> ingredientRows =
                recipes.findPublicIngredientsByRecipeIdAndStatus(id, RecipeStatus.APPROVED);
        List<PublicStepRow> stepRows =
                recipes.findPublicStepsByRecipeIdAndStatus(id, RecipeStatus.APPROVED.dbValue());

        return toDetailDto(header, ingredientRows, stepRows);
    }

    public static RecipeDetailDto toDetailDto(
            PublicRecipeHeaderRow header,
            List<PublicIngredientLineRow> ingredientRows,
            List<PublicStepRow> stepRows) {
        List<IngredientLineDto> ingredients = ingredientRows.stream()
                .sorted(Comparator.comparingInt(PublicIngredientLineRow::getPosition))
                .map(row -> new IngredientLineDto(
                        row.getPosition(),
                        new RefDto(
                                row.getIngredientId(),
                                new Name(row.getIngredientNameVi(), row.getIngredientNameEn())),
                        row.getAmountText(),
                        row.getUnitId() == null
                                ? null
                                : new RefDto(row.getUnitId(), new Name(row.getUnitNameVi(), row.getUnitNameEn())),
                        row.getRole(),
                        Boolean.TRUE.equals(row.getOptional())))
                .toList();

        List<StepDto> steps = stepRows.stream()
                .sorted(Comparator.comparingInt(PublicStepRow::getPosition))
                .map(row -> new StepDto(row.getPosition(), row.getContent()))
                .toList();

        SourceDto source = (header.getSourceTitle() == null
                        && header.getSourceUrl() == null
                        && header.getSourceAccessedOn() == null)
                ? null
                : new SourceDto(header.getSourceTitle(), header.getSourceUrl(), header.getSourceAccessedOn());

        return new RecipeDetailDto(
                header.getId(),
                header.getTitle(),
                header.getLanguage(),
                header.getServings(),
                new RefDto(header.getCuisineId(), new Name(header.getCuisineNameVi(), header.getCuisineNameEn())),
                ingredients,
                steps,
                source,
                header.getUpdatedAt());
    }
}
