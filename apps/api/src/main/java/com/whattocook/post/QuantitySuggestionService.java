package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.INVALID_QUANTITY;

import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.catalog.CatalogSuggestionService;
import com.whattocook.catalog.CatalogSuggestionService.Cursor;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.catalog.Unit;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.member.MemberFollowRepository;
import com.whattocook.post.PostVisibilityPolicy.PostView;
import com.whattocook.post.PostVisibilityPolicy.Viewer;
import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeIngredient;
import com.whattocook.recipe.RecipeStatus;
import com.whattocook.recipe.RecipeValidator;
import jakarta.persistence.EntityManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;

/**
 * Nghiệp vụ góp ý định lượng công thức kèm bài đăng cộng đồng (T40c · US-21, US-22, US-23, BR-11, BR-12).
 *
 * <p>Thứ tự khóa thống nhất với {@link PostService}: {@code post -> recipe -> quantity_suggestion}.
 * Khóa advisory theo thành viên chỉ bọc đường gửi để serialize kiểm soát giới hạn mở và trùng lặp.
 */
@Service
public class QuantitySuggestionService {

    public static final String STATUS_OPEN = "open";
    public static final String STATUS_ACCEPTED = "accepted";
    public static final String STATUS_REJECTED = "rejected";
    public static final String STATUS_OBSOLETE = "obsolete";

    private static final Set<String> ALLOWED_STATUSES =
            Set.of(STATUS_OPEN, STATUS_ACCEPTED, STATUS_REJECTED, STATUS_OBSOLETE);
    private static final Set<String> ALLOWED_SUBMIT_KEYS =
            Set.of("position", "ingredientId", "baseAmountText", "baseUnitId", "servings", "amountText", "unitId");
    private static final Set<String> ALLOWED_DECISION_KEYS = Set.of("decision", "note");
    private static final int SUBMIT_MEMBER_LOCK_NS = 0x51535F4D;
    private static final int MAX_ID_CODE_POINTS = 64;

    public record CatalogRef(String id, String nameVi, String nameEn) {}

    public record BaseTarget(String amountText, CatalogRef unit, int servings) {}

    public record ProposedTarget(String amountText, CatalogRef unit) {}

    public record CurrentTarget(
            int position, CatalogRef ingredient, String amountText, CatalogRef unit, int servings) {}

    public record SubmitterInfo(Long id, String displayName) {}

    public record Receipt(long id, String status) {}

    public record Submission(Receipt receipt, boolean created) {}

    public record MySuggestionItem(
            long id,
            long postId,
            String recipeTitle,
            CatalogRef ingredient,
            BaseTarget base,
            ProposedTarget proposed,
            String status,
            String decisionNote,
            Instant createdAt,
            Instant resolvedAt,
            boolean postAvailable) {}

    public record MySuggestionPage(List<MySuggestionItem> items, String nextCursor, boolean hasMore) {}

    public record IncomingSuggestionItem(
            long id,
            long postId,
            boolean postHidden,
            String recipeTitle,
            int linePosition,
            CatalogRef ingredient,
            BaseTarget base,
            ProposedTarget proposed,
            String status,
            String decisionNote,
            Instant createdAt,
            Instant resolvedAt,
            SubmitterInfo submitter) {}

    public record IncomingSuggestionPage(List<IncomingSuggestionItem> items, String nextCursor, boolean hasMore) {}

    public record IncomingSuggestionDetail(
            long id,
            long postId,
            boolean postHidden,
            String recipeTitle,
            int linePosition,
            CatalogRef ingredient,
            BaseTarget base,
            ProposedTarget proposed,
            String status,
            String decisionNote,
            Instant createdAt,
            Instant resolvedAt,
            SubmitterInfo submitter,
            CurrentTarget current,
            boolean applicable) {}

    public record DecisionResult(long id, String status, String decisionNote, Instant resolvedAt) {}

    record ApplicabilitySnapshot(
            String recipeId,
            int linePosition,
            String ingredientId,
            String baseAmountText,
            String baseUnitId,
            int baseServings) {}

    private sealed interface DecideOutcome {
        record Decided(DecisionResult result) implements DecideOutcome {}
        record Stale(CurrentTarget current) implements DecideOutcome {}
    }

    private record SuggestionRow(
            long id,
            Long submitterMemberId,
            String submitterDisplayName,
            long postId,
            Long postAuthorId,
            String postVisibility,
            String postStatus,
            String postRecipeId,
            String approvedRecipeTitle,
            boolean mutualFollow,
            String recipeId,
            int linePosition,
            String ingredientId,
            String ingredientNameVi,
            String ingredientNameEn,
            String baseAmountText,
            String baseUnitId,
            String baseUnitNameVi,
            String baseUnitNameEn,
            int baseServings,
            String proposedAmountText,
            String proposedUnitId,
            String proposedUnitNameVi,
            String proposedUnitNameEn,
            String status,
            String decisionNote,
            Instant createdAt,
            Instant resolvedAt) {

        ApplicabilitySnapshot toSnapshot() {
            return new ApplicabilitySnapshot(
                    recipeId, linePosition, ingredientId, baseAmountText, baseUnitId, baseServings);
        }
    }

    private final PostRepository posts;
    private final MemberFollowRepository follows;
    private final UnitRepository units;
    private final NamedParameterJdbcTemplate jdbc;
    private final EntityManager entityManager;
    private final TransactionTemplate txTemplate;
    private final QuantitySuggestionRateLimiter limiter;
    private final Clock clock;
    private final int maxOpen;

    public QuantitySuggestionService(
            PostRepository posts,
            MemberFollowRepository follows,
            UnitRepository units,
            NamedParameterJdbcTemplate jdbc,
            EntityManager entityManager,
            PlatformTransactionManager transactionManager,
            QuantitySuggestionRateLimiter limiter,
            Clock clock,
            @Value("${whattocook.post.quantity-suggestion.max-open}") int maxOpen) {
        if (maxOpen < 1) {
            throw new IllegalArgumentException("whattocook.post.quantity-suggestion.max-open phải >= 1");
        }
        this.posts = posts;
        this.follows = follows;
        this.units = units;
        this.jdbc = jdbc;
        this.entityManager = entityManager;
        this.txTemplate = new TransactionTemplate(Objects.requireNonNull(transactionManager, "transactionManager"));
        this.limiter = limiter;
        this.clock = clock;
        this.maxOpen = maxOpen;
    }

    /** Hàm duy nhất kiểm tra góp ý còn áp dụng được hay không (dùng chung cho gửi, sửa bài, duyệt và chi tiết). */
    static boolean isApplicable(Post post, Recipe recipe, ApplicabilitySnapshot snapshot) {
        if (post == null || post.getStatus() == PostStatus.DELETED) {
            return false;
        }
        if (post.getRecipeId() == null || !Objects.equals(post.getRecipeId(), snapshot.recipeId())) {
            return false;
        }
        if (recipe == null || recipe.getStatus() != RecipeStatus.APPROVED) {
            return false;
        }
        if (recipe.getServings() != snapshot.baseServings()) {
            return false;
        }
        for (RecipeIngredient line : recipe.getIngredients()) {
            if (line.getPosition() == snapshot.linePosition()) {
                return Objects.equals(line.getIngredientId(), snapshot.ingredientId())
                        && Objects.equals(line.getAmountText(), snapshot.baseAmountText())
                        && Objects.equals(line.getUnitId(), snapshot.baseUnitId());
            }
        }
        return false;
    }

    public Submission submit(long memberId, long postId, Map<String, Object> input) {
        if (input == null || !ALLOWED_SUBMIT_KEYS.containsAll(input.keySet())) {
            throw CatalogSuggestionService.invalidField("body", INVALID_PARAMETER, "Dữ liệu gửi lên không hợp lệ");
        }
        int position = parseNonNegativeInt(input.get("position"), "position");
        int servings = parsePositiveInt(input.get("servings"), "servings");
        String ingredientId = parseSnapshotText(input.get("ingredientId"), "ingredientId", MAX_ID_CODE_POINTS);
        String baseAmountText = parseSnapshotText(
                input.get("baseAmountText"), "baseAmountText", RecipeValidator.MAX_AMOUNT_TEXT_LENGTH);
        String baseUnitId = parseOptionalSnapshotText(input.get("baseUnitId"), "baseUnitId", MAX_ID_CODE_POINTS);
        String rawAmountText = requireString(input.get("amountText"), "amountText");
        String proposedUnitId = optionalString(input.get("unitId"), "unitId");

        return txTemplate.execute(status -> submitInTransaction(
                memberId, postId, position, servings, ingredientId, baseAmountText, baseUnitId, rawAmountText, proposedUnitId));
    }

    private Submission submitInTransaction(
            long memberId,
            long postId,
            int position,
            int servings,
            String ingredientId,
            String baseAmountText,
            String baseUnitId,
            String rawAmountText,
            String proposedUnitId) {
        // Serialize per-member submissions before post/recipe locks; no other path uses this advisory key.
        acquireSubmitMemberLock(memberId);

        Post post = posts.findByIdForUpdate(postId).orElseThrow(QuantitySuggestionService::notFound);
        boolean mutual = post.getAuthorMemberId() != null
                && follows.areMutualFriends(memberId, post.getAuthorMemberId());
        if (!PostVisibilityPolicy.canView(post.toPolicyView(), Viewer.member(memberId), mutual)) {
            throw notFound();
        }
        if (post.getVisibility() != PostVisibility.PUBLIC) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "RECIPE_NOT_PUBLIC", "Chỉ được góp ý công thức của bài đăng công khai.");
        }
        if (post.getRecipeId() == null) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "TARGET_NOT_FOUND", "Bài đăng không có công thức đính kèm.");
        }
        if (Objects.equals(post.getAuthorMemberId(), memberId)) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "CANNOT_SUGGEST_OWN", "Không thể góp ý trên bài đăng của chính mình.");
        }

        Recipe recipe = posts.findRecipeByIdForUpdate(post.getRecipeId()).orElse(null);
        if (recipe == null || recipe.getStatus() != RecipeStatus.APPROVED) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "TARGET_NOT_FOUND", "Không tìm thấy công thức hợp lệ.");
        }
        RecipeIngredient targetLine = findLineAtPosition(recipe, position);
        if (targetLine == null) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "TARGET_NOT_FOUND", "Không tìm thấy dòng nguyên liệu cần góp ý.");
        }

        ApplicabilitySnapshot snapshot = new ApplicabilitySnapshot(
                recipe.getId(), position, ingredientId, baseAmountText, baseUnitId, servings);
        if (!isApplicable(post, recipe, snapshot)) {
            throw conflictWithCurrent(
                    "STALE",
                    "Dữ liệu công thức đã thay đổi trước khi gửi góp ý.",
                    buildCurrentTarget(recipe, targetLine));
        }

        String proposedAmountText = validateProposedQuantity(rawAmountText, proposedUnitId);

        if (Objects.equals(proposedAmountText, targetLine.getAmountText())
                && Objects.equals(proposedUnitId, targetLine.getUnitId())) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "NO_CHANGE", "Giá trị đề xuất trùng với định lượng hiện tại.");
        }

        List<Map<String, Object>> existingRows = jdbc.queryForList(
                """
                SELECT id, proposed_amount_text, proposed_unit_id
                FROM quantity_suggestion
                WHERE submitter_member_id = :member
                  AND post_id = :postId
                  AND line_position = :position
                  AND status = 'open'
                FOR UPDATE
                """,
                Map.of("member", memberId, "postId", postId, "position", position));
        if (!existingRows.isEmpty()) {
            Map<String, Object> existing = existingRows.getFirst();
            long existingId = ((Number) existing.get("id")).longValue();
            String existingAmount = (String) existing.get("proposed_amount_text");
            String existingUnit = (String) existing.get("proposed_unit_id");
            if (Objects.equals(existingAmount, proposedAmountText)
                    && Objects.equals(existingUnit, proposedUnitId)) {
                return new Submission(new Receipt(existingId, STATUS_OPEN), false);
            }
            throw alreadyOpen(existingId, existingAmount, existingUnit);
        }

        requireVerifiedMember(memberId);
        enforceLimitsAndAcquireQuota(memberId);

        long id = Objects.requireNonNull(jdbc.queryForObject(
                """
                INSERT INTO quantity_suggestion (
                    submitter_member_id, post_id, recipe_id, line_position, ingredient_id,
                    base_amount_text, base_unit_id, base_servings,
                    proposed_amount_text, proposed_unit_id
                ) VALUES (
                    :member, :postId, :recipeId, :position, :ingredientId,
                    :baseAmountText, :baseUnitId, :baseServings,
                    :proposedAmountText, :proposedUnitId
                ) RETURNING id
                """,
                new MapSqlParameterSource()
                        .addValue("member", memberId)
                        .addValue("postId", postId)
                        .addValue("recipeId", recipe.getId())
                        .addValue("position", position)
                        .addValue("ingredientId", targetLine.getIngredientId())
                        .addValue("baseAmountText", targetLine.getAmountText())
                        .addValue("baseUnitId", targetLine.getUnitId())
                        .addValue("baseServings", recipe.getServings())
                        .addValue("proposedAmountText", proposedAmountText)
                        .addValue("proposedUnitId", proposedUnitId),
                Long.class));
        return new Submission(new Receipt(id, STATUS_OPEN), true);
    }

    @Transactional(readOnly = true)
    public MySuggestionPage listMine(long memberId, String rawCursor, String rawSize) {
        int limit = CatalogSuggestionService.parseSize(rawSize);
        Cursor cursor = rawCursor == null ? null : CatalogSuggestionService.decodeCursor(rawCursor);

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
                selectColumns(true)
                        + " WHERE s.submitter_member_id = :member"
                        + afterClause
                        + " ORDER BY s.created_at DESC, s.id DESC LIMIT :limit",
                params,
                (rs, n) -> mapRow(rs));

        boolean hasMore = found.size() > limit;
        List<SuggestionRow> slice = found.subList(0, Math.min(limit, found.size()));
        List<MySuggestionItem> items = slice.stream().map(r -> toMyItem(memberId, r)).toList();
        String nextCursor = hasMore && !slice.isEmpty()
                ? CatalogSuggestionService.encodeCursor(slice.getLast().createdAt(), slice.getLast().id())
                : null;
        return new MySuggestionPage(items, nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public IncomingSuggestionPage listIncoming(
            long memberId, String rawStatus, String rawCursor, String rawSize) {
        String status = rawStatus == null ? STATUS_OPEN : rawStatus;
        if (!ALLOWED_STATUSES.contains(status)) {
            throw CatalogSuggestionService.invalidField("status", INVALID_PARAMETER, "Trạng thái không hợp lệ");
        }
        int limit = CatalogSuggestionService.parseSize(rawSize);
        Cursor cursor = rawCursor == null ? null : CatalogSuggestionService.decodeCursor(rawCursor);
        boolean open = STATUS_OPEN.equals(status);

        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("member", memberId)
                .addValue("status", status)
                .addValue("limit", limit + 1);
        StringBuilder where = new StringBuilder(
                " WHERE p.author_member_id = :member AND p.status <> 'deleted' AND s.status = :status");
        if (cursor != null) {
            params.addValue("time", Timestamp.from(cursor.time()));
            params.addValue("id", cursor.id());
            where.append(" AND (s.created_at, s.id) ").append(open ? ">" : "<").append(" (:time, :id)");
        }
        String dir = open ? "ASC" : "DESC";
        List<SuggestionRow> found = jdbc.query(
                selectColumns(false)
                        + where
                        + " ORDER BY s.created_at " + dir + ", s.id " + dir
                        + " LIMIT :limit",
                params,
                (rs, n) -> mapRow(rs));

        boolean hasMore = found.size() > limit;
        List<SuggestionRow> slice = found.subList(0, Math.min(limit, found.size()));
        List<IncomingSuggestionItem> items = slice.stream().map(QuantitySuggestionService::toIncomingItem).toList();
        String nextCursor = hasMore && !slice.isEmpty()
                ? CatalogSuggestionService.encodeCursor(slice.getLast().createdAt(), slice.getLast().id())
                : null;
        return new IncomingSuggestionPage(items, nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public IncomingSuggestionDetail getIncomingDetail(long memberId, long suggestionId) {
        List<SuggestionRow> rows = jdbc.query(
                selectColumns(false)
                        + " WHERE s.id = :id AND p.author_member_id = :member AND p.status <> 'deleted'",
                Map.of("id", suggestionId, "member", memberId),
                (rs, n) -> mapRow(rs));
        if (rows.isEmpty()) {
            throw notFound();
        }
        SuggestionRow row = rows.getFirst();
        Post post = posts.findById(row.postId()).orElseThrow(QuantitySuggestionService::notFound);
        Recipe recipe = post.getRecipeId() == null ? null : entityManager.find(Recipe.class, post.getRecipeId());
        boolean postHidden = post.getStatus() == PostStatus.HIDDEN;
        boolean applicable = isApplicable(post, recipe, row.toSnapshot());
        CurrentTarget current = postHidden ? null : buildCurrentTargetIfApproved(recipe, row.linePosition());
        String recipeTitle = postHidden || recipe == null || recipe.getStatus() != RecipeStatus.APPROVED
                ? null
                : recipe.getTitle();
        return new IncomingSuggestionDetail(
                row.id(),
                row.postId(),
                postHidden,
                recipeTitle,
                row.linePosition(),
                ingredientRef(row),
                baseTarget(row),
                proposedTarget(row),
                row.status(),
                STATUS_REJECTED.equals(row.status()) ? row.decisionNote() : null,
                row.createdAt(),
                row.resolvedAt(),
                submitterInfo(row),
                current,
                applicable);
    }

    public DecisionResult decide(long memberId, long suggestionId, Map<String, Object> input) {
        if (input == null
                || !ALLOWED_DECISION_KEYS.containsAll(input.keySet())
                || !(input.get("decision") instanceof String decision)
                || (!"accept".equals(decision) && !"reject".equals(decision))) {
            throw CatalogSuggestionService.invalidField(
                    "decision", INVALID_PARAMETER, "Quyết định phải là accept hoặc reject");
        }
        boolean reject = "reject".equals(decision);
        String note;
        if (reject) {
            note = CatalogSuggestionService.cleanNote(input.get("note"), false);
        } else {
            if (input.get("note") != null) {
                throw CatalogSuggestionService.invalidField(
                        "note", INVALID_PARAMETER, "Không được gửi ghi chú khi chấp nhận góp ý");
            }
            note = null;
        }

        DecideOutcome outcome = txTemplate.execute(
                status -> decideInTransaction(memberId, suggestionId, reject, note));
        if (outcome instanceof DecideOutcome.Stale stale) {
            throw conflictWithCurrent(
                    "STALE",
                    "Công thức đã thay đổi, góp ý không còn áp dụng được.",
                    stale.current());
        }
        return ((DecideOutcome.Decided) outcome).result();
    }

    private DecideOutcome decideInTransaction(long memberId, long suggestionId, boolean reject, String note) {
        List<Long> postIds = jdbc.query(
                "SELECT post_id FROM quantity_suggestion WHERE id = :id",
                Map.of("id", suggestionId),
                (rs, n) -> rs.getLong(1));
        if (postIds.isEmpty()) {
            throw notFound();
        }
        long postId = postIds.getFirst();

        // Thứ tự khóa cố định: post -> recipe -> quantity_suggestion.
        Post post = posts.findByIdForUpdate(postId).orElseThrow(QuantitySuggestionService::notFound);
        if (!Objects.equals(post.getAuthorMemberId(), memberId) || post.getStatus() == PostStatus.DELETED) {
            throw notFound();
        }

        Recipe recipe = (!reject && post.getRecipeId() != null)
                ? posts.findRecipeByIdForUpdate(post.getRecipeId()).orElse(null)
                : null;

        List<SuggestionRow> lockedRows = jdbc.query(
                """
                SELECT s.*, NULL::text AS submitter_display_name,
                       NULL::bigint AS post_author_id, NULL::text AS post_visibility,
                       NULL::text AS post_status, NULL::text AS post_recipe_id,
                       NULL::text AS approved_recipe_title, FALSE AS mutual_follow,
                       NULL::text AS ingredient_name_vi, NULL::text AS ingredient_name_en,
                       NULL::text AS base_unit_name_vi, NULL::text AS base_unit_name_en,
                       NULL::text AS proposed_unit_name_vi, NULL::text AS proposed_unit_name_en
                FROM quantity_suggestion s
                WHERE s.id = :id
                FOR UPDATE OF s
                """,
                Map.of("id", suggestionId),
                (rs, n) -> mapRow(rs));
        if (lockedRows.isEmpty()) {
            throw notFound();
        }
        SuggestionRow row = lockedRows.getFirst();
        if (!STATUS_OPEN.equals(row.status())) {
            throw alreadyDecided(row);
        }

        if (reject) {
            Instant resolvedAt = Objects.requireNonNull(jdbc.queryForObject(
                    """
                    UPDATE quantity_suggestion
                    SET status = 'rejected',
                        decision_note = :note,
                        resolved_at = clock_timestamp()
                    WHERE id = :id AND status = 'open'
                    RETURNING resolved_at
                    """,
                    new MapSqlParameterSource().addValue("id", suggestionId).addValue("note", note),
                    Timestamp.class)).toInstant();
            return new DecideOutcome.Decided(new DecisionResult(suggestionId, STATUS_REJECTED, note, resolvedAt));
        }

        if (post.getStatus() == PostStatus.HIDDEN) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.CONFLICT, "POST_HIDDEN", "Bài đăng đang bị ẩn, không thể áp dụng góp ý.");
        }

        if (!isApplicable(post, recipe, row.toSnapshot())) {
            jdbc.update(
                    """
                    UPDATE quantity_suggestion
                    SET status = 'obsolete',
                        resolved_at = clock_timestamp()
                    WHERE id = :id AND status = 'open'
                    """,
                    Map.of("id", suggestionId));
            return new DecideOutcome.Stale(buildCurrentTargetIfApproved(recipe, row.linePosition()));
        }

        Instant now = clock.instant();
        recipe.applyQuantitySuggestion(row.linePosition(), row.proposedAmountText(), row.proposedUnitId(), now);
        post.touchForRecipeQuantityUpdate(now);
        entityManager.flush();

        Instant resolvedAt = Objects.requireNonNull(jdbc.queryForObject(
                """
                UPDATE quantity_suggestion
                SET status = 'accepted',
                    resolved_at = clock_timestamp()
                WHERE id = :id AND status = 'open'
                RETURNING resolved_at
                """,
                Map.of("id", suggestionId),
                Timestamp.class)).toInstant();

        List<Map<String, Object>> otherOpen = jdbc.queryForList(
                """
                SELECT id, proposed_amount_text, proposed_unit_id
                FROM quantity_suggestion
                WHERE post_id = :postId
                  AND line_position = :position
                  AND status = 'open'
                  AND id <> :id
                ORDER BY id ASC
                FOR UPDATE
                """,
                Map.of("postId", postId, "position", row.linePosition(), "id", suggestionId));
        for (Map<String, Object> other : otherOpen) {
            long otherId = ((Number) other.get("id")).longValue();
            String otherAmount = (String) other.get("proposed_amount_text");
            String otherUnit = (String) other.get("proposed_unit_id");
            boolean same = Objects.equals(otherAmount, row.proposedAmountText())
                    && Objects.equals(otherUnit, row.proposedUnitId());
            jdbc.update(
                    """
                    UPDATE quantity_suggestion
                    SET status = :newStatus,
                        resolved_at = clock_timestamp()
                    WHERE id = :id AND status = 'open'
                    """,
                    Map.of("id", otherId, "newStatus", same ? STATUS_ACCEPTED : STATUS_OBSOLETE));
        }

        return new DecideOutcome.Decided(new DecisionResult(suggestionId, STATUS_ACCEPTED, null, resolvedAt));
    }

    /** Gọi trong transaction của {@link PostService#updatePost} sau khi đổi hoặc gỡ công thức. */
    void obsoleteInapplicableAfterRecipeChange(Post post, Recipe recipe) {
        List<Map<String, Object>> openRows = jdbc.queryForList(
                """
                SELECT id, recipe_id, line_position, ingredient_id, base_amount_text, base_unit_id, base_servings
                FROM quantity_suggestion
                WHERE post_id = :postId AND status = 'open'
                ORDER BY id ASC
                FOR UPDATE
                """,
                Map.of("postId", post.getId()));
        if (openRows.isEmpty()) {
            return;
        }
        List<Long> toObsolete = new ArrayList<>();
        for (Map<String, Object> r : openRows) {
            ApplicabilitySnapshot snap = new ApplicabilitySnapshot(
                    (String) r.get("recipe_id"),
                    ((Number) r.get("line_position")).intValue(),
                    (String) r.get("ingredient_id"),
                    (String) r.get("base_amount_text"),
                    (String) r.get("base_unit_id"),
                    ((Number) r.get("base_servings")).intValue());
            if (!isApplicable(post, recipe, snap)) {
                toObsolete.add(((Number) r.get("id")).longValue());
            }
        }
        if (!toObsolete.isEmpty()) {
            jdbc.update(
                    """
                    UPDATE quantity_suggestion
                    SET status = 'obsolete',
                        resolved_at = clock_timestamp()
                    WHERE id IN (:ids) AND status = 'open'
                    """,
                    Map.of("ids", toObsolete));
        }
    }

    private String validateProposedQuantity(String rawAmountText, String proposedUnitId) {
        return validateProposedQuantity(rawAmountText, proposedUnitId, loadUnitLookup());
    }

    static String validateProposedQuantity(
            String rawAmountText, String proposedUnitId, CatalogLookup unitLookup) {
        List<Violation> violations = new ArrayList<>();
        if (CatalogSuggestionService.containsControlOrFormatOrSurrogate(rawAmountText)) {
            violations.add(new Violation("amountText", INVALID_QUANTITY, "Định lượng chứa ký tự không hợp lệ"));
        }
        String collapsedAmount = NameNormalizer.collapseWhitespaceNfc(rawAmountText);
        if (violations.isEmpty()) {
            RecipeValidator.validateAmountText(collapsedAmount, "amountText", violations);
        }
        if (proposedUnitId != null && CatalogSuggestionService.containsControlOrFormatOrSurrogate(proposedUnitId)) {
            violations.add(new Violation("unitId", INVALID_PARAMETER, "Đơn vị chứa ký tự không hợp lệ"));
        } else {
            RecipeValidator.validateUnitId(proposedUnitId, "unitId", unitLookup, violations);
        }
        if (!violations.isEmpty()) {
            List<FieldError> fieldErrors = violations.stream()
                    .map(v -> new FieldError(v.path(), v.code(), v.message()))
                    .toList();
            throw PostQuerySupport.validationFailed(fieldErrors);
        }
        return collapsedAmount;
    }

    private CatalogLookup loadUnitLookup() {
        Set<String> unitIds = new HashSet<>();
        for (Unit unit : units.findAll()) {
            unitIds.add(unit.getId());
        }
        return CatalogLookup.of(Set.of(), unitIds, Set.of());
    }

    private void acquireSubmitMemberLock(long memberId) {
        int key2 = (int) (memberId ^ (memberId >>> 32));
        jdbc.queryForObject(
                "SELECT CAST(pg_advisory_xact_lock(:k1, :k2) AS text)",
                Map.of("k1", SUBMIT_MEMBER_LOCK_NS, "k2", key2),
                String.class);
    }

    private void requireVerifiedMember(long memberId) {
        List<Instant> verified = jdbc.query(
                "SELECT verified_at FROM member_account WHERE id = :member FOR SHARE",
                Map.of("member", memberId),
                (rs, n) -> {
                    Timestamp ts = rs.getTimestamp(1);
                    return ts == null ? null : ts.toInstant();
                });
        if (verified.isEmpty() || verified.getFirst() == null) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Tài khoản chưa xác minh hoặc không còn hiệu lực.");
        }
    }

    private void enforceLimitsAndAcquireQuota(long memberId) {
        long openCount = Objects.requireNonNull(jdbc.queryForObject(
                "SELECT COUNT(*) FROM quantity_suggestion WHERE submitter_member_id = :member AND status = 'open'",
                Map.of("member", memberId),
                Long.class));
        if (openCount >= maxOpen) {
            ErrorResponseException ex = CatalogSuggestionService.problem(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "TOO_MANY_OPEN_SUGGESTIONS",
                    "Bạn đã đạt giới hạn tối đa " + maxOpen + " góp ý định lượng đang chờ duyệt.");
            ex.getHeaders().set(HttpHeaders.RETRY_AFTER, "3600");
            throw ex;
        }
        limiter.acquire(memberId);
    }

    private CurrentTarget buildCurrentTargetIfApproved(Recipe recipe, int position) {
        if (recipe == null || recipe.getStatus() != RecipeStatus.APPROVED) {
            return null;
        }
        RecipeIngredient line = findLineAtPosition(recipe, position);
        return line == null ? null : buildCurrentTarget(recipe, line);
    }

    private CurrentTarget buildCurrentTarget(Recipe recipe, RecipeIngredient line) {
        CatalogRef ingredient = loadIngredientRef(line.getIngredientId());
        CatalogRef unit = line.getUnitId() == null ? null : loadUnitRef(line.getUnitId());
        return new CurrentTarget(
                line.getPosition(), ingredient, line.getAmountText(), unit, recipe.getServings());
    }

    private CatalogRef loadIngredientRef(String id) {
        List<CatalogRef> rows = jdbc.query(
                "SELECT id, name_vi, name_en FROM ingredient WHERE id = :id",
                Map.of("id", id),
                (rs, n) -> new CatalogRef(rs.getString("id"), rs.getString("name_vi"), rs.getString("name_en")));
        return rows.isEmpty() ? new CatalogRef(id, id, id) : rows.getFirst();
    }

    private CatalogRef loadUnitRef(String id) {
        List<CatalogRef> rows = jdbc.query(
                "SELECT id, name_vi, name_en FROM unit WHERE id = :id",
                Map.of("id", id),
                (rs, n) -> new CatalogRef(rs.getString("id"), rs.getString("name_vi"), rs.getString("name_en")));
        return rows.isEmpty() ? new CatalogRef(id, id, id) : rows.getFirst();
    }

    private static RecipeIngredient findLineAtPosition(Recipe recipe, int position) {
        for (RecipeIngredient line : recipe.getIngredients()) {
            if (line.getPosition() == position) {
                return line;
            }
        }
        return null;
    }

    private static String selectColumns(boolean includeMutual) {
        String mutualExpr = includeMutual
                ? """
                  EXISTS (
                      SELECT 1 FROM member_follow f1
                      JOIN member_follow f2
                        ON f1.follower_id = f2.followee_id
                       AND f1.followee_id = f2.follower_id
                      WHERE f1.follower_id = :member AND f1.followee_id = p.author_member_id
                  ) AS mutual_follow
                  """
                : "FALSE AS mutual_follow";
        return """
                SELECT s.*,
                       m.display_name AS submitter_display_name,
                       p.author_member_id AS post_author_id,
                       p.visibility AS post_visibility,
                       p.status AS post_status,
                       p.recipe_id AS post_recipe_id,
                       r.title AS approved_recipe_title,
                       i.name_vi AS ingredient_name_vi,
                       i.name_en AS ingredient_name_en,
                       bu.name_vi AS base_unit_name_vi,
                       bu.name_en AS base_unit_name_en,
                       pu.name_vi AS proposed_unit_name_vi,
                       pu.name_en AS proposed_unit_name_en,
                """
                + " " + mutualExpr + " "
                + """
                FROM quantity_suggestion s
                JOIN post p ON p.id = s.post_id
                LEFT JOIN recipe r ON r.id = p.recipe_id AND r.status = 'approved'
                LEFT JOIN member_account m ON m.id = s.submitter_member_id
                LEFT JOIN ingredient i ON i.id = s.ingredient_id
                LEFT JOIN unit bu ON bu.id = s.base_unit_id
                LEFT JOIN unit pu ON pu.id = s.proposed_unit_id
                """;
    }

    private static MySuggestionItem toMyItem(long viewerId, SuggestionRow r) {
        boolean postAvailable = r.postStatus() != null
                && r.postVisibility() != null
                && PostVisibilityPolicy.canView(
                        new PostView(
                                r.postAuthorId(),
                                PostVisibility.fromDbValue(r.postVisibility()),
                                PostStatus.fromDbValue(r.postStatus())),
                        Viewer.member(viewerId),
                        r.mutualFollow());
        String recipeTitle = postAvailable ? r.approvedRecipeTitle() : null;
        return new MySuggestionItem(
                r.id(),
                r.postId(),
                recipeTitle,
                ingredientRef(r),
                baseTarget(r),
                proposedTarget(r),
                r.status(),
                STATUS_REJECTED.equals(r.status()) ? r.decisionNote() : null,
                r.createdAt(),
                r.resolvedAt(),
                postAvailable);
    }

    private static IncomingSuggestionItem toIncomingItem(SuggestionRow r) {
        boolean postHidden = PostStatus.HIDDEN.dbValue().equals(r.postStatus());
        String recipeTitle = postHidden ? null : r.approvedRecipeTitle();
        return new IncomingSuggestionItem(
                r.id(),
                r.postId(),
                postHidden,
                recipeTitle,
                r.linePosition(),
                ingredientRef(r),
                baseTarget(r),
                proposedTarget(r),
                r.status(),
                STATUS_REJECTED.equals(r.status()) ? r.decisionNote() : null,
                r.createdAt(),
                r.resolvedAt(),
                submitterInfo(r));
    }

    private static CatalogRef ingredientRef(SuggestionRow r) {
        return new CatalogRef(r.ingredientId(), r.ingredientNameVi(), r.ingredientNameEn());
    }

    private static BaseTarget baseTarget(SuggestionRow r) {
        CatalogRef unit = r.baseUnitId() == null
                ? null
                : new CatalogRef(r.baseUnitId(), r.baseUnitNameVi(), r.baseUnitNameEn());
        return new BaseTarget(r.baseAmountText(), unit, r.baseServings());
    }

    private static ProposedTarget proposedTarget(SuggestionRow r) {
        CatalogRef unit = r.proposedUnitId() == null
                ? null
                : new CatalogRef(r.proposedUnitId(), r.proposedUnitNameVi(), r.proposedUnitNameEn());
        return new ProposedTarget(r.proposedAmountText(), unit);
    }

    private static SubmitterInfo submitterInfo(SuggestionRow r) {
        return new SubmitterInfo(r.submitterMemberId(), r.submitterDisplayName());
    }

    private static SuggestionRow mapRow(ResultSet rs) throws SQLException {
        Timestamp resolvedTs = rs.getTimestamp("resolved_at");
        return new SuggestionRow(
                rs.getLong("id"),
                rs.getObject("submitter_member_id", Long.class),
                rs.getString("submitter_display_name"),
                rs.getLong("post_id"),
                rs.getObject("post_author_id", Long.class),
                rs.getString("post_visibility"),
                rs.getString("post_status"),
                rs.getString("post_recipe_id"),
                rs.getString("approved_recipe_title"),
                rs.getBoolean("mutual_follow"),
                rs.getString("recipe_id"),
                rs.getInt("line_position"),
                rs.getString("ingredient_id"),
                rs.getString("ingredient_name_vi"),
                rs.getString("ingredient_name_en"),
                rs.getString("base_amount_text"),
                rs.getString("base_unit_id"),
                rs.getString("base_unit_name_vi"),
                rs.getString("base_unit_name_en"),
                rs.getInt("base_servings"),
                rs.getString("proposed_amount_text"),
                rs.getString("proposed_unit_id"),
                rs.getString("proposed_unit_name_vi"),
                rs.getString("proposed_unit_name_en"),
                rs.getString("status"),
                rs.getString("decision_note"),
                rs.getTimestamp("created_at").toInstant(),
                resolvedTs == null ? null : resolvedTs.toInstant());
    }

    private ErrorResponseException alreadyOpen(long existingId, String amountText, String unitId) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Bạn đã có góp ý đang chờ duyệt cho dòng nguyên liệu này.");
        pd.setProperty("code", "ALREADY_OPEN");
        Map<String, Object> open = new LinkedHashMap<>();
        open.put("id", existingId);
        open.put("amountText", amountText);
        open.put("unit", unitId == null ? null : loadUnitRef(unitId));
        open.put("status", STATUS_OPEN);
        pd.setProperty("openSuggestion", open);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    private static ErrorResponseException alreadyDecided(SuggestionRow row) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "Góp ý này đã được xử lý trước đó.");
        pd.setProperty("code", "ALREADY_DECIDED");
        Map<String, Object> currentDecision = new LinkedHashMap<>();
        currentDecision.put("status", row.status());
        currentDecision.put("decisionNote", row.decisionNote());
        currentDecision.put("resolvedAt", row.resolvedAt());
        pd.setProperty("currentDecision", currentDecision);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    private static ErrorResponseException conflictWithCurrent(
            String code, String detail, CurrentTarget current) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        pd.setProperty("code", code);
        pd.setProperty("current", current);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    static ErrorResponseException notFound() {
        return CatalogSuggestionService.problem(HttpStatus.NOT_FOUND, "NOT_FOUND", "Không tìm thấy nội dung.");
    }

    private static ErrorResponseException noStoreProblem(HttpStatus status, ProblemDetail pd) {
        ErrorResponseException ex = new ErrorResponseException(status, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    private static int parseNonNegativeInt(Object raw, String field) {
        if (raw instanceof Integer i && i >= 0) {
            return i;
        }
        throw CatalogSuggestionService.invalidField(field, INVALID_PARAMETER, field + " phải là số nguyên >= 0");
    }

    private static int parsePositiveInt(Object raw, String field) {
        if (raw instanceof Integer i && i > 0) {
            return i;
        }
        throw CatalogSuggestionService.invalidField(field, INVALID_PARAMETER, field + " phải là số nguyên > 0");
    }

    private static String parseSnapshotText(Object raw, String field, int maxCodePoints) {
        if (!(raw instanceof String s) || s.codePointCount(0, s.length()) > maxCodePoints) {
            throw CatalogSuggestionService.invalidField(field, INVALID_PARAMETER, field + " không hợp lệ");
        }
        return s;
    }

    private static String parseOptionalSnapshotText(Object raw, String field, int maxCodePoints) {
        return raw == null ? null : parseSnapshotText(raw, field, maxCodePoints);
    }

    private static String requireString(Object raw, String field) {
        if (!(raw instanceof String s)) {
            throw CatalogSuggestionService.invalidField(field, INVALID_PARAMETER, field + " phải là chuỗi");
        }
        return s;
    }

    private static String optionalString(Object raw, String field) {
        if (raw == null) {
            return null;
        }
        if (!(raw instanceof String s)) {
            throw CatalogSuggestionService.invalidField(field, INVALID_PARAMETER, field + " phải là chuỗi");
        }
        return s;
    }
}
