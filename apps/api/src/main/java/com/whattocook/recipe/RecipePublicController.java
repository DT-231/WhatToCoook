package com.whattocook.recipe;

import com.whattocook.catalog.CatalogController.RefDto;
import java.net.URI;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/public")
public class RecipePublicController {

    public record IngredientLineDto(
            int position, RefDto ingredient, String amountText, RefDto unit, String role, boolean optional) {}

    public record StepDto(int position, String content) {}

    public record SourceDto(String title, String url, LocalDate accessedOn) {}

    public record RecipeDetailDto(
            String id,
            String title,
            String language,
            int servings,
            RefDto cuisine,
            List<IngredientLineDto> ingredients,
            List<StepDto> steps,
            SourceDto source,
            Instant updatedAt) {

        public RecipeDetailDto {
            ingredients = List.copyOf(ingredients);
            steps = List.copyOf(steps);
        }
    }

    public record RecipeIdDto(String id) {}

    static final String NO_STORE = "no-store";
    // Cố định instance để 404 body đồng nhất tuyệt đối và không lặp lại id của món draft/withdrawn (SEC-43).
    private static final URI RECIPES_INSTANCE = URI.create("/api/public/recipes");

    private final RecipePublicService recipePublicService;

    public RecipePublicController(RecipePublicService recipePublicService) {
        this.recipePublicService = recipePublicService;
    }

    @GetMapping("/recipes/ids")
    public ResponseEntity<List<RecipeIdDto>> getApprovedRecipeIds() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, NO_STORE)
                .body(recipePublicService.getApprovedIds());
    }

    @GetMapping("/recipes/{id:(?!match$)[\\s\\S]+}")
    public ResponseEntity<RecipeDetailDto> getApprovedRecipeDetail(@PathVariable("id") String id) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, NO_STORE)
                .body(recipePublicService.getApprovedRecipe(id));
    }

    static ErrorResponseException recipeNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Không tìm thấy công thức");
        pd.setInstance(RECIPES_INSTANCE);
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, NO_STORE);
        return ex;
    }
}
