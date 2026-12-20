package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.INVALID_STATUS;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.analytics.ViewAnalyticsService;
import com.whattocook.analytics.ViewAnalyticsService.RecipeViews7dSnapshot;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogRepositories.CatalogIdProjection;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.recipe.RecipeAdminController.IngredientLineInput;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminDto;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminListItemDto;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminListResponse;
import com.whattocook.recipe.RecipeAdminController.RecipeAdminRequest;
import com.whattocook.recipe.RecipeAdminController.RecipeStatusRequest;
import com.whattocook.recipe.RecipeAdminController.SourceInput;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeDraft.SourceDraft;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeHeaderRow;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipePublicController.IngredientLineDto;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import com.whattocook.recipe.RecipePublicController.SourceDto;
import com.whattocook.recipe.RecipePublicController.StepDto;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import jakarta.persistence.EntityManager;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.hibernate.StaleStateException;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

@Service
public class RecipeAdminService {

    static final int MAX_LIST_SIZE = 100;
    static final int DEFAULT_LIST_SIZE = 20;
    static final int MAX_REASON_LENGTH = 1000;

    private static final String ACTION_CREATE = "RECIPE_CREATE";
    private static final String ACTION_UPDATE = "RECIPE_UPDATE";
    private static final String ACTION_STATUS_CHANGE = "RECIPE_STATUS_CHANGE";
    private static final String ACTION_APPROVE = "RECIPE_APPROVE";
    private static final String ACTION_REJECT = "RECIPE_REJECT";
    private static final String TARGET_TYPE = "recipe";

    private final RecipeAdminRepository recipes;
    private final UnitRepository catalogIds;
    private final RecipeValidator recipeValidator;
    private final AuditService auditService;
    private final EntityManager entityManager;
    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final ViewAnalyticsService viewAnalyticsService;

    public RecipeAdminService(
            RecipeAdminRepository recipes,
            UnitRepository catalogIds,
            RecipeValidator recipeValidator,
            AuditService auditService,
            EntityManager entityManager,
            ObjectMapper objectMapper,
            Clock clock) {
        this(recipes, catalogIds, recipeValidator, auditService, entityManager, objectMapper, clock, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public RecipeAdminService(
            RecipeAdminRepository recipes,
            UnitRepository catalogIds,
            RecipeValidator recipeValidator,
            AuditService auditService,
            EntityManager entityManager,
            ObjectMapper objectMapper,
            Clock clock,
            ViewAnalyticsService viewAnalyticsService) {
        this.recipes = recipes;
        this.catalogIds = catalogIds;
        this.recipeValidator = recipeValidator;
        this.auditService = auditService;
        this.entityManager = entityManager;
        this.objectMapper = objectMapper;
        this.clock = clock == null ? Clock.systemUTC() : clock;
        this.viewAnalyticsService = viewAnalyticsService;
    }

    @Transactional(readOnly = true)
    public RecipeAdminListResponse listRecipes(
            String status, String cuisineId, String q, int page, int size) {
        if (page < 0 || size <= 0 || (long) page * (long) size > Integer.MAX_VALUE) {
            throw validationFailed(List.of(new FieldError(
                    "page", LIMIT_EXCEEDED, "page * size không được vượt quá " + Integer.MAX_VALUE)));
        }
        String qPattern = q == null ? null : "%" + escapeLike(NameNormalizer.normalize(q)) + "%";
        Page<AdminRecipeSummaryRow> resultPage =
                recipes.findAdminRecipesPage(status, cuisineId, qPattern, PageRequest.of(page, size));
        List<String> recipeIds = resultPage.getContent().stream().map(AdminRecipeSummaryRow::getId).toList();
        RecipeViews7dSnapshot views7d =
                viewAnalyticsService == null ? null : viewAnalyticsService.loadRecipeViews7d(recipeIds);
        List<RecipeAdminListItemDto> items = resultPage.getContent().stream()
                .map(row -> new RecipeAdminListItemDto(
                        row.getId(),
                        row.getTitle(),
                        row.getStatus(),
                        new RefDto(
                                row.getCuisineId(),
                                new Name(row.getCuisineNameVi(), row.getCuisineNameEn())),
                        row.getUpdatedAt(),
                        row.getVersion(),
                        views7d == null ? null : views7d.viewsFor(row.getId(), row.getStatus())))
                .toList();
        return new RecipeAdminListResponse(items, resultPage.getTotalElements());
    }

    @Transactional(readOnly = true)
    public RecipeAdminListResponse listReviewQueue(String cuisineId, String q, int page, int size) {
        return listRecipes(RecipeStatus.PENDING_REVIEW.dbValue(), cuisineId, q, page, size);
    }
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RecipeAdminDto getRecipe(String id) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }
        return loadAdminRecipeDto(id);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RecipeDetailDto previewRecipe(String id) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }
        AdminRecipeHeaderRow header =
                recipes.findAdminHeaderById(id).orElseThrow(RecipeAdminService::recipeNotFound);
        List<PublicIngredientLineRow> ingredientRows = recipes.findAdminIngredientsByRecipeId(id);
        List<PublicStepRow> stepRows = recipes.findAdminStepsByRecipeId(id);
        return RecipePublicService.toDetailDto(header, ingredientRows, stepRows);
    }

    @Transactional(rollbackFor = Exception.class)
    public RecipeAdminDto createRecipe(String actor, RecipeAdminRequest request) {
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        RecipeDraft draft = toDraft(request.id(), RecipeStatus.DRAFT.dbValue(), request);
        List<FieldError> errors = validateDraft(draft);
        if (NameNormalizer.hasText(request.id())
                && request.id().codePointCount(0, request.id().length()) <= RecipeValidator.MAX_ID_LENGTH
                && !RecipeValidator.isValidSlug(request.id())) {
            errors.add(new FieldError(
                    "id", INVALID_ID, "ID công thức phải gồm 3–64 ký tự a-z, 0-9 hoặc '-'"));
        }
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        if (recipes.existsById(draft.id())) {
            throw duplicateId(draft.id());
        }

        Recipe entity = new Recipe(
                draft.id(),
                draft.title(),
                draft.language(),
                draft.cuisineId(),
                draft.servings(),
                RecipeStatus.DRAFT,
                draft.source().title(),
                draft.source().url(),
                draft.source().accessedOn(),
                joinReviewNotes(draft.reviewNotes()),
                toEntityIngredients(draft.ingredients()),
                List.copyOf(draft.steps()));

        try {
            entityManager.persist(entity);
            entityManager.flush();
        } catch (PersistenceException | DataIntegrityViolationException ex) {
            if (isRecipePrimaryKeyViolation(ex)) {
                throw duplicateId(draft.id());
            }
            throw ex;
        }

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", null);
        auditPayload.put("after", snapshotSummary(entity));
        auditService.record(actor, ACTION_CREATE, TARGET_TYPE, entity.getId(), toJson(auditPayload));
        entityManager.flush();

        return loadAdminRecipeDto(entity.getId());
    }

    @Transactional(rollbackFor = Exception.class)
    public RecipeAdminDto updateRecipe(String actor, String id, RecipeAdminRequest request) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        List<FieldError> preErrors = new ArrayList<>();
        if (request.version() == null) {
            preErrors.add(new FieldError("version", REQUIRED, "Thiếu version để kiểm tra xung đột"));
        } else if (request.version() < 0) {
            preErrors.add(new FieldError("version", INVALID_PARAMETER, "version phải >= 0"));
        }
        if (request.id() != null && !request.id().equals(id)) {
            preErrors.add(new FieldError("id", INVALID_ID, "ID trong body phải khớp đường dẫn"));
        }
        if (!preErrors.isEmpty()) {
            throw validationFailed(preErrors);
        }

        Recipe recipe = recipes.findById(id).orElseThrow(RecipeAdminService::recipeNotFound);
        if (!Objects.equals(request.version(), recipe.getVersion())) {
            throw staleVersion();
        }

        RecipeDraft draft = toDraft(id, recipe.getStatus().dbValue(), request);
        List<FieldError> errors = validateDraft(draft);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        RecipeSnapshot before = RecipeSnapshot.fromEntity(recipe);

        recipe.updateContent(
                draft.title(),
                draft.language(),
                draft.cuisineId(),
                draft.servings(),
                draft.source().title(),
                draft.source().url(),
                draft.source().accessedOn(),
                joinReviewNotes(draft.reviewNotes()),
                toEntityIngredients(draft.ingredients()),
                List.copyOf(draft.steps()),
                clock.instant());

        flushWithOptimisticLockCheck();

        RecipeSnapshot after = RecipeSnapshot.fromEntity(recipe);
        String detail = buildUpdateAuditJson(before, after);
        auditService.record(actor, ACTION_UPDATE, TARGET_TYPE, recipe.getId(), detail);
        entityManager.flush();

        return loadAdminRecipeDto(recipe.getId());
    }

    @Transactional(rollbackFor = Exception.class)
    public RecipeAdminDto transitionStatus(String actor, String id, RecipeStatusRequest request) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        List<FieldError> inputErrors = new ArrayList<>();
        RecipeStatus target = parseTargetStatus(request.to(), inputErrors);
        validateVersionInput(request.version(), inputErrors);
        String normalizedReason = validateAndNormalizeReason(request.reason(), false, inputErrors);
        if (!inputErrors.isEmpty()) {
            throw validationFailed(inputErrors);
        }

        Recipe recipe = recipes.findById(id).orElseThrow(RecipeAdminService::recipeNotFound);
        if (!Objects.equals(request.version(), recipe.getVersion())) {
            throw staleVersion();
        }

        RecipeStatus current = recipe.getStatus();
        if (!isStatusTransitionAllowed(current, target)) {
            throw invalidTransition(current, target);
        }

        if (target == RecipeStatus.PENDING_REVIEW) {
            List<FieldError> submitErrors = validateDraft(toDraft(recipe, RecipeStatus.PENDING_REVIEW.dbValue()));
            if (!submitErrors.isEmpty()) {
                throw validationFailed(submitErrors);
            }
        }

        return applyStatusTransition(actor, recipe, current, target, ACTION_STATUS_CHANGE, normalizedReason);
    }

    @Transactional(rollbackFor = Exception.class)
    public RecipeAdminDto decideRecipe(String actor, String id, String decision, Long version, String reason) {
        if (!RecipePublicService.isLookupCandidate(id)) {
            throw recipeNotFound();
        }

        List<FieldError> inputErrors = new ArrayList<>();
        RecipeStatus target = parseDecisionTarget(decision, inputErrors);
        validateVersionInput(version, inputErrors);
        boolean reasonRequired = target == RecipeStatus.REJECTED;
        String normalizedReason = validateAndNormalizeReason(reason, reasonRequired, inputErrors);
        if (!inputErrors.isEmpty()) {
            throw validationFailed(inputErrors);
        }

        Recipe recipe = recipes.findById(id).orElseThrow(RecipeAdminService::recipeNotFound);
        if (!Objects.equals(version, recipe.getVersion())) {
            throw staleVersion();
        }

        RecipeStatus current = recipe.getStatus();
        if (current != RecipeStatus.PENDING_REVIEW) {
            throw invalidTransition(current, target);
        }

        if (target == RecipeStatus.APPROVED) {
            List<FieldError> publishErrors = validateDraft(toDraft(recipe, RecipeStatus.APPROVED.dbValue()));
            if (!publishErrors.isEmpty()) {
                throw validationFailed(publishErrors);
            }
        }

        String auditAction = target == RecipeStatus.APPROVED ? ACTION_APPROVE : ACTION_REJECT;
        return applyStatusTransition(actor, recipe, current, target, auditAction, normalizedReason);
    }

    private RecipeAdminDto applyStatusTransition(
            String actor,
            Recipe recipe,
            RecipeStatus current,
            RecipeStatus target,
            String auditAction,
            String normalizedReason) {
        long beforeVersion = recipe.getVersion();
        recipe.changeStatus(target, clock.instant());
        flushWithOptimisticLockCheck();

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", Map.of("status", current.dbValue(), "version", beforeVersion));
        auditPayload.put("after", Map.of("status", target.dbValue(), "version", recipe.getVersion()));
        if (normalizedReason != null) {
            auditPayload.put("reason", normalizedReason);
        }
        auditService.record(actor, auditAction, TARGET_TYPE, recipe.getId(), toJson(auditPayload));
        entityManager.flush();

        return loadAdminRecipeDto(recipe.getId());
    }

    public static boolean isStatusTransitionAllowed(RecipeStatus from, RecipeStatus to) {
        if (from == null || to == null) {
            return false;
        }
        return (from == RecipeStatus.DRAFT && to == RecipeStatus.PENDING_REVIEW)
                || (from == RecipeStatus.REJECTED && to == RecipeStatus.DRAFT)
                || (from == RecipeStatus.APPROVED && to == RecipeStatus.WITHDRAWN)
                || (from == RecipeStatus.WITHDRAWN && to == RecipeStatus.DRAFT);
    }

    private static void validateVersionInput(Long version, List<FieldError> errors) {
        if (version == null) {
            errors.add(new FieldError("version", REQUIRED, "Thiếu version để kiểm tra xung đột"));
        } else if (version < 0) {
            errors.add(new FieldError("version", INVALID_PARAMETER, "version phải >= 0"));
        }
    }

    private static String validateAndNormalizeReason(String rawReason, boolean required, List<FieldError> errors) {
        if (!NameNormalizer.hasText(rawReason)) {
            if (required) {
                errors.add(new FieldError("reason", REQUIRED, "Lý do từ chối không được để trống"));
            }
            return null;
        }
        if (rawReason.codePointCount(0, rawReason.length()) > MAX_REASON_LENGTH) {
            errors.add(new FieldError(
                    "reason", TOO_LONG, "Lý do vượt quá " + MAX_REASON_LENGTH + " ký tự"));
            return null;
        }
        return NameNormalizer.trimEcma(rawReason);
    }

    private static RecipeStatus parseDecisionTarget(String decision, List<FieldError> errors) {
        if (!NameNormalizer.hasText(decision)) {
            errors.add(new FieldError("decision", REQUIRED, "Quyết định duyệt không được để trống"));
            return null;
        }
        return switch (decision) {
            case "approve" -> RecipeStatus.APPROVED;
            case "reject" -> RecipeStatus.REJECTED;
            default -> {
                errors.add(new FieldError(
                        "decision", INVALID_PARAMETER, "Quyết định phải là approve hoặc reject"));
                yield null;
            }
        };
    }

    private RecipeAdminDto loadAdminRecipeDto(String id) {
        AdminRecipeHeaderRow header =
                recipes.findAdminHeaderById(id).orElseThrow(RecipeAdminService::recipeNotFound);
        List<PublicIngredientLineRow> ingredientRows = recipes.findAdminIngredientsByRecipeId(id);
        List<PublicStepRow> stepRows = recipes.findAdminStepsByRecipeId(id);
        RecipeDetailDto detail = RecipePublicService.toDetailDto(header, ingredientRows, stepRows);

        return new RecipeAdminDto(
                detail.id(),
                detail.title(),
                detail.language(),
                detail.servings(),
                header.getStatus().dbValue(),
                detail.cuisine(),
                detail.ingredients(),
                detail.steps(),
                detail.source(),
                Recipe.parseReviewNotes(header.getReviewNotes()),
                header.getVersion(),
                detail.updatedAt());
    }

    private List<FieldError> validateDraft(RecipeDraft draft) {
        ValidationResult result = recipeValidator.validateForAdmin(draft, loadCatalogLookup());
        List<FieldError> errors = new ArrayList<>(result.errors().size());
        for (Violation v : result.errors()) {
            errors.add(new FieldError(v.path(), v.code(), v.message()));
        }
        return errors;
    }

    private CatalogLookup loadCatalogLookup() {
        Set<String> cuisines = new HashSet<>();
        Set<String> units = new HashSet<>();
        Set<String> ingredients = new HashSet<>();
        for (CatalogIdProjection row : catalogIds.findAllCatalogIds()) {
            switch (row.getKind()) {
                case "C" -> cuisines.add(row.getId());
                case "U" -> units.add(row.getId());
                case "I" -> ingredients.add(row.getId());
                default -> {}
            }
        }
        return CatalogLookup.of(ingredients, units, cuisines);
    }

    private static boolean isRecipePrimaryKeyViolation(Throwable ex) {
        for (Throwable cur = ex; cur != null; cur = cur.getCause()) {
            if (cur instanceof ConstraintViolationException cve) {
                SQLException sqlEx = cve.getSQLException();
                String sqlState = sqlEx != null ? sqlEx.getSQLState() : cve.getSQLState();
                String constraint = cve.getConstraintName();
                if ("23505".equals(sqlState) && constraint != null && "recipe_pkey".equalsIgnoreCase(constraint)) {
                    return true;
                }
            }
            if (cur instanceof SQLException sqlEx && "23505".equals(sqlEx.getSQLState())) {
                String msg = sqlEx.getMessage();
                if (msg != null && msg.toLowerCase(Locale.ROOT).contains("recipe_pkey")) {
                    return true;
                }
            }
        }
        return false;
    }

    private void flushWithOptimisticLockCheck() {
        try {
            entityManager.flush();
        } catch (OptimisticLockingFailureException | OptimisticLockException | StaleStateException ex) {
            throw staleVersion();
        }
    }

    private static RecipeDraft toDraft(String id, String status, RecipeAdminRequest req) {
        SourceInput src = req.source();
        SourceDraft sourceDraft = src == null ? null : new SourceDraft(src.title(), src.url(), src.accessedOn());

        List<IngredientLineDraft> lines = null;
        if (req.ingredients() != null) {
            lines = new ArrayList<>(req.ingredients().size());
            for (IngredientLineInput line : req.ingredients()) {
                lines.add(line == null
                        ? null
                        : new IngredientLineDraft(
                                line.ingredientId(),
                                line.amountText(),
                                line.unitId(),
                                line.role(),
                                line.optional()));
            }
        }
        return new RecipeDraft(
                id,
                req.title(),
                req.language(),
                req.cuisineId(),
                req.servings(),
                status,
                sourceDraft,
                req.reviewNotes(),
                lines,
                req.steps());
    }

    private static RecipeDraft toDraft(Recipe recipe, String targetStatus) {
        SourceDraft sourceDraft = (recipe.getSourceTitle() == null
                        && recipe.getSourceUrl() == null
                        && recipe.getSourceAccessedOn() == null)
                ? null
                : new SourceDraft(recipe.getSourceTitle(), recipe.getSourceUrl(), recipe.getSourceAccessedOn());

        List<IngredientLineDraft> lines = recipe.getIngredients().stream()
                .map(ri -> new IngredientLineDraft(
                        ri.getIngredientId(),
                        ri.getAmountText(),
                        ri.getUnitId(),
                        ri.getRole(),
                        ri.isOptional()))
                .toList();

        return new RecipeDraft(
                recipe.getId(),
                recipe.getTitle(),
                recipe.getLanguage(),
                recipe.getCuisineId(),
                recipe.getServings(),
                targetStatus,
                sourceDraft,
                recipe.reviewNotesList(),
                lines,
                List.copyOf(recipe.getSteps()));
    }

    private static List<RecipeIngredient> toEntityIngredients(List<IngredientLineDraft> drafts) {
        List<RecipeIngredient> lines = new ArrayList<>(drafts.size());
        for (int i = 0; i < drafts.size(); i++) {
            IngredientLineDraft d = drafts.get(i);
            lines.add(new RecipeIngredient(
                    i, d.ingredientId(), d.amountText(), d.unitId(), d.role(), Boolean.TRUE.equals(d.optional())));
        }
        return lines;
    }

    private static String joinReviewNotes(List<String> notes) {
        if (notes == null || notes.isEmpty()) {
            return null;
        }
        return String.join("\n", notes);
    }

    private static RecipeStatus parseTargetStatus(String rawTo, List<FieldError> errors) {
        if (!NameNormalizer.hasText(rawTo)) {
            errors.add(new FieldError("to", REQUIRED, "Trạng thái đích không được để trống"));
            return null;
        }
        return switch (rawTo) {
            case "draft" -> RecipeStatus.DRAFT;
            case "pending_review" -> RecipeStatus.PENDING_REVIEW;
            case "approved" -> RecipeStatus.APPROVED;
            case "rejected" -> RecipeStatus.REJECTED;
            case "withdrawn" -> RecipeStatus.WITHDRAWN;
            default -> {
                errors.add(new FieldError(
                        "to",
                        INVALID_STATUS,
                        "Trạng thái phải thuộc draft, pending_review, approved, rejected hoặc withdrawn"));
                yield null;
            }
        };
    }

    private static String escapeLike(String normalized) {
        return normalized.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize audit payload", ex);
        }
    }

    private Map<String, Object> snapshotSummary(Recipe recipe) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("title", recipe.getTitle());
        map.put("language", recipe.getLanguage());
        map.put("cuisineId", recipe.getCuisineId());
        map.put("servings", recipe.getServings());
        map.put("status", recipe.getStatus().dbValue());
        map.put("sourceTitle", recipe.getSourceTitle());
        map.put("sourceUrl", recipe.getSourceUrl());
        map.put("sourceAccessedOn", recipe.getSourceAccessedOn());
        map.put("reviewNotes", recipe.reviewNotesList());
        map.put("ingredientCount", recipe.getIngredients().size());
        map.put("stepCount", recipe.getSteps().size());
        map.put("version", recipe.getVersion());
        return map;
    }

    private String buildUpdateAuditJson(RecipeSnapshot before, RecipeSnapshot after) {
        Map<String, Object> beforeDiff = new LinkedHashMap<>();
        Map<String, Object> afterDiff = new LinkedHashMap<>();
        List<String> changedFields = new ArrayList<>();

        recordFieldDiff("title", before.title(), after.title(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff("language", before.language(), after.language(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff("cuisineId", before.cuisineId(), after.cuisineId(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff("servings", before.servings(), after.servings(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff("source", before.source(), after.source(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff(
                "reviewNotes", before.reviewNotes(), after.reviewNotes(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff(
                "ingredients", before.ingredients(), after.ingredients(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff("steps", before.steps(), after.steps(), beforeDiff, afterDiff, changedFields);

        beforeDiff.put("version", before.version());
        afterDiff.put("version", after.version());

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("changedFields", changedFields);
        payload.put("before", beforeDiff);
        payload.put("after", afterDiff);
        return toJson(payload);
    }

    private static void recordFieldDiff(
            String field,
            Object beforeVal,
            Object afterVal,
            Map<String, Object> beforeDiff,
            Map<String, Object> afterDiff,
            List<String> changedFields) {
        if (!Objects.equals(beforeVal, afterVal)) {
            changedFields.add(field);
            beforeDiff.put(field, beforeVal);
            afterDiff.put(field, afterVal);
        }
    }

    private record IngredientSnapshot(
            int position, String ingredientId, String amountText, String unitId, String role, boolean optional) {}

    private record RecipeSnapshot(
            String title,
            String language,
            String cuisineId,
            int servings,
            SourceDto source,
            List<String> reviewNotes,
            List<IngredientSnapshot> ingredients,
            List<String> steps,
            long version) {

        static RecipeSnapshot fromEntity(Recipe r) {
            SourceDto source = new SourceDto(r.getSourceTitle(), r.getSourceUrl(), r.getSourceAccessedOn());
            List<IngredientSnapshot> ingSnapshots = r.getIngredients().stream()
                    .map(i -> new IngredientSnapshot(
                            i.getPosition(),
                            i.getIngredientId(),
                            i.getAmountText(),
                            i.getUnitId(),
                            i.getRole(),
                            i.isOptional()))
                    .toList();
            return new RecipeSnapshot(
                    r.getTitle(),
                    r.getLanguage(),
                    r.getCuisineId(),
                    r.getServings(),
                    source,
                    r.reviewNotesList(),
                    ingSnapshots,
                    List.copyOf(r.getSteps()),
                    r.getVersion());
        }
    }

    static ErrorResponseException validationFailed(List<FieldError> errors) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.copyOf(errors));
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE);
        return ex;
    }

    static ErrorResponseException recipeNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Không tìm thấy công thức");
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE);
        return ex;
    }

    static ErrorResponseException staleVersion() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Nội dung đã thay đổi. Hãy xem lại trước khi tiếp tục.");
        pd.setProperty("code", "STALE_VERSION");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE);
        return ex;
    }

    static ErrorResponseException duplicateId(String id) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "ID công thức đã tồn tại: " + id);
        pd.setProperty("code", DUPLICATE_ID);
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE);
        return ex;
    }

    static ErrorResponseException invalidTransition(RecipeStatus from, RecipeStatus to) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT,
                "Không thể chuyển trạng thái từ '" + from.dbValue() + "' sang '" + to.dbValue() + "'");
        pd.setProperty("code", "INVALID_TRANSITION");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, RecipePublicController.NO_STORE);
        return ex;
    }
}
