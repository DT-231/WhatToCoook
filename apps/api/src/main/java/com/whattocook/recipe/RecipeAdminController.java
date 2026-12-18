package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.INVALID_STATUS;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import com.whattocook.recipe.RecipePublicController.IngredientLineDto;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import com.whattocook.recipe.RecipePublicController.SourceDto;
import com.whattocook.recipe.RecipePublicController.StepDto;
import java.net.URI;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

@RestController
@RequestMapping("/api/admin/recipes")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class RecipeAdminController {

    private static final Pattern SIGNED_ASCII_INTEGER = Pattern.compile("^[+-]?\\d+$");
    private static final Set<String> VALID_STATUS_FILTERS = Set.of("draft", "approved", "withdrawn");

    public record RecipeAdminListItemDto(
            String id, String title, String status, RefDto cuisine, Instant updatedAt, long version) {}

    public record RecipeAdminListResponse(List<RecipeAdminListItemDto> items, long total) {
        public RecipeAdminListResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    public record RecipeAdminDto(
            String id,
            String title,
            String language,
            int servings,
            String status,
            RefDto cuisine,
            List<IngredientLineDto> ingredients,
            List<StepDto> steps,
            SourceDto source,
            List<String> reviewNotes,
            long version,
            Instant updatedAt) {

        public RecipeAdminDto {
            ingredients = ingredients == null ? List.of() : List.copyOf(ingredients);
            steps = steps == null ? List.of() : List.copyOf(steps);
            reviewNotes = reviewNotes == null ? List.of() : List.copyOf(reviewNotes);
        }
    }

    public record SourceInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String url,
            @JsonDeserialize(using = StrictJson.StrictLocalDate.class) LocalDate accessedOn) {}

    public record IngredientLineInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String ingredientId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String amountText,
            @JsonDeserialize(using = StrictJson.StrictString.class) String unitId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String role,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean optional) {}

    public record RecipeAdminRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String id,
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String language,
            @JsonDeserialize(using = StrictJson.StrictString.class) String cuisineId,
            @JsonDeserialize(using = StrictJson.StrictInteger.class) Integer servings,
            SourceInput source,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> reviewNotes,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            List<IngredientLineInput> ingredients,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> steps,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {

        public RecipeAdminRequest {
            reviewNotes = reviewNotes == null ? null : Collections.unmodifiableList(new ArrayList<>(reviewNotes));
            ingredients = ingredients == null ? null : Collections.unmodifiableList(new ArrayList<>(ingredients));
            steps = steps == null ? null : Collections.unmodifiableList(new ArrayList<>(steps));
        }
    }

    public record RecipeStatusRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String to,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version,
            @JsonDeserialize(using = StrictJson.StrictString.class) String reason) {}

    private final RecipeAdminService recipeAdminService;

    public RecipeAdminController(RecipeAdminService recipeAdminService) {
        this.recipeAdminService = recipeAdminService;
    }

    @GetMapping
    public ResponseEntity<RecipeAdminListResponse> listRecipes(WebRequest request) {
        List<FieldError> errors = new ArrayList<>();

        String status = parseStatusFilter(request.getParameterValues("status"), errors);
        String cuisineId = parseCuisineFilter(request.getParameterValues("cuisineId"), errors);
        String q = parseQueryFilter(request.getParameterValues("q"), errors);
        int page = parsePage(request.getParameterValues("page"), errors);
        int size = parseSize(request.getParameterValues("size"), errors);
        if (errors.stream().noneMatch(e -> "page".equals(e.field()) || "size".equals(e.field()))
                && (long) page * (long) size > Integer.MAX_VALUE) {
            errors.add(new FieldError(
                    "page", LIMIT_EXCEEDED, "page * size không được vượt quá " + Integer.MAX_VALUE));
        }

        if (!errors.isEmpty()) {
            throw RecipeAdminService.validationFailed(errors);
        }

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(recipeAdminService.listRecipes(status, cuisineId, q, page, size));
    }

    @GetMapping("/{id}")
    public ResponseEntity<RecipeAdminDto> getRecipe(@PathVariable("id") String id) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(recipeAdminService.getRecipe(id));
    }

    @PostMapping
    public ResponseEntity<RecipeAdminDto> createRecipe(
            @RequestBody RecipeAdminRequest body, Authentication authentication) {
        RecipeAdminDto created = recipeAdminService.createRecipe(actorName(authentication), body);
        return ResponseEntity.created(URI.create("/api/admin/recipes/" + created.id()))
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(created);
    }

    @PutMapping("/{id}")
    public ResponseEntity<RecipeAdminDto> updateRecipe(
            @PathVariable("id") String id,
            @RequestBody RecipeAdminRequest body,
            Authentication authentication) {
        RecipeAdminDto updated = recipeAdminService.updateRecipe(actorName(authentication), id, body);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(updated);
    }

    @PostMapping("/{id}/status")
    public ResponseEntity<RecipeAdminDto> transitionStatus(
            @PathVariable("id") String id,
            @RequestBody RecipeStatusRequest body,
            Authentication authentication) {
        RecipeAdminDto updated = recipeAdminService.transitionStatus(actorName(authentication), id, body);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(updated);
    }

    @GetMapping("/{id}/preview")
    public ResponseEntity<RecipeDetailDto> previewRecipe(@PathVariable("id") String id) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE)
                .body(recipeAdminService.previewRecipe(id));
    }

    private static String actorName(Authentication authentication) {
        if (authentication == null || !NameNormalizer.hasText(authentication.getName())) {
            throw new IllegalStateException("Authenticated admin principal is required");
        }
        return authentication.getName();
    }

    private static String parseStatusFilter(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError("status", INVALID_PARAMETER, "Tham số status chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (!VALID_STATUS_FILTERS.contains(raw)) {
            errors.add(new FieldError(
                    "status", INVALID_STATUS, "Trạng thái phải thuộc draft, approved hoặc withdrawn"));
            return null;
        }
        return raw;
    }

    private static String parseCuisineFilter(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError("cuisineId", INVALID_PARAMETER, "Tham số cuisineId chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (!NameNormalizer.hasText(raw)) {
            errors.add(new FieldError("cuisineId", INVALID_PARAMETER, "cuisineId không hợp lệ"));
            return null;
        }
        if (raw.codePointCount(0, raw.length()) > RecipeValidator.MAX_ID_LENGTH) {
            errors.add(new FieldError(
                    "cuisineId", TOO_LONG, "cuisineId vượt quá " + RecipeValidator.MAX_ID_LENGTH + " ký tự"));
            return null;
        }
        return raw;
    }

    private static String parseQueryFilter(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError("q", INVALID_PARAMETER, "Tham số q chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (raw.codePointCount(0, raw.length()) > RecipeValidator.MAX_TITLE_LENGTH) {
            errors.add(new FieldError(
                    "q", TOO_LONG, "Từ khóa tìm kiếm vượt quá " + RecipeValidator.MAX_TITLE_LENGTH + " ký tự"));
            return null;
        }
        return NameNormalizer.hasText(raw) ? raw : null;
    }

    private static int parsePage(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return 0;
        }
        if (values.length > 1) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "Tham số page chỉ được truyền một lần"));
            return 0;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
            return 0;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed < 0) {
                errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
                return 0;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "page",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    "page không hợp lệ"));
            return 0;
        }
    }

    private static int parseSize(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return RecipeAdminService.DEFAULT_LIST_SIZE;
        }
        if (values.length > 1) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "Tham số size chỉ được truyền một lần"));
            return RecipeAdminService.DEFAULT_LIST_SIZE;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
            return RecipeAdminService.DEFAULT_LIST_SIZE;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
                return RecipeAdminService.DEFAULT_LIST_SIZE;
            }
            if (parsed > RecipeAdminService.MAX_LIST_SIZE) {
                errors.add(new FieldError(
                        "size", LIMIT_EXCEEDED, "size không được vượt quá " + RecipeAdminService.MAX_LIST_SIZE));
                return RecipeAdminService.DEFAULT_LIST_SIZE;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "size",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    raw.startsWith("-")
                            ? "size phải là số nguyên dương"
                            : "size không được vượt quá " + RecipeAdminService.MAX_LIST_SIZE));
            return RecipeAdminService.DEFAULT_LIST_SIZE;
        }
    }
}
