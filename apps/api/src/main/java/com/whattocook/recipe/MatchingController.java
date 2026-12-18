package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_CUISINE;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import jakarta.validation.Valid;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/public")
public class MatchingController {

    public record MatchRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String q,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> available,
            @JsonDeserialize(using = StrictJson.StrictString.class) String cuisineId,
            @JsonDeserialize(using = StrictJson.StrictInteger.class) Integer limit) {

        public MatchRequest(List<String> available, String cuisineId, Integer limit) {
            this(null, available, cuisineId, limit);
        }

        public MatchRequest {
            available = available == null ? null : Collections.unmodifiableList(new ArrayList<>(available));
        }
    }

    public record MatchedRecipeDto(
            String id,
            String title,
            String language,
            RefDto cuisine,
            Integer group,
            String groupLabel,
            List<RefDto> missingMain,
            List<RefDto> missingSecondary,
            Integer missingTotal) {}

    public record MatchResponse(List<MatchedRecipeDto> results, List<String> ignoredIds, boolean quantityNotice) {}

    private static final String INVALID_LIMIT = "INVALID_LIMIT";

    private final RecipeMatchService matchService;
    private final int maxSelectedIngredients;
    private final int maxResults;
    private final int maxQueryLength;

    public MatchingController(RecipeMatchService matchService, int maxSelectedIngredients, int maxResults) {
        this(matchService, maxSelectedIngredients, maxResults, RecipeValidator.MAX_TITLE_LENGTH);
    }

    @Autowired
    public MatchingController(
            RecipeMatchService matchService,
            @Value("${whattocook.matching.max-selected-ingredients:100}") int maxSelectedIngredients,
            @Value("${whattocook.matching.max-results:50}") int maxResults,
            @Value("${whattocook.matching.max-query-length:200}") int maxQueryLength) {
        if (maxSelectedIngredients <= 0 || maxResults <= 0 || maxQueryLength <= 0) {
            throw new IllegalArgumentException("Invalid whattocook.matching configuration");
        }
        this.matchService = matchService;
        this.maxSelectedIngredients = maxSelectedIngredients;
        this.maxResults = maxResults;
        this.maxQueryLength = maxQueryLength;
    }

    @PostMapping("/recipes/match")
    public MatchResponse matchRecipes(@Valid @RequestBody MatchRequest request) {
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        List<FieldError> errors = new ArrayList<>();

        String rawQ = request.q();
        String query = null;
        if (rawQ != null) {
            if (!NameNormalizer.hasText(rawQ)) {
                errors.add(new FieldError("q", REQUIRED, "Từ khóa tìm món không được để trống"));
            } else if (rawQ.codePointCount(0, rawQ.length()) > maxQueryLength) {
                errors.add(new FieldError(
                        "q", TOO_LONG, "Từ khóa tìm món vượt quá " + maxQueryLength + " ký tự"));
            } else {
                query = rawQ;
            }
        }

        List<String> available = request.available();
        if (available == null) {
            if (rawQ == null) {
                errors.add(new FieldError("available", REQUIRED, "Danh sách nguyên liệu không được để trống"));
            }
        } else if (available.size() > maxSelectedIngredients) {
            errors.add(new FieldError(
                    "available",
                    LIMIT_EXCEEDED,
                    "Số nguyên liệu đã chọn không được vượt quá " + maxSelectedIngredients));
        } else {
            for (int i = 0; i < available.size(); i++) {
                String id = available.get(i);
                if (!NameNormalizer.hasText(id)) {
                    errors.add(new FieldError("available[" + i + "]", REQUIRED, "ID nguyên liệu không được để trống"));
                } else if (id.codePointCount(0, id.length()) > RecipeValidator.MAX_ID_LENGTH) {
                    errors.add(new FieldError(
                            "available[" + i + "]",
                            TOO_LONG,
                            "ID nguyên liệu vượt quá " + RecipeValidator.MAX_ID_LENGTH + " ký tự"));
                }
            }
        }

        String cuisineId = request.cuisineId();
        if (cuisineId != null) {
            if (!NameNormalizer.hasText(cuisineId)) {
                errors.add(new FieldError("cuisineId", UNKNOWN_CUISINE, "Nhóm ẩm thực không tồn tại"));
            } else if (cuisineId.codePointCount(0, cuisineId.length()) > RecipeValidator.MAX_ID_LENGTH) {
                errors.add(new FieldError(
                        "cuisineId",
                        TOO_LONG,
                        "ID nhóm ẩm thực vượt quá " + RecipeValidator.MAX_ID_LENGTH + " ký tự"));
            }
        }

        int effectiveLimit = maxResults;
        if (request.limit() != null) {
            int rawLimit = request.limit();
            if (rawLimit <= 0) {
                errors.add(new FieldError("limit", INVALID_LIMIT, "limit phải là số nguyên dương"));
            } else if (rawLimit > maxResults) {
                errors.add(new FieldError("limit", LIMIT_EXCEEDED, "limit không được vượt quá " + maxResults));
            } else {
                effectiveLimit = rawLimit;
            }
        }

        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        if (query == null) {
            return matchService.match(available, cuisineId, effectiveLimit);
        }
        if (available == null) {
            return matchService.searchByName(query, cuisineId, effectiveLimit);
        }
        return matchService.matchByNameAndKitchen(query, available, cuisineId, effectiveLimit);
    }

    static ErrorResponseException validationFailed(List<FieldError> errors) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.copyOf(errors));
        return new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
    }
}
