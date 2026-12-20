package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_ID;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogAdminController.CatalogAdminListResponse;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminDto;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminRequest;
import com.whattocook.catalog.CatalogAdminController.LocalizedNameInput;
import com.whattocook.catalog.CatalogAdminController.RefAdminDto;
import com.whattocook.catalog.CatalogAdminController.RefAdminRequest;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.catalog.CatalogRepositories.AdminIngredientRow;
import com.whattocook.catalog.CatalogRepositories.AdminRefRow;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientAliasRow;
import com.whattocook.catalog.CatalogRepositories.IngredientRecipeCountRow;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.importer.JsonImportService;
import jakarta.persistence.EntityManager;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import org.hibernate.StaleStateException;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Ranh giới giao dịch cho quản trị danh mục (T16).
 * Tách khỏi {@link CatalogAdminService} để đảm bảo kiểm tra tham chiếu, xóa và ghi audit chạy trong
 * cùng transaction, đồng thời cho phép ánh xạ lỗi khóa ngoại 23503 (kể cả lúc commit) sau rollback.
 */
@Service
public class CatalogAdminTxService {

    enum CatalogKind {
        INGREDIENT("ingredient", "nguyên liệu", "INGREDIENT_CREATE", "INGREDIENT_UPDATE", "INGREDIENT_DELETE",
                "ingredient_pkey", "recipe_ingredient_ingredient_id_fkey"),
        UNIT("unit", "đơn vị", "UNIT_CREATE", "UNIT_UPDATE", "UNIT_DELETE",
                "unit_pkey", "recipe_ingredient_unit_id_fkey"),
        CUISINE("cuisine", "nhóm ẩm thực", "CUISINE_CREATE", "CUISINE_UPDATE", "CUISINE_DELETE",
                "cuisine_pkey", "recipe_cuisine_id_fkey");

        private final String targetType;
        private final String viLabel;
        private final String createAction;
        private final String updateAction;
        private final String deleteAction;
        private final String pkConstraint;
        private final String fkConstraint;

        CatalogKind(
                String targetType,
                String viLabel,
                String createAction,
                String updateAction,
                String deleteAction,
                String pkConstraint,
                String fkConstraint) {
            this.targetType = targetType;
            this.viLabel = viLabel;
            this.createAction = createAction;
            this.updateAction = updateAction;
            this.deleteAction = deleteAction;
            this.pkConstraint = pkConstraint;
            this.fkConstraint = fkConstraint;
        }

        String targetType() { return targetType; }
        String viLabel() { return viLabel; }
        String createAction() { return createAction; }
        String updateAction() { return updateAction; }
        String deleteAction() { return deleteAction; }
        String pkConstraint() { return pkConstraint; }
        String fkConstraint() { return fkConstraint; }
    }

    private static final Pattern CATALOG_SLUG_PATTERN = Pattern.compile("^[a-z0-9-]{1,64}$");
    private static final String DEFAULT_AVAILABLE_WARNING =
            "Đã thay đổi trạng thái mặc định có trong bếp. Thay đổi này ảnh hưởng đến mọi kết quả tìm kiếm món ăn.";

    private final IngredientRepository ingredients;
    private final UnitRepository units;
    private final CuisineRepository cuisines;
    private final CatalogValidator catalogValidator;
    private final AuditService auditService;
    private final EntityManager entityManager;
    private final ObjectMapper objectMapper;

    public CatalogAdminTxService(
            IngredientRepository ingredients,
            UnitRepository units,
            CuisineRepository cuisines,
            CatalogValidator catalogValidator,
            AuditService auditService,
            EntityManager entityManager,
            ObjectMapper objectMapper) {
        this.ingredients = ingredients;
        this.units = units;
        this.cuisines = cuisines;
        this.catalogValidator = catalogValidator;
        this.auditService = auditService;
        this.entityManager = entityManager;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public CatalogAdminListResponse<IngredientAdminDto> listIngredients(String q, int page, int size) {
        validatePaginationBounds(page, size);
        Page<AdminIngredientRow> resultPage =
                ingredients.findAdminIngredientsPage(toLikePattern(q), PageRequest.of(page, size));
        List<AdminIngredientRow> rows = resultPage.getContent();
        if (rows.isEmpty()) {
            return new CatalogAdminListResponse<>(List.of(), resultPage.getTotalElements());
        }

        List<String> ids = rows.stream().map(AdminIngredientRow::getId).toList();
        Map<String, List<String>> aliasMap = new HashMap<>();
        for (IngredientAliasRow row : ingredients.findAliasesByIngredientIds(ids)) {
            aliasMap.computeIfAbsent(row.getIngredientId(), k -> new ArrayList<>()).add(row.getAlias());
        }
        Map<String, Long> countMap = new HashMap<>();
        for (IngredientRecipeCountRow row : ingredients.countDistinctRecipesByIngredientIds(ids)) {
            countMap.put(row.getIngredientId(), row.getRecipeCount() == null ? 0L : row.getRecipeCount());
        }

        List<IngredientAdminDto> items = rows.stream()
                .map(row -> new IngredientAdminDto(
                        row.getId(),
                        new Name(row.getNameVi(), row.getNameEn()),
                        aliasMap.getOrDefault(row.getId(), List.of()),
                        Boolean.TRUE.equals(row.getDefaultAvailable()),
                        countMap.getOrDefault(row.getId(), 0L),
                        row.getVersion() == null ? 0L : row.getVersion(),
                        List.of()))
                .toList();
        return new CatalogAdminListResponse<>(items, resultPage.getTotalElements());
    }

    @Transactional(readOnly = true)
    public IngredientAdminDto getIngredient(String id) {
        if (!CatalogAdminService.isLookupCandidate(id)) {
            throw CatalogAdminService.notFound(CatalogKind.INGREDIENT);
        }
        Ingredient entity = ingredients
                .findByIdWithAliases(id)
                .orElseThrow(() -> CatalogAdminService.notFound(CatalogKind.INGREDIENT));
        long count = ingredients.countDistinctRecipesByIngredientId(id);
        return toIngredientDto(entity, count, List.of());
    }

    @Transactional(readOnly = true)
    public CatalogAdminListResponse<RefAdminDto> listRefs(CatalogKind kind, String q, int page, int size) {
        validatePaginationBounds(page, size);
        String qPattern = toLikePattern(q);
        PageRequest pageable = PageRequest.of(page, size);
        Page<AdminRefRow> resultPage = kind == CatalogKind.UNIT
                ? units.findAdminUnitsPage(qPattern, pageable)
                : cuisines.findAdminCuisinesPage(qPattern, pageable);
        List<RefAdminDto> items = resultPage.getContent().stream()
                .map(row -> new RefAdminDto(
                        row.getId(),
                        new Name(row.getNameVi(), row.getNameEn()),
                        row.getRecipeCount() == null ? 0L : row.getRecipeCount(),
                        row.getVersion() == null ? 0L : row.getVersion()))
                .toList();
        return new CatalogAdminListResponse<>(items, resultPage.getTotalElements());
    }

    @Transactional(readOnly = true)
    public RefAdminDto getRef(CatalogKind kind, String id) {
        if (!CatalogAdminService.isLookupCandidate(id)) {
            throw CatalogAdminService.notFound(kind);
        }
        if (kind == CatalogKind.UNIT) {
            Unit entity = units.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
            return toRefDto(entity, units.countDistinctRecipesByUnitId(id));
        }
        Cuisine entity = cuisines.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
        return toRefDto(entity, cuisines.countDistinctRecipesByCuisineId(id));
    }

    @Transactional(rollbackFor = Exception.class)
    public IngredientAdminDto createIngredient(String actor, IngredientAdminRequest request) {
        if (request == null) {
            throw CatalogAdminService.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        // Tuần tự hóa kiểm tra trùng tên/alias + ghi nguyên liệu với cả admin lẫn JSON import --apply (QA-01).
        acquireCatalogAdvisoryLock();

        IngredientDraft draft = toIngredientDraft(request.id(), request);
        List<IngredientDraft> existingDrafts = ingredients.findAllWithAliases().stream()
                .map(CatalogAdminTxService::toIngredientDraft)
                .toList();
        validateIngredientRequest(draft, existingDrafts, true);

        if (ingredients.existsById(draft.id())) {
            throw CatalogAdminService.duplicateId(CatalogKind.INGREDIENT, draft.id());
        }

        List<String> normalizedAliases = cleanAndDedupeAliases(draft.aliases());
        Ingredient entity = new Ingredient(
                draft.id(),
                draft.name().vi(),
                draft.name().en(),
                Boolean.TRUE.equals(draft.defaultAvailable()),
                normalizedAliases);

        try {
            entityManager.persist(entity);
            entityManager.flush();
        } catch (PersistenceException | DataIntegrityViolationException ex) {
            throw mapCatalogWriteConstraint(ex, CatalogKind.INGREDIENT, draft.id());
        }

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", null);
        auditPayload.put("after", snapshotIngredient(entity));
        auditService.record(
                actor,
                CatalogKind.INGREDIENT.createAction(),
                CatalogKind.INGREDIENT.targetType(),
                entity.getId(),
                toJson(auditPayload));
        entityManager.flush();

        return toIngredientDto(entity, 0L, List.of());
    }

    @Transactional(rollbackFor = Exception.class)
    public IngredientAdminDto updateIngredient(String actor, String id, IngredientAdminRequest request) {
        if (!CatalogAdminService.isLookupCandidate(id)) {
            throw CatalogAdminService.notFound(CatalogKind.INGREDIENT);
        }
        if (request == null) {
            throw CatalogAdminService.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        validateVersionAndPathId(request.version(), request.id(), id);

        acquireCatalogAdvisoryLock();

        Ingredient entity = ingredients
                .findByIdWithAliases(id)
                .orElseThrow(() -> CatalogAdminService.notFound(CatalogKind.INGREDIENT));
        if (!Objects.equals(request.version(), entity.getVersion())) {
            throw CatalogAdminService.staleVersion();
        }

        IngredientDraft draft = toIngredientDraft(id, request);
        List<IngredientDraft> existingDrafts = ingredients.findAllWithAliases().stream()
                .map(CatalogAdminTxService::toIngredientDraft)
                .toList();
        validateIngredientRequest(draft, existingDrafts, false);

        Map<String, Object> before = snapshotIngredient(entity);
        boolean wasDefaultAvailable = entity.isDefaultAvailable();
        List<String> normalizedAliases = cleanAndDedupeAliases(draft.aliases());

        entity.update(
                draft.name().vi(),
                draft.name().en(),
                Boolean.TRUE.equals(draft.defaultAvailable()),
                normalizedAliases);

        try {
            entityManager.flush();
        } catch (OptimisticLockingFailureException | OptimisticLockException | StaleStateException ex) {
            throw CatalogAdminService.staleVersion();
        } catch (PersistenceException | DataIntegrityViolationException ex) {
            throw mapCatalogWriteConstraint(ex, CatalogKind.INGREDIENT, id);
        }

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", before);
        auditPayload.put("after", snapshotIngredient(entity));
        auditService.record(
                actor,
                CatalogKind.INGREDIENT.updateAction(),
                CatalogKind.INGREDIENT.targetType(),
                entity.getId(),
                toJson(auditPayload));
        entityManager.flush();

        long count = ingredients.countDistinctRecipesByIngredientId(id);
        List<String> warnings = wasDefaultAvailable != entity.isDefaultAvailable()
                ? List.of(DEFAULT_AVAILABLE_WARNING)
                : List.of();
        return toIngredientDto(entity, count, warnings);
    }

    @Transactional(rollbackFor = Exception.class)
    public RefAdminDto createRef(CatalogKind kind, String actor, RefAdminRequest request) {
        if (request == null) {
            throw CatalogAdminService.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        RefDraft draft = toRefDraft(request.id(), request.name());
        validateRefRequest(draft, true);

        boolean exists = kind == CatalogKind.UNIT
                ? units.existsById(draft.id())
                : cuisines.existsById(draft.id());
        if (exists) {
            throw CatalogAdminService.duplicateId(kind, draft.id());
        }

        Object entity = kind == CatalogKind.UNIT
                ? new Unit(draft.id(), draft.name().vi(), draft.name().en())
                : new Cuisine(draft.id(), draft.name().vi(), draft.name().en());

        try {
            entityManager.persist(entity);
            entityManager.flush();
        } catch (PersistenceException | DataIntegrityViolationException ex) {
            throw mapCatalogWriteConstraint(ex, kind, draft.id());
        }

        Map<String, Object> after = kind == CatalogKind.UNIT
                ? snapshotUnit((Unit) entity)
                : snapshotCuisine((Cuisine) entity);
        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", null);
        auditPayload.put("after", after);
        auditService.record(actor, kind.createAction(), kind.targetType(), draft.id(), toJson(auditPayload));
        entityManager.flush();

        return kind == CatalogKind.UNIT
                ? toRefDto((Unit) entity, 0L)
                : toRefDto((Cuisine) entity, 0L);
    }

    @Transactional(rollbackFor = Exception.class)
    public RefAdminDto updateRef(CatalogKind kind, String actor, String id, RefAdminRequest request) {
        if (!CatalogAdminService.isLookupCandidate(id)) {
            throw CatalogAdminService.notFound(kind);
        }
        if (request == null) {
            throw CatalogAdminService.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        validateVersionAndPathId(request.version(), request.id(), id);

        if (kind == CatalogKind.UNIT) {
            Unit entity = units.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
            if (!Objects.equals(request.version(), entity.getVersion())) {
                throw CatalogAdminService.staleVersion();
            }
            RefDraft draft = toRefDraft(id, request.name());
            validateRefRequest(draft, false);

            Map<String, Object> before = snapshotUnit(entity);
            entity.update(draft.name().vi(), draft.name().en());
            flushWithOptimisticLockCheck();

            Map<String, Object> auditPayload = new LinkedHashMap<>();
            auditPayload.put("before", before);
            auditPayload.put("after", snapshotUnit(entity));
            auditService.record(actor, kind.updateAction(), kind.targetType(), id, toJson(auditPayload));
            entityManager.flush();
            return toRefDto(entity, units.countDistinctRecipesByUnitId(id));
        }

        Cuisine entity = cuisines.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
        if (!Objects.equals(request.version(), entity.getVersion())) {
            throw CatalogAdminService.staleVersion();
        }
        RefDraft draft = toRefDraft(id, request.name());
        validateRefRequest(draft, false);

        Map<String, Object> before = snapshotCuisine(entity);
        entity.update(draft.name().vi(), draft.name().en());
        flushWithOptimisticLockCheck();

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", before);
        auditPayload.put("after", snapshotCuisine(entity));
        auditService.record(actor, kind.updateAction(), kind.targetType(), id, toJson(auditPayload));
        entityManager.flush();
        return toRefDto(entity, cuisines.countDistinctRecipesByCuisineId(id));
    }

    /**
     * Kiểm tra tham chiếu, xóa và ghi audit trong cùng một giao dịch.
     * Nếu có công thức mới tham chiếu khiến FK từ chối khi flush/commit, ngoại lệ sẽ lan ra ngoài
     * để transaction rollback hoàn toàn và {@link CatalogAdminService} đọc lại số công thức ở transaction mới.
     */
    @Transactional(rollbackFor = Exception.class)
    public void deleteInTransaction(CatalogKind kind, String actor, String id) {
        if (kind == CatalogKind.INGREDIENT) {
            acquireCatalogAdvisoryLock();
        }
        Object entity;
        Map<String, Object> before;
        switch (kind) {
            case INGREDIENT -> {
                Ingredient ing = ingredients
                        .findByIdWithAliases(id)
                        .orElseThrow(() -> CatalogAdminService.notFound(kind));
                before = snapshotIngredient(ing);
                entity = ing;
            }
            case UNIT -> {
                Unit u = units.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
                before = snapshotUnit(u);
                entity = u;
            }
            case CUISINE -> {
                Cuisine c = cuisines.findById(id).orElseThrow(() -> CatalogAdminService.notFound(kind));
                before = snapshotCuisine(c);
                entity = c;
            }
            default -> throw new IllegalStateException("Unsupported kind: " + kind);
        }

        long refCount = countDistinctRecipesInCurrentTx(kind, id);
        if (refCount > 0) {
            throw CatalogAdminService.inUse(kind, refCount);
        }

        entityManager.remove(entity);
        flushWithOptimisticLockCheck();

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", before);
        auditPayload.put("after", null);
        auditService.record(actor, kind.deleteAction(), kind.targetType(), id, toJson(auditPayload));
        entityManager.flush();
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public long countDistinctRecipesInNewTx(CatalogKind kind, String id) {
        return countDistinctRecipesInCurrentTx(kind, id);
    }

    private void acquireCatalogAdvisoryLock() {
        entityManager
                .createNativeQuery("SELECT CAST(pg_advisory_xact_lock(:key) AS text)")
                .setParameter("key", JsonImportService.CATALOG_ADVISORY_LOCK_KEY)
                .getSingleResult();
    }

    private long countDistinctRecipesInCurrentTx(CatalogKind kind, String id) {
        return switch (kind) {
            case INGREDIENT -> ingredients.countDistinctRecipesByIngredientId(id);
            case UNIT -> units.countDistinctRecipesByUnitId(id);
            case CUISINE -> cuisines.countDistinctRecipesByCuisineId(id);
        };
    }

    private void validateIngredientRequest(
            IngredientDraft draft, List<IngredientDraft> existingOthers, boolean checkSlug) {
        ValidationResult result = catalogValidator.validateSingleIngredient(draft, existingOthers);
        List<FieldError> structural = new ArrayList<>();
        List<FieldError> ambiguous = new ArrayList<>();
        for (Violation v : result.errors()) {
            FieldError err = new FieldError(v.path(), v.code(), v.message());
            if (AMBIGUOUS_ALIAS.equals(v.code())) {
                ambiguous.add(err);
            } else {
                structural.add(err);
            }
        }
        if (checkSlug
                && NameNormalizer.hasText(draft.id())
                && draft.id().codePointCount(0, draft.id().length()) <= CatalogValidator.MAX_ID_LENGTH
                && !isValidCatalogSlug(draft.id())) {
            structural.add(new FieldError(
                    "id", INVALID_ID, "ID danh mục phải gồm 1–64 ký tự a-z, 0-9 hoặc '-'"));
        }
        if (!structural.isEmpty()) {
            List<FieldError> combined = new ArrayList<>(structural.size() + ambiguous.size());
            combined.addAll(structural);
            combined.addAll(ambiguous);
            throw CatalogAdminService.validationFailed(combined);
        }
        if (!ambiguous.isEmpty()) {
            throw CatalogAdminService.ambiguousAlias(ambiguous);
        }
    }

    private void validateRefRequest(RefDraft draft, boolean checkSlug) {
        ValidationResult result = catalogValidator.validateSingleRef(draft);
        List<FieldError> errors = new ArrayList<>();
        for (Violation v : result.errors()) {
            errors.add(new FieldError(v.path(), v.code(), v.message()));
        }
        if (checkSlug
                && NameNormalizer.hasText(draft.id())
                && draft.id().codePointCount(0, draft.id().length()) <= CatalogValidator.MAX_ID_LENGTH
                && !isValidCatalogSlug(draft.id())) {
            errors.add(new FieldError(
                    "id", INVALID_ID, "ID danh mục phải gồm 1–64 ký tự a-z, 0-9 hoặc '-'"));
        }
        if (!errors.isEmpty()) {
            throw CatalogAdminService.validationFailed(errors);
        }
    }

    private static void validateVersionAndPathId(Long version, String bodyId, String pathId) {
        List<FieldError> preErrors = new ArrayList<>();
        if (version == null) {
            preErrors.add(new FieldError("version", REQUIRED, "Thiếu version để kiểm tra xung đột"));
        } else if (version < 0) {
            preErrors.add(new FieldError(
                    "version", com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER, "version phải >= 0"));
        }
        if (bodyId != null && !bodyId.equals(pathId)) {
            preErrors.add(new FieldError("id", INVALID_ID, "ID trong body phải khớp đường dẫn"));
        }
        if (!preErrors.isEmpty()) {
            throw CatalogAdminService.validationFailed(preErrors);
        }
    }

    private static void validatePaginationBounds(int page, int size) {
        if (page < 0 || size <= 0 || (long) page * (long) size > Integer.MAX_VALUE) {
            throw CatalogAdminService.validationFailed(List.of(new FieldError(
                    "page", LIMIT_EXCEEDED, "page * size không được vượt quá " + Integer.MAX_VALUE)));
        }
    }

    private void flushWithOptimisticLockCheck() {
        try {
            entityManager.flush();
        } catch (OptimisticLockingFailureException | OptimisticLockException | StaleStateException ex) {
            throw CatalogAdminService.staleVersion();
        }
    }

    static boolean isOptimisticLockFailure(Throwable ex) {
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable cur = ex; cur != null && visited.add(cur); cur = cur.getCause()) {
            if (cur instanceof OptimisticLockingFailureException
                    || cur instanceof OptimisticLockException
                    || cur instanceof StaleStateException) {
                return true;
            }
        }
        return false;
    }

    private static RuntimeException mapCatalogWriteConstraint(
            RuntimeException ex, CatalogKind kind, String id) {
        if (isConstraintViolation(ex, "23505", kind.pkConstraint())) {
            return CatalogAdminService.duplicateId(kind, id);
        }
        if (kind == CatalogKind.INGREDIENT
                && isConstraintViolation(ex, "23505", "uq_ingredient_alias_lower")) {
            return CatalogAdminService.ambiguousAlias(List.of(new FieldError(
                    "aliases",
                    AMBIGUOUS_ALIAS,
                    "Tên hoặc alias bị trùng sau chuẩn hóa với nguyên liệu khác")));
        }
        return ex;
    }

    static boolean isConstraintViolation(Throwable ex, String expectedSqlState, String expectedConstraint) {
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable cur = ex; cur != null && visited.add(cur); cur = cur.getCause()) {
            if (cur instanceof ConstraintViolationException cve) {
                SQLException sqlEx = cve.getSQLException();
                String sqlState = sqlEx != null ? sqlEx.getSQLState() : cve.getSQLState();
                String constraint = normalizeConstraintName(cve.getConstraintName());
                if (expectedSqlState.equals(sqlState) && expectedConstraint.equalsIgnoreCase(constraint)) {
                    return true;
                }
            }
            if (cur instanceof SQLException sqlEx && expectedSqlState.equals(sqlEx.getSQLState())) {
                String msg = sqlEx.getMessage();
                if (msg != null && msg.toLowerCase(Locale.ROOT).contains(expectedConstraint.toLowerCase(Locale.ROOT))) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String normalizeConstraintName(String raw) {
        if (raw == null) {
            return null;
        }
        String unquoted = raw.replace("\"", "").trim();
        int dot = unquoted.lastIndexOf('.');
        return dot >= 0 ? unquoted.substring(dot + 1) : unquoted;
    }

    static boolean isValidCatalogSlug(String id) {
        return id != null && CATALOG_SLUG_PATTERN.matcher(id).matches();
    }

    private static String toLikePattern(String q) {
        if (!NameNormalizer.hasText(q)) {
            return null;
        }
        String normalized = NameNormalizer.normalize(q);
        return "%" + normalized.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    static List<String> cleanAndDedupeAliases(Collection<String> rawAliases) {
        if (rawAliases == null || rawAliases.isEmpty()) {
            return List.of();
        }
        Set<String> seenNorm = new HashSet<>();
        Set<String> seenLower = new HashSet<>();
        List<String> result = new ArrayList<>();
        for (String raw : rawAliases) {
            String trimmed = NameNormalizer.trimEcma(raw);
            String normKey = NameNormalizer.normalize(trimmed);
            String lowerKey = trimmed.toLowerCase(Locale.ROOT);
            if (!seenNorm.contains(normKey) && !seenLower.contains(lowerKey)) {
                seenNorm.add(normKey);
                seenLower.add(lowerKey);
                result.add(trimmed);
            }
        }
        return result;
    }

    private static IngredientDraft toIngredientDraft(String id, IngredientAdminRequest req) {
        LocalizedName name = req.name() == null
                ? null
                : new LocalizedName(req.name().vi(), req.name().en());
        return new IngredientDraft(id, name, req.aliases(), req.defaultAvailable());
    }

    private static IngredientDraft toIngredientDraft(Ingredient entity) {
        return new IngredientDraft(
                entity.getId(),
                new LocalizedName(entity.getNameVi(), entity.getNameEn()),
                List.copyOf(entity.getAliases()),
                entity.isDefaultAvailable());
    }

    private static RefDraft toRefDraft(String id, LocalizedNameInput input) {
        LocalizedName name = input == null ? null : new LocalizedName(input.vi(), input.en());
        return new RefDraft(id, name);
    }

    private static IngredientAdminDto toIngredientDto(
            Ingredient entity, long recipeCount, List<String> warnings) {
        return new IngredientAdminDto(
                entity.getId(),
                new Name(entity.getNameVi(), entity.getNameEn()),
                entity.getAliases().stream().sorted().toList(),
                entity.isDefaultAvailable(),
                recipeCount,
                entity.getVersion(),
                warnings);
    }

    private static RefAdminDto toRefDto(Unit entity, long recipeCount) {
        return new RefAdminDto(
                entity.getId(),
                new Name(entity.getNameVi(), entity.getNameEn()),
                recipeCount,
                entity.getVersion());
    }

    private static RefAdminDto toRefDto(Cuisine entity, long recipeCount) {
        return new RefAdminDto(
                entity.getId(),
                new Name(entity.getNameVi(), entity.getNameEn()),
                recipeCount,
                entity.getVersion());
    }

    private static Map<String, Object> snapshotIngredient(Ingredient e) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", e.getId());
        map.put("nameVi", e.getNameVi());
        map.put("nameEn", e.getNameEn());
        map.put("defaultAvailable", e.isDefaultAvailable());
        map.put("aliases", e.getAliases().stream().sorted().toList());
        map.put("version", e.getVersion());
        return map;
    }

    private static Map<String, Object> snapshotUnit(Unit u) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", u.getId());
        map.put("nameVi", u.getNameVi());
        map.put("nameEn", u.getNameEn());
        map.put("version", u.getVersion());
        return map;
    }

    private static Map<String, Object> snapshotCuisine(Cuisine c) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", c.getId());
        map.put("nameVi", c.getNameVi());
        map.put("nameEn", c.getNameEn());
        map.put("version", c.getVersion());
        return map;
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize catalog audit payload", ex);
        }
    }
}
