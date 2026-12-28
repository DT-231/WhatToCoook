package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_LANGUAGE;
import static com.whattocook.common.validation.ValidationResult.INVALID_QUANTITY;
import static com.whattocook.common.validation.ValidationResult.INVALID_ROLE;
import static com.whattocook.common.validation.ValidationResult.INVALID_SERVINGS;
import static com.whattocook.common.validation.ValidationResult.INVALID_SOURCE_URL;
import static com.whattocook.common.validation.ValidationResult.INVALID_STATUS;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_CUISINE;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_INGREDIENT;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_UNIT;
import static com.whattocook.common.validation.ValidationResult.UNRESOLVED_REVIEW;

import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeDraft.SourceDraft;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Kiểm công thức dùng chung cho import JSON (T05) và admin CRUD/duyệt (T14/T17).
 * Import T05 giữ nguyên hợp đồng 3 trạng thái {@code draft}, {@code approved}, {@code withdrawn};
 * admin T17 mở rộng thêm {@code pending_review} và {@code rejected}.
 */
@Component
public class RecipeValidator {

    public static final int MAX_ID_LENGTH = 64;
    public static final int MAX_TITLE_LENGTH = 200;
    public static final int MAX_SOURCE_TITLE_LENGTH = 300;
    public static final int MAX_SOURCE_URL_LENGTH = 1000;
    public static final int MAX_AMOUNT_TEXT_LENGTH = 100;
    public static final Pattern SLUG_PATTERN = Pattern.compile("^[a-z0-9-]{3,64}$");

    // OPEN: Q04 — giới hạn mặc định số dòng nguyên liệu và bước thực hiện
    public static final int DEFAULT_MAX_INGREDIENTS = 50;
    public static final int DEFAULT_MAX_STEPS = 30;

    private static final Set<String> VALID_LANGUAGES = Set.of("vi", "en");
    private static final Set<String> VALID_IMPORT_STATUSES = Set.of("draft", "approved", "withdrawn");
    private static final Set<String> VALID_ADMIN_STATUSES =
            Set.of("draft", "pending_review", "approved", "rejected", "withdrawn");
    private static final Set<String> VALID_COMMUNITY_STATUSES = Set.of("approved");
    private static final Set<String> VALID_ROLES = Set.of("main", "secondary");
    private static final Pattern NUMERIC_AMOUNT = Pattern.compile("^[+-]?\\d+(?:\\.\\d+)?$");

    private final int maxIngredients;
    private final int maxSteps;

    public RecipeValidator() {
        this(DEFAULT_MAX_INGREDIENTS, DEFAULT_MAX_STEPS);
    }

    @Autowired
    public RecipeValidator(
            @Value("${whattocook.limits.max-ingredients:50}") int maxIngredients,
            @Value("${whattocook.limits.max-steps:30}") int maxSteps) {
        if (maxIngredients <= 0 || maxSteps <= 0) {
            throw new IllegalArgumentException("maxIngredients and maxSteps must be > 0");
        }
        this.maxIngredients = maxIngredients;
        this.maxSteps = maxSteps;
    }

    public ValidationResult validate(RecipeDraft recipe, CatalogLookup catalog) {
        return validateWithStatuses(recipe, catalog, VALID_IMPORT_STATUSES, true);
    }

    public ValidationResult validateForAdmin(RecipeDraft recipe, CatalogLookup catalog) {
        return validateWithStatuses(recipe, catalog, VALID_ADMIN_STATUSES, true);
    }

    public ValidationResult validateForCommunity(RecipeDraft recipe, CatalogLookup catalog) {
        return validateWithStatuses(recipe, catalog, VALID_COMMUNITY_STATUSES, false);
    }

    private ValidationResult validateWithStatuses(
            RecipeDraft recipe, CatalogLookup catalog, Set<String> allowedStatuses, boolean sourceRequired) {
        Objects.requireNonNull(catalog, "catalog");
        if (recipe == null) {
            return new ValidationResult(List.of(new Violation("", REQUIRED, "Công thức không được để trống")));
        }
        List<Violation> errors = new ArrayList<>();
        validateRecipe(recipe, "", null, catalog, allowedStatuses, sourceRequired, errors);
        return new ValidationResult(errors);
    }

    public ValidationResult validateAll(List<RecipeDraft> recipes, CatalogLookup catalog) {
        Objects.requireNonNull(catalog, "catalog");
        if (recipes == null || recipes.isEmpty()) {
            return new ValidationResult(
                    List.of(new Violation("recipes", REQUIRED, "Danh sách công thức không được để trống")));
        }
        List<Violation> errors = new ArrayList<>();
        Set<String> seenIds = new HashSet<>();
        for (int i = 0; i < recipes.size(); i++) {
            RecipeDraft recipe = recipes.get(i);
            String prefix = "recipes[" + i + "]";
            if (recipe == null) {
                errors.add(new Violation(prefix, REQUIRED, "Công thức không được để trống"));
                continue;
            }
            validateRecipe(recipe, prefix + ".", seenIds, catalog, VALID_IMPORT_STATUSES, true, errors);
        }
        return new ValidationResult(errors);
    }

    private void validateRecipe(
            RecipeDraft recipe,
            String prefix,
            Set<String> seenIds,
            CatalogLookup catalog,
            Set<String> allowedStatuses,
            boolean sourceRequired,
            List<Violation> errors) {
        if (!NameNormalizer.hasText(recipe.id())) {
            errors.add(new Violation(prefix + "id", REQUIRED, "ID công thức không được để trống"));
        } else {
            if (codePointLength(recipe.id()) > MAX_ID_LENGTH) {
                errors.add(new Violation(prefix + "id", TOO_LONG, "ID công thức vượt quá " + MAX_ID_LENGTH + " ký tự"));
            }
            if (seenIds != null && !seenIds.add(recipe.id())) {
                errors.add(new Violation(prefix + "id", DUPLICATE_ID, "ID công thức bị trùng: " + recipe.id()));
            }
        }

        if (!NameNormalizer.hasText(recipe.title())) {
            errors.add(new Violation(prefix + "title", REQUIRED, "Tên món không được để trống"));
        } else if (codePointLength(recipe.title()) > MAX_TITLE_LENGTH) {
            errors.add(new Violation(prefix + "title", TOO_LONG, "Tên món vượt quá " + MAX_TITLE_LENGTH + " ký tự"));
        }

        if (recipe.language() == null || !VALID_LANGUAGES.contains(recipe.language())) {
            errors.add(new Violation(prefix + "language", INVALID_LANGUAGE, "Ngôn ngữ phải là 'vi' hoặc 'en'"));
        }

        if (!NameNormalizer.hasText(recipe.cuisineId()) || !catalog.hasCuisine(recipe.cuisineId())) {
            errors.add(new Violation(prefix + "cuisineId", UNKNOWN_CUISINE, "Nhóm ẩm thực không tồn tại"));
        }

        if (recipe.servings() == null || recipe.servings() <= 0) {
            errors.add(new Violation(prefix + "servings", INVALID_SERVINGS, "Khẩu phần phải là số nguyên dương"));
        }

        if (recipe.status() == null || !allowedStatuses.contains(recipe.status())) {
            errors.add(new Violation(
                    prefix + "status",
                    INVALID_STATUS,
                    allowedStatuses.size() == 3
                            ? "Trạng thái phải thuộc draft, approved hoặc withdrawn"
                            : "Trạng thái phải thuộc draft, pending_review, approved, rejected hoặc withdrawn"));
        }

        if (sourceRequired || recipe.source() != null) {
            validateSource(recipe.source(), prefix + "source", errors);
        }
        validateReviewNotes(recipe.reviewNotes(), recipe.status(), prefix + "reviewNotes", errors);
        validateSteps(recipe.steps(), prefix + "steps", errors);
        validateIngredients(recipe.ingredients(), prefix + "ingredients", catalog, errors);
    }

    private static void validateSource(SourceDraft source, String path, List<Violation> errors) {
        if (source == null) {
            errors.add(new Violation(path, REQUIRED, "Thiếu thông tin nguồn công thức"));
            return;
        }
        if (!NameNormalizer.hasText(source.title())) {
            errors.add(new Violation(path + ".title", REQUIRED, "Tên nguồn không được để trống"));
        } else if (codePointLength(source.title()) > MAX_SOURCE_TITLE_LENGTH) {
            errors.add(new Violation(
                    path + ".title", TOO_LONG, "Tên nguồn vượt quá " + MAX_SOURCE_TITLE_LENGTH + " ký tự"));
        }

        String url = source.url();
        if (url != null && codePointLength(url) > MAX_SOURCE_URL_LENGTH) {
            errors.add(
                    new Violation(path + ".url", TOO_LONG, "URL nguồn vượt quá " + MAX_SOURCE_URL_LENGTH + " ký tự"));
        }
        if (!isValidHttpsUrl(url)) {
            errors.add(new Violation(path + ".url", INVALID_SOURCE_URL, "URL nguồn phải hợp lệ và dùng giao thức https"));
        }
    }

    private static void validateReviewNotes(
            List<String> reviewNotes, String status, String path, List<Violation> errors) {
        if (reviewNotes == null) {
            errors.add(new Violation(path, REQUIRED, "Danh sách reviewNotes không được null"));
            return;
        }
        for (int i = 0; i < reviewNotes.size(); i++) {
            if (!NameNormalizer.hasText(reviewNotes.get(i))) {
                errors.add(new Violation(path + "[" + i + "]", REQUIRED, "Ghi chú duyệt không được để trống"));
            }
        }
        if ("approved".equals(status) && !reviewNotes.isEmpty()) {
            errors.add(new Violation(path, UNRESOLVED_REVIEW, "Món approved không được còn reviewNotes chưa giải quyết"));
        }
    }

    private void validateSteps(List<String> steps, String path, List<Violation> errors) {
        if (steps == null || steps.isEmpty()) {
            errors.add(new Violation(path, REQUIRED, "Công thức phải có ít nhất 1 bước"));
            return;
        }
        if (steps.size() > maxSteps) {
            errors.add(new Violation(path, LIMIT_EXCEEDED, "Số bước vượt quá giới hạn " + maxSteps));
        }
        for (int i = 0; i < steps.size(); i++) {
            if (!NameNormalizer.hasText(steps.get(i))) {
                errors.add(new Violation(path + "[" + i + "]", REQUIRED, "Bước thực hiện không được để trống"));
            }
        }
    }

    private void validateIngredients(
            List<IngredientLineDraft> ingredients, String path, CatalogLookup catalog, List<Violation> errors) {
        if (ingredients == null || ingredients.isEmpty()) {
            errors.add(new Violation(path, REQUIRED, "Công thức phải có ít nhất 1 dòng nguyên liệu"));
            return;
        }
        if (ingredients.size() > maxIngredients) {
            errors.add(new Violation(path, LIMIT_EXCEEDED, "Số dòng nguyên liệu vượt quá giới hạn " + maxIngredients));
        }
        for (int i = 0; i < ingredients.size(); i++) {
            String linePath = path + "[" + i + "]";
            IngredientLineDraft line = ingredients.get(i);
            if (line == null) {
                errors.add(new Violation(linePath, REQUIRED, "Dòng nguyên liệu không được để trống"));
                continue;
            }
            if (!NameNormalizer.hasText(line.ingredientId()) || !catalog.hasIngredient(line.ingredientId())) {
                errors.add(new Violation(linePath + ".ingredientId", UNKNOWN_INGREDIENT, "Nguyên liệu không tồn tại"));
            }
            validateUnitId(line.unitId(), linePath + ".unitId", catalog, errors);
            if (line.role() == null || !VALID_ROLES.contains(line.role())) {
                errors.add(new Violation(linePath + ".role", INVALID_ROLE, "Vai trò nguyên liệu phải là main hoặc secondary"));
            }
            if (line.optional() == null) {
                errors.add(new Violation(linePath + ".optional", REQUIRED, "Thiếu cờ optional"));
            }
            validateAmountText(line.amountText(), linePath + ".amountText", errors);
        }
    }

    public static void validateUnitId(
            String unitId, String path, CatalogLookup catalog, List<Violation> errors) {
        if (unitId != null && (!NameNormalizer.hasText(unitId) || !catalog.hasUnit(unitId))) {
            errors.add(new Violation(path, UNKNOWN_UNIT, "Đơn vị không tồn tại"));
        }
    }

    public static void validateAmountText(String amountText, String path, List<Violation> errors) {
        if (!NameNormalizer.hasText(amountText)) {
            errors.add(new Violation(path, REQUIRED, "Định lượng không được để trống"));
            return;
        }
        if (codePointLength(amountText) > MAX_AMOUNT_TEXT_LENGTH) {
            errors.add(
                    new Violation(path, TOO_LONG, "Định lượng vượt quá " + MAX_AMOUNT_TEXT_LENGTH + " ký tự"));
        }
        if (NUMERIC_AMOUNT.matcher(amountText).matches()
                && new BigDecimal(amountText).compareTo(BigDecimal.ZERO) <= 0) {
            errors.add(new Violation(path, INVALID_QUANTITY, "Định lượng dạng số phải lớn hơn 0"));
        }
    }

    // PO chốt Spring WHATWG + HTTPS không fetch; từ chối emoji host (Unicode/%-UTF-8; dùng punycode) và IDN nhãn rỗng
    public static boolean isValidHttpsUrl(String url) {
        if (url == null) {
            return false;
        }
        try {
            UriComponents parts = UriComponentsBuilder.fromUriString(url, UriComponentsBuilder.ParserType.WHAT_WG)
                    .build();
            parts.getPort(); // reject unexpanded URI template ports like :{port}
            return "https".equalsIgnoreCase(parts.getScheme())
                    && parts.getHost() != null
                    && !parts.getHost().isEmpty();
        } catch (IllegalArgumentException | IllegalStateException ex) {
            return false;
        }
    }

    public static boolean isValidSlug(String id) {
        return id != null && SLUG_PATTERN.matcher(id).matches();
    }

    private static int codePointLength(String value) {
        return value.codePointCount(0, value.length());
    }
}
