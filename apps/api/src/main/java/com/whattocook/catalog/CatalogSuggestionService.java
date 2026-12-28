package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminDto;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminRequest;
import com.whattocook.catalog.CatalogAdminController.LocalizedNameInput;
import com.whattocook.catalog.CatalogAdminController.RefAdminDto;
import com.whattocook.catalog.CatalogAdminController.RefAdminRequest;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.importer.JsonImportService;
import com.whattocook.post.PostQuerySupport;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

/**
 * Nghiệp vụ đề xuất nguyên liệu mới & góp ý tên nguyên liệu/đơn vị (T40 · US-06, US-19, US-20, US-23, Q06, Q09).
 *
 * <p>Lock order (cùng nhóm với {@code post -> comment -> report -> advisory}):
 * {@code catalog target (CATALOG_ADVISORY_LOCK_KEY + target row FOR UPDATE) -> catalog_suggestion row(s) FOR UPDATE}.
 * Không giữ kết nối ngoài transaction khi áp dụng vào danh mục qua {@link CatalogAdminService}.
 */
@Service
public class CatalogSuggestionService {

    public static final String KIND_NEW_INGREDIENT = "new_ingredient";
    public static final String KIND_RENAME_INGREDIENT = "rename_ingredient";
    public static final String KIND_RENAME_UNIT = "rename_unit";

    public static final String STATUS_OPEN = "open";
    public static final String STATUS_ACCEPTED = "accepted";
    public static final String STATUS_REJECTED = "rejected";
    public static final String STATUS_OBSOLETE = "obsolete";

    private static final Set<String> ALLOWED_KINDS =
            Set.of(KIND_NEW_INGREDIENT, KIND_RENAME_INGREDIENT, KIND_RENAME_UNIT);
    private static final Set<String> ALLOWED_STATUSES =
            Set.of(STATUS_OPEN, STATUS_ACCEPTED, STATUS_REJECTED, STATUS_OBSOLETE);
    private static final Set<String> ALLOWED_LANGS = Set.of("vi", "en");

    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 50;
    private static final int MAX_NOTE_LENGTH = 500;
    private static final int MAX_SLUG_BASE_LENGTH = 52;
    private static final long MAX_CURSOR_EPOCH_SECOND = 253_402_300_799L;
    private static final Pattern COMBINING_MARKS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");
    private static final Pattern NON_SLUG_CHARS = Pattern.compile("[^a-z0-9]+");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    public record Receipt(long id, String status, String kind) {}

    public record Submission(Receipt receipt, boolean created) {}

    public record MemberSuggestionItem(
            long id,
            String kind,
            String targetId,
            String lang,
            String proposedValue,
            String proposedValueEn,
            String status,
            String decisionNote,
            Instant resolvedAt,
            Instant createdAt,
            String approvedValue) {}

    public record MemberPage(List<MemberSuggestionItem> items, String nextCursor, boolean hasMore) {}

    public record SubmitterInfo(Long id, String displayName) {}

    public record TargetSnapshot(String id, String nameVi, String nameEn, long version) {}

    public record AdminSuggestionItem(
            long id,
            String kind,
            String targetId,
            String lang,
            String proposedValue,
            String proposedValueEn,
            String baseValue,
            Long baseVersion,
            String status,
            String decisionNote,
            String approvedValue,
            Instant resolvedAt,
            Instant createdAt,
            long duplicateOpenCount,
            SubmitterInfo submitter) {}

    public record AdminPage(List<AdminSuggestionItem> items, String nextCursor, boolean hasMore) {}

    public record AdminSuggestionDetail(
            long id,
            String kind,
            String targetId,
            String lang,
            String proposedValue,
            String proposedValueEn,
            String baseValue,
            Long baseVersion,
            String status,
            String decisionNote,
            String approvedValue,
            Instant resolvedAt,
            Instant createdAt,
            TargetSnapshot target,
            boolean stale,
            long duplicateOpenCount,
            SubmitterInfo submitter) {}

    public record DecisionResult(
            long id, String status, String approvedValue, String createdTargetId, Instant resolvedAt) {}

    public record Cursor(Instant time, long id) {}

    private record SuggestionRow(
            long id,
            Long submitterMemberId,
            String submitterDisplayName,
            String kind,
            String targetId,
            String lang,
            String proposedValue,
            String proposedValueEn,
            String baseValue,
            Long baseVersion,
            String status,
            String decisionNote,
            String approvedValue,
            Instant resolvedAt,
            Instant createdAt,
            String normalizedKey) {}

    private final NamedParameterJdbcTemplate jdbc;
    private final IngredientRepository ingredients;
    private final UnitRepository units;
    private final CatalogValidator catalogValidator;
    private final CatalogAdminService catalogAdminService;
    private final AuditService auditService;
    private final CatalogSuggestionRateLimiter limiter;
    private final ObjectMapper objectMapper;
    private final int maxOpen;

    public CatalogSuggestionService(
            NamedParameterJdbcTemplate jdbc,
            IngredientRepository ingredients,
            UnitRepository units,
            CatalogValidator catalogValidator,
            CatalogAdminService catalogAdminService,
            AuditService auditService,
            CatalogSuggestionRateLimiter limiter,
            ObjectMapper objectMapper,
            @Value("${whattocook.catalog.suggestion.max-open}") int maxOpen) {
        if (maxOpen < 1) {
            throw new IllegalArgumentException("whattocook.catalog.suggestion.max-open phải >= 1");
        }
        this.jdbc = jdbc;
        this.ingredients = ingredients;
        this.units = units;
        this.catalogValidator = catalogValidator;
        this.catalogAdminService = catalogAdminService;
        this.auditService = auditService;
        this.limiter = limiter;
        this.objectMapper = objectMapper;
        this.maxOpen = maxOpen;
    }

    @Transactional(rollbackFor = Exception.class)
    public Submission submitNewIngredient(long memberId, Map<String, Object> input) {
        if (input == null || !Set.of("nameVi", "nameEn").containsAll(input.keySet())) {
            throw invalidField("body", INVALID_PARAMETER, "Dữ liệu gửi lên không hợp lệ");
        }
        String nameVi = cleanName(input.get("nameVi"), "nameVi", CatalogValidator.MAX_INGREDIENT_NAME_LENGTH);
        String nameEn = cleanName(input.get("nameEn"), "nameEn", CatalogValidator.MAX_INGREDIENT_NAME_LENGTH);

        List<Ingredient> existingIngredients = ingredients.findAllWithAliases();
        String collidingId = findCollidingIngredientId(nameVi, nameEn, existingIngredients);
        if (collidingId != null) {
            throw alreadyExistsSubmit(collidingId);
        }

        String normalizedKey = NameNormalizer.normalize(nameVi);
        lockVerifiedMember(memberId);

        Long existingOpenId = jdbc.query(
                """
                SELECT id FROM catalog_suggestion
                WHERE submitter_member_id = :member
                  AND kind = :kind
                  AND target_id IS NULL
                  AND lang IS NULL
                  AND normalized_key = :normalizedKey
                  AND status = 'open'
                """,
                Map.of("member", memberId, "kind", KIND_NEW_INGREDIENT, "normalizedKey", normalizedKey),
                rs -> rs.next() ? rs.getLong(1) : null);
        if (existingOpenId != null) {
            return new Submission(new Receipt(existingOpenId, STATUS_OPEN, KIND_NEW_INGREDIENT), false);
        }

        enforceLimitsAndAcquireQuota(memberId);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("member", memberId)
                .addValue("kind", KIND_NEW_INGREDIENT)
                .addValue("proposedValue", nameVi)
                .addValue("proposedValueEn", nameEn)
                .addValue("normalizedKey", normalizedKey);
        long id = Objects.requireNonNull(jdbc.queryForObject(
                """
                INSERT INTO catalog_suggestion (
                    submitter_member_id, kind, proposed_value, proposed_value_en, normalized_key
                ) VALUES (
                    :member, :kind, :proposedValue, :proposedValueEn, :normalizedKey
                ) RETURNING id
                """,
                params,
                Long.class));
        return new Submission(new Receipt(id, STATUS_OPEN, KIND_NEW_INGREDIENT), true);
    }

    @Transactional(rollbackFor = Exception.class)
    public Submission submitRename(
            long memberId, String kind, String targetId, Map<String, Object> input) {
        if (!KIND_RENAME_INGREDIENT.equals(kind) && !KIND_RENAME_UNIT.equals(kind)) {
            throw new IllegalArgumentException("Unsupported rename kind: " + kind);
        }
        if (input == null || !Set.of("lang", "value").containsAll(input.keySet())) {
            throw invalidField("body", INVALID_PARAMETER, "Dữ liệu gửi lên không hợp lệ");
        }
        if (!(input.get("lang") instanceof String lang) || !ALLOWED_LANGS.contains(lang)) {
            throw invalidField("lang", INVALID_PARAMETER, "Ngôn ngữ phải là vi hoặc en");
        }
        int maxLen = KIND_RENAME_INGREDIENT.equals(kind)
                ? CatalogValidator.MAX_INGREDIENT_NAME_LENGTH
                : CatalogValidator.MAX_REF_NAME_LENGTH;
        String value = cleanName(input.get("value"), "value", maxLen);

        if (!CatalogAdminService.isLookupCandidate(targetId)) {
            throw targetNotFound(kind);
        }

        TargetSnapshot target = loadTargetSnapshot(kind, targetId);
        if (target == null) {
            throw targetNotFound(kind);
        }

        String currentValue = "vi".equals(lang) ? target.nameVi() : target.nameEn();
        String normalizedKey = NameNormalizer.normalize(value);
        if (normalizedKey.equals(NameNormalizer.normalize(currentValue))) {
            throw problem(HttpStatus.BAD_REQUEST, "NO_CHANGE", "Giá trị đề xuất không thay đổi so với hiện tại.");
        }

        lockVerifiedMember(memberId);

        Long existingOpenId = jdbc.query(
                """
                SELECT id FROM catalog_suggestion
                WHERE submitter_member_id = :member
                  AND kind = :kind
                  AND target_id = :targetId
                  AND lang = :lang
                  AND normalized_key = :normalizedKey
                  AND status = 'open'
                """,
                Map.of(
                        "member", memberId,
                        "kind", kind,
                        "targetId", targetId,
                        "lang", lang,
                        "normalizedKey", normalizedKey),
                rs -> rs.next() ? rs.getLong(1) : null);
        if (existingOpenId != null) {
            return new Submission(new Receipt(existingOpenId, STATUS_OPEN, kind), false);
        }

        enforceLimitsAndAcquireQuota(memberId);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("member", memberId)
                .addValue("kind", kind)
                .addValue("targetId", targetId)
                .addValue("lang", lang)
                .addValue("proposedValue", value)
                .addValue("baseValue", currentValue)
                .addValue("baseVersion", target.version())
                .addValue("normalizedKey", normalizedKey);
        long id = Objects.requireNonNull(jdbc.queryForObject(
                """
                INSERT INTO catalog_suggestion (
                    submitter_member_id, kind, target_id, lang, proposed_value, base_value, base_version, normalized_key
                ) VALUES (
                    :member, :kind, :targetId, :lang, :proposedValue, :baseValue, :baseVersion, :normalizedKey
                ) RETURNING id
                """,
                params,
                Long.class));
        return new Submission(new Receipt(id, STATUS_OPEN, kind), true);
    }

    @Transactional(readOnly = true)
    public MemberPage listMine(long memberId, String rawCursor, String rawSize) {
        int limit = parseSize(rawSize);
        Cursor cursor = rawCursor == null ? null : decodeCursor(rawCursor);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("member", memberId)
                .addValue("limit", limit + 1);
        String afterClause = "";
        if (cursor != null) {
            params.addValue("time", Timestamp.from(cursor.time()));
            params.addValue("id", cursor.id());
            afterClause = " AND (s.created_at, s.id) < (:time, :id)";
        }

        List<SuggestionRow> found = jdbc.query(
                """
                SELECT s.*, NULL::text AS submitter_display_name
                FROM catalog_suggestion s
                WHERE s.submitter_member_id = :member
                """ + afterClause + """
                ORDER BY s.created_at DESC, s.id DESC
                LIMIT :limit
                """,
                params,
                (rs, n) -> mapRow(rs));

        boolean hasMore = found.size() > limit;
        List<SuggestionRow> slice = found.subList(0, Math.min(limit, found.size()));
        List<MemberSuggestionItem> items = slice.stream()
                .map(r -> new MemberSuggestionItem(
                        r.id(),
                        r.kind(),
                        r.targetId(),
                        r.lang(),
                        r.proposedValue(),
                        r.proposedValueEn(),
                        r.status(),
                        STATUS_REJECTED.equals(r.status()) ? r.decisionNote() : null,
                        r.resolvedAt(),
                        r.createdAt(),
                        STATUS_ACCEPTED.equals(r.status()) ? r.approvedValue() : null))
                .toList();
        String nextCursor = hasMore && !slice.isEmpty()
                ? encodeCursor(slice.getLast().createdAt(), slice.getLast().id())
                : null;
        return new MemberPage(items, nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public AdminPage listAdmin(String rawStatus, String rawKind, String rawCursor, String rawSize) {
        String status = rawStatus == null ? STATUS_OPEN : rawStatus;
        if (!ALLOWED_STATUSES.contains(status)) {
            throw invalidField("status", INVALID_PARAMETER, "Trạng thái không hợp lệ");
        }
        if (rawKind != null && !ALLOWED_KINDS.contains(rawKind)) {
            throw invalidField("kind", INVALID_PARAMETER, "Loại đề xuất không hợp lệ");
        }
        int limit = parseSize(rawSize);
        Cursor cursor = rawCursor == null ? null : decodeCursor(rawCursor);
        boolean open = STATUS_OPEN.equals(status);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("status", status)
                .addValue("limit", limit + 1);
        StringBuilder where = new StringBuilder(" WHERE s.status = :status");
        if (rawKind != null) {
            where.append(" AND s.kind = :kind");
            params.addValue("kind", rawKind);
        }
        if (cursor != null) {
            params.addValue("time", Timestamp.from(cursor.time()));
            params.addValue("id", cursor.id());
            where.append(" AND (s.created_at, s.id) ").append(open ? ">" : "<").append(" (:time, :id)");
        }

        String dir = open ? "ASC" : "DESC";
        List<SuggestionRow> found = jdbc.query(
                """
                SELECT s.*, m.display_name AS submitter_display_name
                FROM catalog_suggestion s
                LEFT JOIN member_account m ON m.id = s.submitter_member_id
                """ + where + " ORDER BY s.created_at " + dir + ", s.id " + dir + " LIMIT :limit",
                params,
                (rs, n) -> mapRow(rs));

        boolean hasMore = found.size() > limit;
        List<SuggestionRow> slice = found.subList(0, Math.min(limit, found.size()));

        Map<Long, Long> duplicateCounts = countDuplicateOpenBatch(slice);
        List<AdminSuggestionItem> items = slice.stream()
                .map(r -> new AdminSuggestionItem(
                        r.id(),
                        r.kind(),
                        r.targetId(),
                        r.lang(),
                        r.proposedValue(),
                        r.proposedValueEn(),
                        r.baseValue(),
                        r.baseVersion(),
                        r.status(),
                        r.decisionNote(),
                        r.approvedValue(),
                        r.resolvedAt(),
                        r.createdAt(),
                        duplicateCounts.getOrDefault(r.id(), 0L),
                        submitterInfo(r)))
                .toList();
        String nextCursor = hasMore && !slice.isEmpty()
                ? encodeCursor(slice.getLast().createdAt(), slice.getLast().id())
                : null;
        return new AdminPage(items, nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public AdminSuggestionDetail getAdminDetail(long id) {
        SuggestionRow row = loadSuggestionById(id);
        if (row == null) {
            throw suggestionNotFound();
        }
        TargetSnapshot target = null;
        boolean stale;
        if (KIND_NEW_INGREDIENT.equals(row.kind())) {
            stale = findCollidingIngredientId(
                    row.proposedValue(), row.proposedValueEn(), ingredients.findAllWithAliases()) != null;
        } else {
            target = loadTargetSnapshot(row.kind(), row.targetId());
            if (target == null) {
                stale = true;
            } else {
                String currentLangValue = "vi".equals(row.lang()) ? target.nameVi() : target.nameEn();
                stale = !Objects.equals(row.baseVersion(), target.version())
                        || !Objects.equals(row.baseValue(), currentLangValue);
            }
        }
        long duplicateOpenCount = countDuplicateOpenSingle(row);
        return new AdminSuggestionDetail(
                row.id(),
                row.kind(),
                row.targetId(),
                row.lang(),
                row.proposedValue(),
                row.proposedValueEn(),
                row.baseValue(),
                row.baseVersion(),
                row.status(),
                row.decisionNote(),
                row.approvedValue(),
                row.resolvedAt(),
                row.createdAt(),
                target,
                stale,
                duplicateOpenCount,
                submitterInfo(row));
    }

    @Transactional(rollbackFor = Exception.class)
    public DecisionResult decide(long id, Long adminId, String adminUsername, Map<String, Object> input) {
        if (input == null
                || !Set.of("decision", "note").containsAll(input.keySet())
                || !(input.get("decision") instanceof String decision)
                || (!"accept".equals(decision) && !"reject".equals(decision))) {
            throw invalidField("decision", INVALID_PARAMETER, "Quyết định phải là accept hoặc reject");
        }
        boolean reject = "reject".equals(decision);
        String note = cleanNote(input.get("note"), reject);

        if (reject) {
            SuggestionRow row = lockSuggestionById(id);
            if (row == null) {
                throw suggestionNotFound();
            }
            if (!STATUS_OPEN.equals(row.status())) {
                throw alreadyDecided(row);
            }
            Instant resolvedAt = Objects.requireNonNull(jdbc.queryForObject(
                    """
                    UPDATE catalog_suggestion
                    SET status = 'rejected',
                        decision_note = :note,
                        resolved_by = :adminId,
                        resolved_at = clock_timestamp()
                    WHERE id = :id AND status = 'open'
                    RETURNING resolved_at
                    """,
                    new MapSqlParameterSource().addValue("id", id).addValue("note", note).addValue("adminId", adminId),
                    Timestamp.class)).toInstant();

            Map<String, Object> auditDetail = new LinkedHashMap<>();
            auditDetail.put("suggestionId", id);
            auditDetail.put("kind", row.kind());
            auditDetail.put("decision", "reject");
            auditDetail.put("targetId", row.targetId());
            auditDetail.put("lang", row.lang());
            auditDetail.put("note", note);
            auditService.record(
                    adminUsername, "SUGGESTION_REJECT", "catalog_suggestion", Long.toString(id), toJson(auditDetail));
            return new DecisionResult(id, STATUS_REJECTED, null, null, resolvedAt);
        }

        // Accept: lock catalog target BEFORE locking suggestion row (lock order: catalog target -> suggestion).
        SuggestionRow meta = loadSuggestionById(id);
        if (meta == null) {
            throw suggestionNotFound();
        }
        lockCatalogTargetForAccept(meta.kind(), meta.targetId());

        SuggestionRow row = lockSuggestionById(id);
        if (row == null) {
            throw suggestionNotFound();
        }
        if (!STATUS_OPEN.equals(row.status())) {
            throw alreadyDecided(row);
        }

        if (KIND_NEW_INGREDIENT.equals(row.kind())) {
            return applyAcceptNewIngredient(row, adminId, adminUsername);
        }
        return applyAcceptRename(row, adminId, adminUsername);
    }

    @Transactional(rollbackFor = Exception.class)
    public DecisionResult markObsolete(long id, Long adminId, String adminUsername) {
        SuggestionRow row = lockSuggestionById(id);
        if (row == null) {
            throw suggestionNotFound();
        }
        if (!STATUS_OPEN.equals(row.status())) {
            throw alreadyDecided(row);
        }
        Instant resolvedAt = Objects.requireNonNull(jdbc.queryForObject(
                """
                UPDATE catalog_suggestion
                SET status = 'obsolete',
                    resolved_by = :adminId,
                    resolved_at = clock_timestamp()
                WHERE id = :id AND status = 'open'
                RETURNING resolved_at
                """,
                new MapSqlParameterSource().addValue("id", id).addValue("adminId", adminId),
                Timestamp.class)).toInstant();

        Map<String, Object> auditDetail = new LinkedHashMap<>();
        auditDetail.put("suggestionId", id);
        auditDetail.put("kind", row.kind());
        auditDetail.put("decision", "obsolete");
        auditDetail.put("targetId", row.targetId());
        auditDetail.put("lang", row.lang());
        auditService.record(
                adminUsername, "SUGGESTION_OBSOLETE", "catalog_suggestion", Long.toString(id), toJson(auditDetail));
        return new DecisionResult(id, STATUS_OBSOLETE, null, null, resolvedAt);
    }

    private DecisionResult applyAcceptNewIngredient(SuggestionRow row, Long adminId, String adminUsername) {
        List<Ingredient> existingIngredients = ingredients.findAllWithAliases();
        String slug = generateIngredientSlug(
                row.proposedValueEn(), row.proposedValue(), candidate -> existsSlug(candidate, existingIngredients));

        IngredientAdminDto created;
        try {
            created = catalogAdminService.createIngredient(
                    adminUsername,
                    new IngredientAdminRequest(
                            slug,
                            new LocalizedNameInput(row.proposedValue(), row.proposedValueEn()),
                            List.of(),
                            false,
                            null));
        } catch (ErrorResponseException ex) {
            Object code = ex.getBody().getProperties() != null ? ex.getBody().getProperties().get("code") : null;
            if (AMBIGUOUS_ALIAS.equals(code) || DUPLICATE_ID.equals(code)) {
                String collidingId = findCollidingIngredientId(
                        row.proposedValue(), row.proposedValueEn(), existingIngredients);
                TargetSnapshot current = collidingId == null ? null : loadTargetSnapshotFromList(collidingId, existingIngredients);
                throw conflictWithCurrent("ALREADY_EXISTS", "Nguyên liệu đã tồn tại trong danh mục.", current);
            }
            throw ex;
        }

        String approvedValue = created.name().vi() + " / " + created.name().en();
        Instant resolvedAt = markSuggestionAccepted(row.id(), approvedValue, adminId);

        String normVi = NameNormalizer.normalize(created.name().vi());
        String normEn = NameNormalizer.normalize(created.name().en());
        List<Map<String, Object>> otherOpen = jdbc.queryForList(
                """
                SELECT id, proposed_value_en, normalized_key
                FROM catalog_suggestion
                WHERE kind = 'new_ingredient' AND status = 'open' AND id <> :id
                ORDER BY id ASC
                FOR UPDATE
                """,
                Map.of("id", row.id()));
        int autoAccepted = 0;
        int autoObsoleted = 0;
        for (Map<String, Object> other : otherOpen) {
            long otherId = ((Number) other.get("id")).longValue();
            String otherKey = (String) other.get("normalized_key");
            String otherEn = (String) other.get("proposed_value_en");
            boolean sameVi = normVi.equals(otherKey);
            boolean sameEn = otherEn != null && normEn.equals(NameNormalizer.normalize(otherEn));
            if (sameVi && sameEn) {
                markSuggestionAccepted(otherId, approvedValue, adminId);
                autoAccepted++;
            } else if (sameVi || sameEn) {
                markSuggestionObsolete(otherId, adminId);
                autoObsoleted++;
            }
        }

        Map<String, Object> afterMap = new LinkedHashMap<>();
        afterMap.put("id", created.id());
        afterMap.put("nameVi", created.name().vi());
        afterMap.put("nameEn", created.name().en());
        afterMap.put("defaultAvailable", created.defaultAvailable());
        afterMap.put("version", created.version());

        Map<String, Object> auditDetail = new LinkedHashMap<>();
        auditDetail.put("suggestionId", row.id());
        auditDetail.put("kind", row.kind());
        auditDetail.put("decision", "accept");
        auditDetail.put("createdTargetId", created.id());
        auditDetail.put("before", null);
        auditDetail.put("after", afterMap);
        auditDetail.put("autoAccepted", autoAccepted);
        auditDetail.put("autoObsoleted", autoObsoleted);
        auditService.record(
                adminUsername, "SUGGESTION_ACCEPT", "catalog_suggestion", Long.toString(row.id()), toJson(auditDetail));

        return new DecisionResult(row.id(), STATUS_ACCEPTED, approvedValue, created.id(), resolvedAt);
    }

    private DecisionResult applyAcceptRename(SuggestionRow row, Long adminId, String adminUsername) {
        TargetSnapshot current = loadTargetSnapshot(row.kind(), row.targetId());
        if (current == null) {
            throw conflictWithCurrent("STALE", "Mục danh mục không còn tồn tại.", null);
        }
        if (!Objects.equals(row.baseVersion(), current.version())) {
            throw conflictWithCurrent("STALE", "Dữ liệu mục tiêu đã thay đổi trước khi duyệt.", current);
        }

        String updatedVi = "vi".equals(row.lang()) ? row.proposedValue() : current.nameVi();
        String updatedEn = "en".equals(row.lang()) ? row.proposedValue() : current.nameEn();
        LocalizedNameInput updatedName = new LocalizedNameInput(updatedVi, updatedEn);

        long newVersion;
        if (KIND_RENAME_INGREDIENT.equals(row.kind())) {
            IngredientAdminDto currentIng;
            try {
                currentIng = catalogAdminService.getIngredient(row.targetId());
            } catch (ErrorResponseException ex) {
                throw conflictWithCurrent("STALE", "Mục danh mục không còn tồn tại.", null);
            }
            try {
                IngredientAdminDto updated = catalogAdminService.updateIngredient(
                        adminUsername,
                        row.targetId(),
                        new IngredientAdminRequest(
                                row.targetId(),
                                updatedName,
                                currentIng.aliases(),
                                currentIng.defaultAvailable(),
                                row.baseVersion()));
                newVersion = updated.version();
            } catch (ErrorResponseException ex) {
                throw translateCatalogUpdateError(ex, current);
            }
        } else {
            try {
                RefAdminDto updated = catalogAdminService.updateUnit(
                        adminUsername,
                        row.targetId(),
                        new RefAdminRequest(row.targetId(), updatedName, row.baseVersion()));
                newVersion = updated.version();
            } catch (ErrorResponseException ex) {
                throw translateCatalogUpdateError(ex, current);
            }
        }

        String approvedValue = row.proposedValue();
        Instant resolvedAt = markSuggestionAccepted(row.id(), approvedValue, adminId);

        List<Map<String, Object>> otherOpen = jdbc.queryForList(
                """
                SELECT id, normalized_key
                FROM catalog_suggestion
                WHERE kind = :kind
                  AND target_id = :targetId
                  AND lang = :lang
                  AND status = 'open'
                  AND id <> :id
                ORDER BY id ASC
                FOR UPDATE
                """,
                Map.of(
                        "kind", row.kind(),
                        "targetId", row.targetId(),
                        "lang", row.lang(),
                        "id", row.id()));
        int autoAccepted = 0;
        int autoObsoleted = 0;
        for (Map<String, Object> other : otherOpen) {
            long otherId = ((Number) other.get("id")).longValue();
            String otherKey = (String) other.get("normalized_key");
            if (row.normalizedKey().equals(otherKey)) {
                markSuggestionAccepted(otherId, approvedValue, adminId);
                autoAccepted++;
            } else {
                markSuggestionObsolete(otherId, adminId);
                autoObsoleted++;
            }
        }

        Map<String, Object> beforeMap = Map.of(
                "nameVi", current.nameVi(), "nameEn", current.nameEn(), "version", current.version());
        Map<String, Object> afterMap = Map.of(
                "nameVi", updatedVi, "nameEn", updatedEn, "version", newVersion);

        Map<String, Object> auditDetail = new LinkedHashMap<>();
        auditDetail.put("suggestionId", row.id());
        auditDetail.put("kind", row.kind());
        auditDetail.put("decision", "accept");
        auditDetail.put("targetId", row.targetId());
        auditDetail.put("lang", row.lang());
        auditDetail.put("before", beforeMap);
        auditDetail.put("after", afterMap);
        auditDetail.put("autoAccepted", autoAccepted);
        auditDetail.put("autoObsoleted", autoObsoleted);
        auditService.record(
                adminUsername, "SUGGESTION_ACCEPT", "catalog_suggestion", Long.toString(row.id()), toJson(auditDetail));

        return new DecisionResult(row.id(), STATUS_ACCEPTED, approvedValue, null, resolvedAt);
    }

    private ErrorResponseException translateCatalogUpdateError(ErrorResponseException ex, TargetSnapshot current) {
        Object code = ex.getBody().getProperties() != null ? ex.getBody().getProperties().get("code") : null;
        if ("STALE_VERSION".equals(code)) {
            return conflictWithCurrent("STALE", "Dữ liệu mục tiêu đã thay đổi trước khi duyệt.", current);
        }
        if (AMBIGUOUS_ALIAS.equals(code)) {
            return conflictWithCurrent("ALREADY_EXISTS", "Tên mới bị trùng với nguyên liệu khác.", current);
        }
        return ex;
    }

    private Instant markSuggestionAccepted(long id, String approvedValue, Long adminId) {
        return Objects.requireNonNull(jdbc.queryForObject(
                """
                UPDATE catalog_suggestion
                SET status = 'accepted',
                    approved_value = :approvedValue,
                    resolved_by = :adminId,
                    resolved_at = clock_timestamp()
                WHERE id = :id AND status = 'open'
                RETURNING resolved_at
                """,
                new MapSqlParameterSource()
                        .addValue("id", id)
                        .addValue("approvedValue", approvedValue)
                        .addValue("adminId", adminId),
                Timestamp.class)).toInstant();
    }

    private void markSuggestionObsolete(long id, Long adminId) {
        jdbc.update(
                """
                UPDATE catalog_suggestion
                SET status = 'obsolete',
                    resolved_by = :adminId,
                    resolved_at = clock_timestamp()
                WHERE id = :id AND status = 'open'
                """,
                new MapSqlParameterSource().addValue("id", id).addValue("adminId", adminId));
    }

    private void lockCatalogTargetForAccept(String kind, String targetId) {
        if (KIND_NEW_INGREDIENT.equals(kind) || KIND_RENAME_INGREDIENT.equals(kind)) {
            jdbc.queryForObject(
                    "SELECT CAST(pg_advisory_xact_lock(:key) AS text)",
                    Map.of("key", JsonImportService.CATALOG_ADVISORY_LOCK_KEY),
                    String.class);
        }
        if (KIND_RENAME_INGREDIENT.equals(kind) && targetId != null) {
            jdbc.queryForList(
                    "SELECT id FROM ingredient WHERE id = :id FOR UPDATE",
                    Map.of("id", targetId),
                    String.class);
        } else if (KIND_RENAME_UNIT.equals(kind) && targetId != null) {
            jdbc.queryForList(
                    "SELECT id FROM unit WHERE id = :id FOR UPDATE",
                    Map.of("id", targetId),
                    String.class);
        }
    }

    private void lockVerifiedMember(long memberId) {
        List<Instant> verified = jdbc.query(
                "SELECT verified_at FROM member_account WHERE id = :member FOR UPDATE",
                Map.of("member", memberId),
                (rs, n) -> {
                    Timestamp ts = rs.getTimestamp(1);
                    return ts == null ? null : ts.toInstant();
                });
        if (verified.isEmpty() || verified.getFirst() == null) {
            throw problem(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Tài khoản chưa xác minh hoặc không còn hiệu lực.");
        }
    }

    private void enforceLimitsAndAcquireQuota(long memberId) {
        long openCount = Objects.requireNonNull(jdbc.queryForObject(
                "SELECT COUNT(*) FROM catalog_suggestion WHERE submitter_member_id = :member AND status = 'open'",
                Map.of("member", memberId),
                Long.class));
        if (openCount >= maxOpen) {
            ErrorResponseException ex = problem(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "TOO_MANY_OPEN_SUGGESTIONS",
                    "Bạn đã đạt giới hạn tối đa " + maxOpen + " đề xuất đang chờ duyệt.");
            ex.getHeaders().set(HttpHeaders.RETRY_AFTER, "3600");
            throw ex;
        }
        limiter.acquire(memberId);
    }

    private String findCollidingIngredientId(String nameVi, String nameEn, List<Ingredient> existingIngredients) {
        List<IngredientDraft> drafts = existingIngredients.stream()
                .map(i -> new IngredientDraft(
                        i.getId(),
                        new LocalizedName(i.getNameVi(), i.getNameEn()),
                        List.copyOf(i.getAliases()),
                        i.isDefaultAvailable()))
                .toList();
        IngredientDraft candidate = new IngredientDraft(
                "__suggestion_candidate__",
                new LocalizedName(nameVi, nameEn),
                List.of(),
                false);
        ValidationResult validation = catalogValidator.validateSingleIngredient(candidate, drafts);
        boolean hasCollision = validation.errors().stream().anyMatch(v -> AMBIGUOUS_ALIAS.equals(v.code()));
        if (!hasCollision) {
            return null;
        }
        String normVi = NameNormalizer.normalize(nameVi);
        String normEn = NameNormalizer.normalize(nameEn);
        for (Ingredient ing : existingIngredients) {
            if (matchesIngredient(ing, normVi) || matchesIngredient(ing, normEn)) {
                return ing.getId();
            }
        }
        return null;
    }

    private static boolean matchesIngredient(Ingredient ing, String normalizedTarget) {
        if (normalizedTarget.equals(NameNormalizer.normalize(ing.getNameVi()))
                || normalizedTarget.equals(NameNormalizer.normalize(ing.getNameEn()))) {
            return true;
        }
        for (String alias : ing.getAliases()) {
            if (normalizedTarget.equals(NameNormalizer.normalize(alias))) {
                return true;
            }
        }
        return false;
    }

    private static TargetSnapshot loadTargetSnapshotFromList(String id, List<Ingredient> list) {
        for (Ingredient i : list) {
            if (id.equals(i.getId())) {
                return new TargetSnapshot(i.getId(), i.getNameVi(), i.getNameEn(), i.getVersion());
            }
        }
        return null;
    }

    private TargetSnapshot loadTargetSnapshot(String kind, String targetId) {
        if (targetId == null) {
            return null;
        }
        String table = KIND_RENAME_INGREDIENT.equals(kind) ? "ingredient" : "unit";
        return jdbc.query(
                "SELECT id, name_vi, name_en, version FROM " + table + " WHERE id = :id",
                Map.of("id", targetId),
                rs -> rs.next()
                        ? new TargetSnapshot(
                                rs.getString("id"),
                                rs.getString("name_vi"),
                                rs.getString("name_en"),
                                rs.getLong("version"))
                        : null);
    }

    private SuggestionRow loadSuggestionById(long id) {
        List<SuggestionRow> rows = jdbc.query(
                """
                SELECT s.*, m.display_name AS submitter_display_name
                FROM catalog_suggestion s
                LEFT JOIN member_account m ON m.id = s.submitter_member_id
                WHERE s.id = :id
                """,
                Map.of("id", id),
                (rs, n) -> mapRow(rs));
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private SuggestionRow lockSuggestionById(long id) {
        List<SuggestionRow> rows = jdbc.query(
                """
                SELECT s.*, NULL::text AS submitter_display_name
                FROM catalog_suggestion s
                WHERE s.id = :id
                FOR UPDATE OF s
                """,
                Map.of("id", id),
                (rs, n) -> mapRow(rs));
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private Map<Long, Long> countDuplicateOpenBatch(List<SuggestionRow> rows) {
        if (rows.isEmpty()) {
            return Map.of();
        }
        List<Long> ids = rows.stream().map(SuggestionRow::id).toList();
        List<Map<String, Object>> result = jdbc.queryForList(
                """
                SELECT s.id AS sid,
                       (SELECT COUNT(*)
                        FROM catalog_suggestion x
                        WHERE x.status = 'open'
                          AND x.kind = s.kind
                          AND x.target_id IS NOT DISTINCT FROM s.target_id
                          AND x.lang IS NOT DISTINCT FROM s.lang
                          AND x.normalized_key = s.normalized_key
                          AND (s.kind <> 'new_ingredient'
                               OR LOWER(btrim(regexp_replace(normalize(x.proposed_value_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g')))
                                  = LOWER(btrim(regexp_replace(normalize(s.proposed_value_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))))
                       ) AS dup_count
                FROM catalog_suggestion s
                WHERE s.id IN (:ids)
                """,
                Map.of("ids", ids));
        Map<Long, Long> counts = new HashMap<>();
        for (Map<String, Object> row : result) {
            counts.put(((Number) row.get("sid")).longValue(), ((Number) row.get("dup_count")).longValue());
        }
        return counts;
    }

    private long countDuplicateOpenSingle(SuggestionRow row) {
        return countDuplicateOpenBatch(List.of(row)).getOrDefault(row.id(), 0L);
    }

    static String cleanName(Object raw, String field, int maxCodePoints) {
        if (raw == null) {
            throw problem(HttpStatus.BAD_REQUEST, "EMPTY_VALUE", field + " không được để trống");
        }
        if (!(raw instanceof String str)) {
            throw invalidField(field, INVALID_PARAMETER, field + " phải là chuỗi");
        }
        if (containsControlOrFormatOrSurrogate(str)) {
            throw invalidField(field, INVALID_PARAMETER, field + " chứa ký tự điều khiển hoặc định dạng không hợp lệ");
        }
        String collapsed = NameNormalizer.collapseWhitespaceNfc(str);
        if (collapsed.isEmpty()) {
            throw problem(HttpStatus.BAD_REQUEST, "EMPTY_VALUE", field + " không được để trống");
        }
        if (collapsed.codePointCount(0, collapsed.length()) > maxCodePoints) {
            throw invalidField(field, TOO_LONG, field + " vượt quá " + maxCodePoints + " ký tự");
        }
        return collapsed;
    }

    public static String cleanNote(Object raw, boolean required) {
        if (raw == null) {
            if (required) {
                throw invalidField("note", INVALID_PARAMETER, "Lý do từ chối không được để trống");
            }
            return null;
        }
        if (!(raw instanceof String str)) {
            throw invalidField("note", INVALID_PARAMETER, "Ghi chú phải là chuỗi");
        }
        String normalized = str.replace("\r\n", "\n");
        if (containsDisallowedNoteChar(normalized)) {
            throw invalidField("note", INVALID_PARAMETER, "Ghi chú chứa ký tự không hợp lệ");
        }
        String trimmed = Normalizer.normalize(normalized, Normalizer.Form.NFC).strip();
        if (trimmed.codePointCount(0, trimmed.length()) > MAX_NOTE_LENGTH || (required && trimmed.isBlank())) {
            throw invalidField(
                    "note",
                    trimmed.codePointCount(0, trimmed.length()) > MAX_NOTE_LENGTH ? TOO_LONG : INVALID_PARAMETER,
                    "Ghi chú phải có 1–" + MAX_NOTE_LENGTH + " ký tự");
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    public static boolean containsControlOrFormatOrSurrogate(String s) {
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isISOControl(cp)
                    || Character.getType(cp) == Character.FORMAT
                    || Character.getType(cp) == Character.SURROGATE) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsDisallowedNoteChar(String s) {
        for (int i = 0; i < s.length(); ) {
            int cp = s.codePointAt(i);
            i += Character.charCount(cp);
            if ((Character.isISOControl(cp) && cp != '\n' && cp != '\t')
                    || Character.getType(cp) == Character.FORMAT
                    || Character.getType(cp) == Character.SURROGATE
                    || cp == '<'
                    || cp == '>') {
                return true;
            }
        }
        return false;
    }

    static String generateIngredientSlug(String nameEn, String nameVi, Predicate<String> idTaken) {
        String base = toSlugBase(nameEn);
        if (base.isEmpty()) {
            base = toSlugBase(nameVi);
        }
        if (base.isEmpty()) {
            base = "ingredient";
        }
        if (base.length() > MAX_SLUG_BASE_LENGTH) {
            base = trimDashes(base.substring(0, MAX_SLUG_BASE_LENGTH));
            if (base.isEmpty()) {
                base = "ingredient";
            }
        }
        if (!idTaken.test(base) && CatalogAdminTxService.isValidCatalogSlug(base)) {
            return base;
        }
        for (int i = 2; i <= 99; i++) {
            String candidate = base + "-" + i;
            if (candidate.length() <= CatalogValidator.MAX_ID_LENGTH
                    && CatalogAdminTxService.isValidCatalogSlug(candidate)
                    && !idTaken.test(candidate)) {
                return candidate;
            }
        }
        byte[] randomBytes = new byte[5];
        SECURE_RANDOM.nextBytes(randomBytes);
        String prefix = base.substring(0, Math.min(base.length(), 50));
        prefix = trimDashes(prefix);
        if (prefix.isEmpty()) {
            prefix = "ingredient";
        }
        return prefix + "-" + HexFormat.of().formatHex(randomBytes);
    }

    private static boolean existsSlug(String candidate, List<Ingredient> existingIngredients) {
        for (Ingredient ing : existingIngredients) {
            if (candidate.equals(ing.getId())) {
                return true;
            }
        }
        return false;
    }

    private static String toSlugBase(String raw) {
        if (raw == null) {
            return "";
        }
        String nfd = Normalizer.normalize(raw, Normalizer.Form.NFD);
        String stripped = COMBINING_MARKS.matcher(nfd).replaceAll("");
        String folded = stripped.replace('đ', 'd').replace('Đ', 'D').toLowerCase(Locale.ROOT);
        return trimDashes(NON_SLUG_CHARS.matcher(folded).replaceAll("-"));
    }

    private static String trimDashes(String s) {
        int start = 0;
        int end = s.length();
        while (start < end && s.charAt(start) == '-') {
            start++;
        }
        while (end > start && s.charAt(end - 1) == '-') {
            end--;
        }
        return s.substring(start, end);
    }

    public static int parseSize(String rawSize) {
        if (rawSize == null) {
            return DEFAULT_PAGE_SIZE;
        }
        if (!rawSize.matches("[1-9][0-9]?")) {
            throw invalidField("size", INVALID_PARAMETER, "size phải là số nguyên từ 1 đến " + MAX_PAGE_SIZE);
        }
        int size = Integer.parseInt(rawSize);
        if (size > MAX_PAGE_SIZE) {
            throw invalidField("size", INVALID_PARAMETER, "size không được vượt quá " + MAX_PAGE_SIZE);
        }
        return size;
    }

    public static String encodeCursor(Instant time, long id) {
        return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString((time + "|" + id).getBytes(StandardCharsets.UTF_8));
    }

    public static Cursor decodeCursor(String raw) {
        try {
            if (!raw.matches("[A-Za-z0-9_-]{1,256}")) {
                throw new IllegalArgumentException();
            }
            String[] parts = new String(Base64.getUrlDecoder().decode(raw), StandardCharsets.UTF_8).split("\\|", -1);
            if (parts.length != 2) {
                throw new IllegalArgumentException();
            }
            Instant time = Instant.parse(parts[0]);
            long id = Long.parseLong(parts[1]);
            if (time.getEpochSecond() < 0
                    || time.getEpochSecond() > MAX_CURSOR_EPOCH_SECOND
                    || time.getNano() % 1000 != 0
                    || id <= 0) {
                throw new IllegalArgumentException();
            }
            if (!encodeCursor(time, id).equals(raw)) {
                throw new IllegalArgumentException();
            }
            return new Cursor(time, id);
        } catch (RuntimeException ex) {
            throw invalidField("cursor", INVALID_PARAMETER, "cursor không hợp lệ");
        }
    }

    private static SubmitterInfo submitterInfo(SuggestionRow r) {
        String name = r.submitterDisplayName() == null ? "tài khoản đã xóa" : r.submitterDisplayName();
        return new SubmitterInfo(r.submitterMemberId(), name);
    }

    private static SuggestionRow mapRow(ResultSet rs) throws SQLException {
        Timestamp resolvedTs = rs.getTimestamp("resolved_at");
        return new SuggestionRow(
                rs.getLong("id"),
                rs.getObject("submitter_member_id", Long.class),
                rs.getString("submitter_display_name"),
                rs.getString("kind"),
                rs.getString("target_id"),
                rs.getString("lang"),
                rs.getString("proposed_value"),
                rs.getString("proposed_value_en"),
                rs.getString("base_value"),
                rs.getObject("base_version", Long.class),
                rs.getString("status"),
                rs.getString("decision_note"),
                rs.getString("approved_value"),
                resolvedTs == null ? null : resolvedTs.toInstant(),
                rs.getTimestamp("created_at").toInstant(),
                rs.getString("normalized_key"));
    }

    public static ErrorResponseException invalidField(String field, String code, String message) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, message);
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.of(new FieldError(field, code, message)));
        return noStoreProblem(HttpStatus.BAD_REQUEST, pd);
    }

    private static ErrorResponseException alreadyExistsSubmit(String existingId) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST, "Nguyên liệu đã tồn tại trong danh mục.");
        pd.setProperty("code", "ALREADY_EXISTS");
        pd.setProperty("existingId", existingId);
        return noStoreProblem(HttpStatus.BAD_REQUEST, pd);
    }

    private static ErrorResponseException targetNotFound(String kind) {
        String label = KIND_RENAME_INGREDIENT.equals(kind) ? "nguyên liệu" : "đơn vị";
        return problem(HttpStatus.NOT_FOUND, "NOT_FOUND", "Không tìm thấy " + label);
    }

    static ErrorResponseException suggestionNotFound() {
        return problem(HttpStatus.NOT_FOUND, "NOT_FOUND", "Không tìm thấy đề xuất.");
    }

    private static ErrorResponseException alreadyDecided(SuggestionRow row) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Đề xuất này đã được xử lý trước đó.");
        pd.setProperty("code", "ALREADY_DECIDED");
        Map<String, Object> currentDecision = new LinkedHashMap<>();
        currentDecision.put("status", row.status());
        currentDecision.put("decisionNote", row.decisionNote());
        currentDecision.put("approvedValue", row.approvedValue());
        currentDecision.put("resolvedAt", row.resolvedAt());
        pd.setProperty("currentDecision", currentDecision);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    private static ErrorResponseException conflictWithCurrent(
            String code, String detail, TargetSnapshot current) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        pd.setProperty("code", code);
        pd.setProperty("current", current);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    public static ErrorResponseException problem(HttpStatus status, String code, String detail) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(status, detail);
        pd.setProperty("code", code);
        return noStoreProblem(status, pd);
    }

    private static ErrorResponseException noStoreProblem(HttpStatus status, ProblemDetail pd) {
        ErrorResponseException ex = new ErrorResponseException(status, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize suggestion audit payload", ex);
        }
    }
}
