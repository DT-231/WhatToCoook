package com.whattocook.review;

import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminDto;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminListResponse;
import com.whattocook.recipe.RecipeAdminService;
import com.whattocook.recipe.RecipeValidator;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

/** Hàng chờ duyệt và quyết định PO (T17). */
@RestController
@RequestMapping("/api/admin")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class ReviewController {

    public record ReviewDecisionRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String decision,
            @JsonDeserialize(using = StrictJson.StrictString.class) String reason,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {}

    private final RecipeAdminService recipeAdminService;

    public ReviewController(RecipeAdminService recipeAdminService) {
        this.recipeAdminService = recipeAdminService;
    }

    @GetMapping("/review-queue")
    public ResponseEntity<RecipeAdminListResponse> listReviewQueue(WebRequest request) {
        List<FieldError> errors = new ArrayList<>();
        String cuisineId = AdminQuerySupport.parseOptionalString(
                request.getParameterValues("cuisineId"), "cuisineId", RecipeValidator.MAX_ID_LENGTH, false, errors);
        String q = AdminQuerySupport.parseOptionalString(
                request.getParameterValues("q"), "q", RecipeValidator.MAX_TITLE_LENGTH, true, errors);
        int page = AdminQuerySupport.parsePage(request.getParameterValues("page"), errors);
        int size = AdminQuerySupport.parseSize(request.getParameterValues("size"), errors);
        AdminQuerySupport.checkPageOffsetBounds(page, size, errors);

        if (!errors.isEmpty()) {
            throw AdminQuerySupport.validationFailed(errors);
        }

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(recipeAdminService.listReviewQueue(cuisineId, q, page, size));
    }

    @PostMapping("/recipes/{id}/decision")
    public ResponseEntity<RecipeAdminDto> decideRecipe(
            @PathVariable("id") String id,
            @RequestBody ReviewDecisionRequest body,
            Authentication authentication) {
        if (body == null) {
            throw AdminQuerySupport.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        RecipeAdminDto updated = recipeAdminService.decideRecipe(
                AdminQuerySupport.actorName(authentication), id, body.decision(), body.version(), body.reason());
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(updated);
    }
}
